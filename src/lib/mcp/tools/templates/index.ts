import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, project, zPage, zView } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { ok, okCreated, okUpdated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { affectedRow, noEffect } from "../../_shared/effect";
import { zUuid, zPriority, definedOnly } from "../../_shared/zod-common";

export const listTemplatesTool = defineTool({
  name: "list_templates",
  title: "List demand templates",
  description: "List reusable demand templates for a team, by name. Use view: 'summary' for compact rows and get_template for the detail. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { team_id: zUuid, board_id: zUuid.optional(), ...zPage(), view: zView },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, board_id, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_templates", table: "demand_templates", sort: { column: "name", ascending: true },
      userId: ctx.getUserId(), filters: { team_id, board_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("demand_templates").select("*", { count: page.countMode }).eq("team_id", team_id);
    if (board_id) q = q.eq("board_id", board_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("templates", data ?? [], { map: (row) => project(row, view, ["id", "name", "board_id", "service_id", "priority", "updated_at"]), total: count });
  },
});

export const getTemplateTool = defineTool({
  name: "get_template",
  title: "Get template",
  description: "Fetch a template by id.",
  inputSchema: { template_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ template_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("demand_templates").select("*").eq("id", template_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return err("NOT_FOUND", "Template not found");
    return ok({ template: data });
  },
});

export const createTemplateTool = defineTool({
  name: "create_template",
  title: "Create template",
  description: "Create a reusable demand template.",
  inputSchema: {
    team_id: zUuid,
    board_id: zUuid,
    name: z.string().min(1).max(200),
    title_template: z.string().min(1).max(500),
    description_template: z.string().max(20000).optional(),
    priority: zPriority.optional(),
    service_id: zUuid.optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("demand_templates").insert({ ...input, created_by: ctx.getUserId() }).select().maybeSingle();
    if (error) return fromPgError(error);
    return okCreated({ template: data });
  },
});

export const updateTemplateTool = defineTool({
  name: "update_template",
  title: "Update template",
  description: "Update fields of a template.",
  inputSchema: {
    template_id: zUuid,
    name: z.string().min(1).max(200).optional(),
    title_template: z.string().min(1).max(500).optional(),
    description_template: z.string().max(20000).optional(),
    priority: zPriority.optional(),
    service_id: zUuid.nullable().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ template_id, ...fields }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const patch = definedOnly(fields);
    if (!Object.keys(patch).length) return err("VALIDATION", "No fields to update");
    const { data, error } = await sb(ctx).from("demand_templates").update(patch).eq("id", template_id).select().maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return noEffect("o modelo");
    return okUpdated({ template: data });
  },
});

export const deleteTemplateTool = defineTool({
  name: "delete_template",
  title: "Delete template",
  description: "Delete a template.",
  inputSchema: { template_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ template_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("demand_templates").delete().eq("id", template_id).select("id");
    if (error) return fromPgError(error);
    if (!affectedRow(data)) return noEffect("o modelo");
    return okDeleted(template_id);
  },
});
