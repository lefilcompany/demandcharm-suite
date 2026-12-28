import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, project, zPage, zView } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { ok, okCreated, okUpdated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { urls } from "../../_shared/urls";
import { zUuid } from "../../_shared/zod-common";

export const listServicesTool = defineTool({
  name: "list_services",
  title: "List services",
  description: "List services registered by a team (catalog of deliverables), by name. Use view: 'summary' for compact rows and get_service for the detail. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { team_id: zUuid, parent_id: zUuid.nullable().optional(), ...zPage(), view: zView },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, parent_id, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_services", table: "services", sort: { column: "name", ascending: true },
      userId: ctx.getUserId(), filters: { team_id, parent_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("services").select("*", { count: page.countMode }).eq("team_id", team_id);
    // `is` só aceita nulo: um ID informado é comparado por igualdade.
    if (parent_id !== undefined) q = parent_id === null ? q.is("parent_id", null) : q.eq("parent_id", parent_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("services", data ?? [], { map: (row) => project(row, view, ["id", "name", "parent_id", "is_folder", "is_active", "estimated_hours", "price_cents", "sort_order"]), total: count });
  },
});

export const getServiceTool = defineTool({
  name: "get_service",
  title: "Get service",
  description: "Fetch a service by id.",
  inputSchema: { service_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ service_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("services").select("*").eq("id", service_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return err("NOT_FOUND", "Service not found");
    return ok({ service: data }, { open_url: urls.service(service_id) });
  },
});

const CATALOG_LOCKED =
  "The service catalog is fixed and centrally managed. Services cannot be created, updated or deleted.";

export const createServiceTool = defineTool({
  name: "create_service",
  title: "Create service",
  description: "Disabled: the service catalog is fixed and read-only.",
  inputSchema: {
    team_id: zUuid,
    name: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    estimated_hours: z.number().min(0).max(10000).optional(),
    price_cents: z.number().int().min(0).optional(),
    parent_id: zUuid.optional(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async () => err("UNSUPPORTED", CATALOG_LOCKED),
});

export const updateServiceTool = defineTool({
  name: "update_service",
  title: "Update service",
  description: "Disabled: the service catalog is fixed and read-only.",
  inputSchema: {
    service_id: zUuid,
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    estimated_hours: z.number().min(0).optional(),
    price_cents: z.number().int().min(0).optional(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async () => err("UNSUPPORTED", CATALOG_LOCKED),
});

export const deleteServiceTool = defineTool({
  name: "delete_service",
  title: "Delete service",
  description: "Disabled: the service catalog is fixed and read-only.",
  inputSchema: { service_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async () => err("UNSUPPORTED", CATALOG_LOCKED),
});

