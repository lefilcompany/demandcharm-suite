import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { ok, okList, err, fromPgError, requireAuth } from "../../_shared/envelope";
import {
  DEFAULT_TIMEZONE, DEFAULT_WINDOW_DAYS, addDays, readDeadlineFacts, readDemandRows, scopeWarnings, todayInTimezone,
} from "./deadlines";
import { urls } from "../../_shared/urls";
import { zUuid } from "../../_shared/zod-common";

/**
 * Board-scoped metrics come from the canonical SQL module (`get_board_metrics`),
 * shared with the in-app board assistant. Team-scoped tools below still aggregate
 * in the handler because the SQL module is per board.
 */

const zIsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");

const zTimezone = z.string().min(1).max(64).optional();
const invalidTimezone = (timezone: string) =>
  err("VALIDATION", `Fuso horário desconhecido: ${timezone}. Use um nome IANA, por exemplo America/Fortaleza.`);

export const boardSummaryStatsTool = defineTool({
  name: "board_summary_stats",
  title: "Board summary stats",
  description:
    "Canonical board metrics: current state (open, delivered, overdue, due soon, by stage/priority/service/responsible), " +
    "period flow (created, delivered on time vs late, on-time rate, requests by status) and the monthly creation limit. " +
    "Same numbers the in-app assistant and dashboards use, and the same overdue/due-soon rule as overdue_demands and " +
    "due_soon_demands (7-day window, dates in `timezone`, default America/Fortaleza). Omit from/to for the full history.",
  inputSchema: {
    board_id: zUuid,
    from: zIsoDate.optional(),
    to: zIsoDate.optional(),
    member_id: zUuid.optional(),
    timezone: zTimezone,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, from, to, member_id, timezone }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const tz = timezone ?? DEFAULT_TIMEZONE;
    if (!todayInTimezone(tz)) return invalidTimezone(tz);
    const { data, error } = await sb(ctx).rpc("get_board_metrics", {
      p_board_id: board_id,
      p_from: from ?? null,
      p_to: to ?? null,
      p_member_id: member_id ?? null,
      p_tz: tz,
    });
    if (error) return fromPgError(error);
    if (!data || typeof data !== "object") {
      return { content: [{ type: "text", text: "NOT_FOUND: board not found or not accessible" }], isError: true } as any;
    }
    return ok(data as Record<string, unknown>, { open_url: urls.board(board_id) });
  },
});

const OVERDUE_FIELDS = "id, title, board_id, team_id, due_date, original_due_date, priority, status_id";
const DUE_SOON_FIELDS = "id, title, board_id, team_id, due_date, priority, status_id";
const HISTORY_WARNING =
  "Histórico de prazos indisponível: reagendamentos e justificativas não foram carregados. Isso não significa zero reagendamentos.";

export const overdueDemandsTool = defineTool({
  name: "overdue_demands",
  title: "Overdue demands",
  description:
    "List open demands whose deadline is before today, using the same rule as board_summary_stats (not the stored " +
    "is_overdue flag). Delivered, archived and no-deadline demands are excluded. `total_count` is the full number and " +
    "matches the summary; `count` is how many rows were returned. Dates use `timezone` (default America/Fortaleza).",
  inputSchema: {
    board_id: zUuid.optional(),
    team_id: zUuid.optional(),
    limit: z.number().int().min(1).max(200).optional(),
    timezone: zTimezone,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, team_id, limit, timezone }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const tz = timezone ?? DEFAULT_TIMEZONE;
    const today = todayInTimezone(tz);
    if (!today) return invalidTimezone(tz);
    const client = sb(ctx);

    const read = await readDeadlineFacts(client, { board_id, team_id }, tz, { kind: "overdue" }, limit ?? 50);
    if ("error" in read) return fromPgError(read.error);
    const details = await readDemandRows(client, read.rows.map((f) => f.id), OVERDUE_FIELDS);
    if (details.error) return fromPgError(details.error);
    const facts = read.rows.filter((f) => details.byId.has(f.id));

    // Histórico auxiliar: uma falha aqui é avisada e nunca vira "zero reagendamentos".
    const byDemand = new Map<string, any[]>();
    let historyAvailable = true;
    for (let i = 0; i < facts.length && historyAvailable; i += 100) {
      const { data: changes, error } = await client.from("demand_due_date_changes")
        .select("demand_id, previous_due_date, new_due_date, reason, created_at")
        .in("demand_id", facts.slice(i, i + 100).map((f) => f.id))
        .order("created_at", { ascending: true });
      if (error) { historyAvailable = false; break; }
      for (const c of changes ?? []) {
        const list = byDemand.get((c as any).demand_id) ?? [];
        list.push(c);
        byDemand.set((c as any).demand_id, list);
      }
    }

    const overdue = facts.map((f) => {
      const list = byDemand.get(f.id) ?? [];
      return {
        ...details.byId.get(f.id),
        is_overdue: true,
        due_on: f.due_on,
        days_overdue: f.days_overdue,
        stage_name: f.stage_name,
        reschedule_count: historyAvailable ? list.length : null,
        reschedule_reasons: historyAvailable ? list.map((c) => c.reason ?? "Sem justificativa registrada") : null,
        deadline_changes: historyAvailable ? list : null,
      };
    });

    const warnings = scopeWarnings(read, overdue.length);
    if (!historyAvailable) warnings.push(HISTORY_WARNING);
    return ok({
      overdue,
      count: overdue.length,
      total_count: read.total,
      truncated: read.total > overdue.length,
      partial: read.failedBoards > 0,
      deadline_history_available: historyAvailable,
      reference: { today, timezone: tz, rule: "Aberta, não arquivada, com prazo anterior a hoje." },
    }, { warnings });
  },
});

