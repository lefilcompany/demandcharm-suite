import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, project, zPage, zView } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { ok, okCreated, okUpdated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { affectedRow, applyState, noEffect } from "../../_shared/effect";
import { calculateNextRunDate } from "../../../recurrence";
import { zUuid, zPriority, zIsoDate, definedOnly, PRIORITY_DB } from "../../_shared/zod-common";

export const listRecurringDemandsTool = defineTool({
  name: "list_recurring_demands",
  title: "List recurring demands",
  description: "List recurring demand templates for a team, by title. Use view: 'summary' for compact rows and get_recurring_demand for the detail. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { team_id: zUuid, only_active: z.boolean().optional(), ...zPage(), view: zView },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, only_active, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_recurring_demands", table: "recurring_demands", sort: { column: "title", ascending: true },
      userId: ctx.getUserId(), filters: { team_id, only_active: !!only_active }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("recurring_demands").select("*", { count: page.countMode }).eq("team_id", team_id);
    if (only_active) q = q.eq("is_active", true);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("recurring", data ?? [], { map: (row) => project(row, view, ["id", "title", "board_id", "frequency", "is_active", "next_run_date", "end_date"]), total: count });
  },
});

export const getRecurringDemandTool = defineTool({
  name: "get_recurring_demand",
  title: "Get recurring demand",
  description: "Fetch a recurring demand by id.",
  inputSchema: { recurring_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ recurring_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("recurring_demands").select("*").eq("id", recurring_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return err("NOT_FOUND", "Recurring demand not found");
    return ok({ recurring: data });
  },
});

const zFrequency = z.enum(["daily", "weekly", "monthly", "yearly"]);

export const createRecurringDemandTool = defineTool({
  name: "create_recurring_demand",
  title: "Create recurring demand",
  description: "Set up a recurring demand that auto-generates on a schedule.",
  inputSchema: {
    team_id: zUuid,
    board_id: zUuid,
    status_id: zUuid,
    title: z.string().min(1).max(500),
    description: z.string().max(20000).optional(),
    priority: zPriority.optional(),
    service_id: zUuid.optional(),
    frequency: zFrequency,
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional().describe("For weekly: 0=Sunday .. 6=Saturday."),
    day_of_month: z.number().int().min(1).max(31).optional().describe("For monthly/yearly."),
    start_date: zIsoDate,
    end_date: zIsoDate.optional(),
    assignee_ids: z.array(zUuid).max(20).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("recurring_demands")
      .insert({
        ...input,
        // Mesma gravação da tela: prioridade no valor do banco e próxima execução calculada na criação.
        priority: input.priority ? PRIORITY_DB[input.priority] : undefined,
        next_run_date: calculateNextRunDate(input.frequency, input.start_date, input.weekdays, input.day_of_month),
        created_by: ctx.getUserId() as string,
        is_active: true,
      }).select().maybeSingle();
    if (error) return fromPgError(error);
    return okCreated({ recurring: data });
  },
});

export const updateRecurringDemandTool = defineTool({
  name: "update_recurring_demand",
  title: "Update recurring demand",
  description: "Update the schedule or fields of a recurring demand.",
  inputSchema: {
    recurring_id: zUuid,
    title: z.string().min(1).max(500).optional(),
    description: z.string().max(20000).optional(),
    priority: zPriority.optional(),
    service_id: zUuid.nullable().optional(),
    frequency: zFrequency.optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    day_of_month: z.number().int().min(1).max(31).optional(),
    end_date: zIsoDate.nullable().optional(),
    assignee_ids: z.array(zUuid).max(20).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ recurring_id, ...fields }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const patch = definedOnly(fields);
    if (!Object.keys(patch).length) return err("VALIDATION", "No fields to update");
    const { data, error } = await sb(ctx).from("recurring_demands").update(patch).eq("id", recurring_id).select().maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return noEffect("a recorrência");
    return okUpdated({ recurring: data });
  },
});

export const pauseRecurringTool = defineTool({
  name: "pause_recurring",
  title: "Pause recurring demand",
  description: "Pause a recurring demand (stops generating new demands).",
  inputSchema: { recurring_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ recurring_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const r = await applyState(sb(ctx), {
      table: "recurring_demands", match: { id: recurring_id }, patch: { is_active: false },
      isApplied: (row) => row.is_active === false, resource: "a recorrência",
    });
    if ("response" in r) return r.response;
    return okUpdated({ recurring: r.row, effect: r.effect });
  },
});

export const resumeRecurringTool = defineTool({
  name: "resume_recurring",
  title: "Resume recurring demand",
  description: "Resume a paused recurring demand.",
  inputSchema: { recurring_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ recurring_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const r = await applyState(sb(ctx), {
      table: "recurring_demands", match: { id: recurring_id }, patch: { is_active: true },
      isApplied: (row) => row.is_active === true, resource: "a recorrência",
    });
    if ("response" in r) return r.response;
    return okUpdated({ recurring: r.row, effect: r.effect });
  },
});

export const deleteRecurringTool = defineTool({
  name: "delete_recurring",
  title: "Delete recurring demand",
  description: "Delete a recurring demand (does not remove already-generated demands).",
  inputSchema: { recurring_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ recurring_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("recurring_demands").delete().eq("id", recurring_id).select("id");
    if (error) return fromPgError(error);
    if (!affectedRow(data)) return noEffect("a recorrência");
    return okDeleted(recurring_id);
  },
});
