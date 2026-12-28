import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { sb, type Row } from "../../_shared/supabase";
import { ok, okList, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { DEFAULT_TIMEZONE, DEFAULT_WINDOW_DAYS, addDays, readDeadlineFacts, readDemandRows, scopeWarnings, deadlinePaging, todayInTimezone, resolveBoardIds, BOARD_NOT_VISIBLE } from "./deadlines";
import { CAPACITY_LIMIT, readOperationalSnapshot } from "./snapshot";
import { urls } from "../../_shared/urls";
import { zUuid } from "../../_shared/zod-common";
import { openPageOn, zPage } from "../../_shared/pagination";

/**
 * Board-scoped metrics come from the canonical SQL module (`get_board_metrics`),
 * shared with the in-app board assistant. Team-scoped reads call it once per visible
 * board and only add up the per-board aggregates (see ./deadlines and ./snapshot).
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
    const client = sb(ctx);
    // O quadro é lido com as políticas da conta antes da função de resumo (SECURITY DEFINER).
    const visible = await resolveBoardIds(client, { board_id });
    if (visible.error) return fromPgError(visible.error);
    if (visible.notVisible) return fromPgError(BOARD_NOT_VISIBLE);
    const { data, error } = await client.rpc("get_board_metrics", {
      p_board_id: board_id,
      p_from: from ?? null,
      p_to: to ?? null,
      p_member_id: member_id ?? null,
      p_tz: tz,
    });
    if (error) return fromPgError(error);
    const metrics = data && typeof data === "object" && !Array.isArray(data) ? data : null;
    if (!metrics) return fromPgError(BOARD_NOT_VISIBLE);
    // Só os blocos conhecidos do cálculo saem na resposta, um a um, para o contrato de saída ser exato.
    return ok({
      board: metrics.board ?? null, timezone: typeof metrics.timezone === "string" ? metrics.timezone : tz,
      // o horário do cálculo vem do banco quando informado; senão vale o do envelope
      ...(typeof metrics.generated_at === "string" ? { generated_at: metrics.generated_at } : {}),
      today: typeof metrics.today === "string" ? metrics.today : null, scope: metrics.scope ?? null, period: metrics.period ?? null,
      definitions: metrics.definitions ?? null, current: metrics.current ?? null,
      period_flow: metrics.period_flow ?? null, monthly_limit: metrics.monthly_limit ?? null,
    }, { open_url: urls.board(board_id) });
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
    "matches the summary; `count` is how many rows were returned. Paginated: send `next_cursor` as `cursor` while `has_more` is true. Dates use `timezone` (default America/Fortaleza).",
  inputSchema: {
    board_id: zUuid.optional(),
    team_id: zUuid.optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: zPage().cursor,
    timezone: zTimezone,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, team_id, limit, cursor, timezone }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const tz = timezone ?? DEFAULT_TIMEZONE;
    const today = todayInTimezone(tz);
    if (!today) return invalidTimezone(tz);
    const client = sb(ctx);

    // A data de referência entra no cursor: virou o dia, a regra mudou e a leitura recomeça.
    const opened = openPageOn({
      tool: "overdue_demands", sort: { column: "due_on", ascending: true }, userId: ctx.getUserId(),
      filters: { board_id, team_id, timezone: tz, today }, input: { limit, cursor }, defaultLimit: 50,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const read = await readDeadlineFacts(client, { board_id, team_id }, tz, { kind: "overdue" }, page.size, page.after);
    if ("error" in read) return fromPgError(read.error);
    const details = await readDemandRows(client, read.rows.map((f) => f.id), OVERDUE_FIELDS);
    if (details.error) return fromPgError(details.error);
    const facts = read.rows.filter((f) => details.byId.has(f.id));

    // Histórico auxiliar: uma falha aqui é avisada e nunca vira "zero reagendamentos".
    type DeadlineChange = Pick<Row<"demand_due_date_changes">, "demand_id" | "previous_due_date" | "new_due_date" | "reason" | "created_at">;
    const byDemand = new Map<string, DeadlineChange[]>();
    let historyAvailable = true;
    for (let i = 0; i < facts.length && historyAvailable; i += 100) {
      const { data: changes, error } = await client.from("demand_due_date_changes")
        .select("demand_id, previous_due_date, new_due_date, reason, created_at")
        .in("demand_id", facts.slice(i, i + 100).map((f) => f.id))
        .order("created_at", { ascending: true });
      if (error) { historyAvailable = false; break; }
      for (const c of changes ?? []) {
        const list = byDemand.get(c.demand_id) ?? [];
        list.push(c);
        byDemand.set(c.demand_id, list);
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

    const warnings = scopeWarnings(read, overdue.length, cursor !== undefined);
    if (!historyAvailable) warnings.push(HISTORY_WARNING);
    return ok({
      overdue,
      ...deadlinePaging(page, read, overdue.length),
      total_count: read.total,
      truncated: read.remaining > read.rows.length,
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
    "`total_count` matches `current.due_soon_7d` in the summary. Paginated: send `next_cursor` as `cursor` while `has_more` is true. Dates use `timezone` (default America/Fortaleza).",
  inputSchema: {
    board_id: zUuid.optional(),
    team_id: zUuid.optional(),
    window_days: z.number().int().min(1).max(60).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: zPage().cursor,
    timezone: zTimezone,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, team_id, window_days, limit, cursor, timezone }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const tz = timezone ?? DEFAULT_TIMEZONE;
    const today = todayInTimezone(tz);
    if (!today) return invalidTimezone(tz);
    const days = window_days ?? DEFAULT_WINDOW_DAYS;
    const client = sb(ctx);

    // A data de referência entra no cursor: virou o dia, a regra mudou e a leitura recomeça.
    const opened = openPageOn({
      tool: "due_soon_demands", sort: { column: "due_on", ascending: true }, userId: ctx.getUserId(),
      filters: { board_id, team_id, timezone: tz, today, window_days: days }, input: { limit, cursor }, defaultLimit: 50,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const read = await readDeadlineFacts(client, { board_id, team_id }, tz, { kind: "due_soon", windowDays: days }, page.size, page.after);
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
      ...deadlinePaging(page, read, due_soon.length),
      total_count: read.total,
      truncated: read.remaining > read.rows.length,
      partial: read.failedBoards > 0,
      reference: {
        today, timezone: tz, window_days: days, window_end: addDays(today, days),
        rule: "Aberta, não arquivada, com prazo de hoje até o último dia da janela (inclusive).",
      },
    }, { warnings: scopeWarnings(read, due_soon.length, cursor !== undefined) });
  },
});

export const getOperationalSnapshotTool = defineTool({
  name: "get_operational_snapshot",
  title: "Operational snapshot",
  description:
    "One-shot aggregated read of a board or team, counted in the database with the same rule as board_summary_stats, " +
    "overdue_demands and due_soon_demands: totals, overdue, due-soon, by stage/priority, capacity by responsible and " +
    "alerts. Requires board_id or team_id (both only when the board belongs to the team). `coverage` says how many " +
    "boards were read; when `partial` is true the counts are not final totals. `capacity_by_user` lists at most 20 " +
    "people (see `capacity.truncated`) and is null when unavailable. Dates use `timezone` (default America/Fortaleza).",
  inputSchema: {
    board_id: zUuid.optional(),
    team_id: zUuid.optional(),
    window_days: z.number().int().min(1).max(60).optional(),
    timezone: zTimezone,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, team_id, window_days, timezone }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    if (!board_id && !team_id) {
      return err("VALIDATION", "Informe team_id ou board_id: o panorama precisa de uma equipe ou de um quadro.", {
        recovery: ["Usar list_my_teams para escolher a equipe", "Usar list_boards para escolher o quadro"],
      });
    }
    const tz = timezone ?? DEFAULT_TIMEZONE;
    const today = todayInTimezone(tz);
    if (!today) return invalidTimezone(tz);
    const days = window_days ?? DEFAULT_WINDOW_DAYS;
    const windowEnd = addDays(today, days);

    const read = await readOperationalSnapshot(sb(ctx), { board_id, team_id }, tz, days);
    if ("error" in read) return fromPgError(read.error);
    if ("invalidScope" in read) {
      return err("VALIDATION", "Combinação inválida: o quadro informado não pertence à equipe informada ou não está visível para sua conta.", {
        recovery: ["Informar apenas board_id", "Conferir a equipe do quadro com list_boards"],
      });
    }

    const { counts } = read;
    const partial = read.boards_failed > 0;
    const warnings: string[] = [];
    const alerts: string[] = [];
    if (partial) {
      const text = `Leitura parcial: ${read.boards_failed} de ${read.boards_total} quadro(s) não puderam ser lidos; ` +
        "os números cobrem apenas os demais e não são totais finais.";
      warnings.push(text);
      alerts.push(text);
    }
    if (read.boards_total === 0) warnings.push("Nenhum quadro visível nesta equipe para sua conta; não há demandas a contar.");
    if (!read.by_stage) warnings.push("Distribuição por etapa indisponível; by_stage e by_status não foram calculados.");
    else if (!read.by_status) warnings.push("Identificadores de etapa indisponíveis: by_status não foi calculado; use by_stage (por nome).");
    if (!read.by_priority) warnings.push("Distribuição por prioridade indisponível; isso não significa zero.");

    const capacity = read.capacity;
    if (!capacity) {
      warnings.push("Cálculo de capacidade indisponível: capacity_by_user não foi calculado. Isso não significa que ninguém tem demandas.");
    } else if (capacity.length > CAPACITY_LIMIT) {
      warnings.push(`capacity_by_user traz ${CAPACITY_LIMIT} de ${capacity.length} responsáveis, os com mais demandas abertas.`);
    }

    if (counts.overdue > 0) alerts.push(`${counts.overdue} demanda(s) atrasada(s).`);
    if (counts.due_soon > 0) alerts.push(`${counts.due_soon} demanda(s) vencem nos próximos ${days} dia(s).`);
    if (read.open_urgent) alerts.push(`${read.open_urgent} demanda(s) aberta(s) marcada(s) como urgentes.`);

    const computed = counts.overdue > 5 ? "risco" : counts.overdue > 0 || counts.due_soon > 5 ? "atencao" : "ok";
    // Com leitura parcial, "ok" não pode ser afirmado: os quadros não lidos podem ter atrasos.
    const status: "ok" | "atencao" | "risco" | "indeterminado" = partial && computed === "ok" ? "indeterminado" : computed;

    return ok({
      status,
      scope: { board_id: board_id ?? null, team_id: team_id ?? null },
      period: { window_days: days, from: today, to: windowEnd },
      reference: {
        today, timezone: tz, window_days: days, window_end: windowEnd,
        rule: "Mesma regra do resumo e das listas: entregue = etapa Entregue ou data de entrega; atrasada = aberta com " +
          "prazo anterior a hoje; a vencer = aberta com prazo de hoje até o último dia da janela. Arquivadas ficam fora.",
      },
      counts,
      partial,
      coverage: {
        boards_total: read.boards_total,
        boards_read: read.boards_total - read.boards_failed,
        boards_failed: read.boards_failed,
        complete: !partial,
      },
      by_status: read.by_status,
      by_stage: read.by_stage,
      by_priority: read.by_priority,
      capacity_by_user: capacity ? capacity.slice(0, CAPACITY_LIMIT) : null,
      capacity: {
        available: capacity !== null,
        limit: CAPACITY_LIMIT,
        total_users: capacity ? capacity.length : null,
        returned: capacity ? Math.min(capacity.length, CAPACITY_LIMIT) : null,
        truncated: capacity ? capacity.length > CAPACITY_LIMIT : null,
        unassigned_active: read.unassigned_active,
      },
      alerts,
    }, { warnings, open_url: board_id ? urls.board(board_id) : null });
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