export const dueSoonDemandsTool = defineTool({
  name: "due_soon_demands",
  title: "Due-soon demands",
  description:
    "List open demands due from today through today + window_days (default 7, inclusive), using the same rule as " +
    "board_summary_stats. Delivered, archived and no-deadline demands are excluded. With the default window, " +
    "`total_count` matches `current.due_soon_7d` in the summary. Dates use `timezone` (default America/Fortaleza).",
  inputSchema: {
    board_id: zUuid.optional(),
    team_id: zUuid.optional(),
    window_days: z.number().int().min(1).max(60).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    timezone: zTimezone,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, team_id, window_days, limit, timezone }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const tz = timezone ?? DEFAULT_TIMEZONE;
    const today = todayInTimezone(tz);
    if (!today) return invalidTimezone(tz);
    const days = window_days ?? DEFAULT_WINDOW_DAYS;
    const client = sb(ctx);

    const read = await readDeadlineFacts(client, { board_id, team_id }, tz, { kind: "due_soon", windowDays: days }, limit ?? 50);
    if ("error" in read) return fromPgError(read.error);
    const details = await readDemandRows(client, read.rows.map((f) => f.id), DUE_SOON_FIELDS);
    if (details.error) return fromPgError(details.error);

    const due_soon = read.rows.filter((f) => details.byId.has(f.id)).map((f) => ({
      ...details.byId.get(f.id),
      due_on: f.due_on,
      due_in_days: f.due_in_days,
      stage_name: f.stage_name,
    }));

    return ok({
      due_soon,
      count: due_soon.length,
      total_count: read.total,
      truncated: read.total > due_soon.length,
      partial: read.failedBoards > 0,
      reference: {
        today, timezone: tz, window_days: days, window_end: addDays(today, days),
        rule: "Aberta, não arquivada, com prazo de hoje até o último dia da janela (inclusive).",
      },
    }, { warnings: scopeWarnings(read, due_soon.length) });
  },
});

export const getOperationalSnapshotTool = defineTool({
  name: "get_operational_snapshot",
  title: "Operational snapshot",
  description: "One-shot aggregated read of a board/team: totals, overdue, due-soon, capacity by user, bottleneck alerts.",
  inputSchema: {
    board_id: zUuid.optional(),
    team_id: zUuid.optional(),
    window_days: z.number().int().min(1).max(60).optional(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, team_id, window_days }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    if (!board_id && !team_id) return { content: [{ type: "text", text: "VALIDATION: board_id or team_id required" }], isError: true } as any;
    const client = sb(ctx);
    const days = window_days ?? 7;

    let q = client.from("demands").select("id, title, status_id, priority, due_date, is_overdue, delivered_at, board_id, team_id, archived");
    if (board_id) q = q.eq("board_id", board_id);
    if (team_id) q = q.eq("team_id", team_id);
    q = q.eq("archived", false);
    const { data: demands, error } = await q;
    if (error) return fromPgError(error);

    const today = new Date().toISOString().slice(0, 10);
    const end = new Date(); end.setUTCDate(end.getUTCDate() + days);
    const endStr = end.toISOString().slice(0, 10);

    let active = 0, delivered = 0, overdue = 0, due_soon = 0;
    const byStatus: Record<string, number> = {};
    const byPriority: Record<string, number> = { low: 0, medium: 0, high: 0, urgent: 0 };
    for (const d of demands ?? []) {
      if (d.delivered_at) delivered++; else active++;
      if (d.is_overdue && !d.delivered_at) overdue++;
      if (!d.delivered_at && d.due_date && d.due_date >= today && d.due_date <= endStr) due_soon++;
      byStatus[d.status_id] = (byStatus[d.status_id] ?? 0) + 1;
      if (d.priority && d.priority in byPriority) byPriority[d.priority]++;
    }

    // Capacity by assignee (active only)
    const activeIds = (demands ?? []).filter(d => !d.delivered_at).map(d => d.id);
    let byUser: Array<{ user_id: string; active_count: number; overdue_count: number }> = [];
    if (activeIds.length) {
      const { data: assignees } = await client.from("demand_assignees")
        .select("user_id, demand_id, is_primary").in("demand_id", activeIds).eq("is_primary", true);
      const map: Record<string, { active: number; overdue: number }> = {};
      const overdueSet = new Set((demands ?? []).filter(d => d.is_overdue && !d.delivered_at).map(d => d.id));
      for (const a of assignees ?? []) {
        map[a.user_id] ??= { active: 0, overdue: 0 };
        map[a.user_id].active++;
        if (overdueSet.has(a.demand_id)) map[a.user_id].overdue++;
      }
      byUser = Object.entries(map).map(([user_id, v]) => ({ user_id, active_count: v.active, overdue_count: v.overdue }))
        .sort((a, b) => b.active_count - a.active_count);
    }

    const alerts: string[] = [];
    if (overdue > 0) alerts.push(`${overdue} demanda(s) atrasada(s).`);
    if (due_soon > 0) alerts.push(`${due_soon} demanda(s) vencem nos próximos ${days} dia(s).`);
    if (byPriority.urgent > 0) alerts.push(`${byPriority.urgent} demanda(s) marcada(s) como urgentes.`);

    const status: "ok" | "atencao" | "risco" = overdue > 5 ? "risco" : overdue > 0 || due_soon > 5 ? "atencao" : "ok";

    return ok({
      status,
      scope: { board_id: board_id ?? null, team_id: team_id ?? null },
      period: { window_days: days, from: today, to: endStr },
      counts: { total: demands?.length ?? 0, active, delivered, overdue, due_soon },
      by_status: byStatus,
      by_priority: byPriority,
      capacity_by_user: byUser.slice(0, 20),
      alerts,
    });
  },
});

export const riskOfDelayTool = defineTool({
  name: "risk_of_delay",
  title: "Risk of delay",
  description: "Demands at risk of missing their deadline: due-soon, without recent activity, or blocked by dependencies.",
  inputSchema: {
    board_id: zUuid.optional(),
    team_id: zUuid.optional(),
    window_days: z.number().int().min(1).max(60).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, team_id, window_days, limit }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const days = window_days ?? 7;
    const today = new Date().toISOString().slice(0, 10);
    const end = new Date(); end.setUTCDate(end.getUTCDate() + days);
    let q = sb(ctx).from("demands")
      .select("id, title, board_id, due_date, priority, status_id, updated_at")
      .eq("archived", false).is("delivered_at", null)
      .lte("due_date", end.toISOString().slice(0, 10))
      .gte("due_date", today)
      .order("due_date").limit(limit ?? 100);
    if (board_id) q = q.eq("board_id", board_id);
    if (team_id) q = q.eq("team_id", team_id);
    const { data, error } = await q;
    if (error) return fromPgError(error);
    const staleThreshold = Date.now() - 3 * 24 * 60 * 60 * 1000;
    const items = (data ?? []).map(d => ({
      ...d,
      risk_signals: [
        d.priority === "urgent" || d.priority === "high" ? "high_priority" : null,
        new Date(d.updated_at).getTime() < staleThreshold ? "no_recent_activity" : null,
      ].filter(Boolean),
    }));
    return okList("at_risk", items);
  },
});

export const userProductivityStatsTool = defineTool({
  name: "user_productivity_stats",
  title: "User productivity stats",
  description: "Deliveries and time invested by a user over a period.",
  inputSchema: {
    user_id: zUuid,
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ user_id, from, to }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const [{ data: entries }, { data: delivered }] = await Promise.all([
      client.from("demand_time_entries").select("duration_seconds").eq("user_id", user_id).gte("started_at", from).lte("started_at", to),
      client.from("demands").select("id").eq("assigned_to", user_id).not("delivered_at", "is", null).gte("delivered_at", from).lte("delivered_at", to),
    ]);
    const totalSeconds = (entries ?? []).reduce((s, r) => s + (r.duration_seconds ?? 0), 0);
    return ok({
      user_id, period: { from, to },
      total_time_seconds: totalSeconds,
      total_time_hours: Math.round(totalSeconds / 36) / 100,
      delivered_count: delivered?.length ?? 0,
    });
  },
});
