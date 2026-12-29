import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { ok, okCreated, okUpdated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { urls } from "../../_shared/urls";
import { zUuid } from "../../_shared/zod-common";

/** Campos para escolher um serviço. O detalhe (descrição, horas mín./máx., chave de catálogo) vem de get_service ou de view: "full". */
export const SERVICE_SUMMARY_FIELDS = "id, name, parent_id, is_folder, is_active, estimated_hours, price_cents, sort_order";
type ServiceScope = "all" | "root" | "children";

export const listServicesTool = defineTool({
  name: "list_services",
  title: "List services",
  description: "List the services of a team (catalog of deliverables), by name. Three scopes: omit `parent_id` for every service; `parent_id: null` for the root level only (folders and services without a parent); `parent_id: <folder id>` for the direct children of that folder. Rows are compact by default (id, name, parent_id, is_folder, is_active, estimated_hours, price_cents, sort_order); send view: 'full' for every column or use get_service for one service. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: {
    team_id: zUuid,
    parent_id: zUuid.nullable().optional().describe("Omit = all services; null = root level only; folder id = direct children of that folder."),
    ...zPage(),
    view: z.enum(["summary", "full"]).optional().describe("summary (default for this list) = compact rows; full = every column."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, parent_id, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_services", table: "services", sort: { column: "name", ascending: true },
      userId: ctx.getUserId(), filters: { team_id, parent_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const full = view === "full";
    const scope: ServiceScope = parent_id === undefined ? "all" : parent_id === null ? "root" : "children";
    const client = sb(ctx);
    // A projeção curta é pedida ao banco: as colunas longas nem saem de lá.
    const base = full
      ? client.from("services").select("*", { count: page.countMode })
      : client.from("services").select(SERVICE_SUMMARY_FIELDS, { count: page.countMode });
    let q = base.eq("team_id", team_id);
    // Raiz: parent_id nulo (`is`). Pasta: igualdade de ID (`eq`) — `is` só aceita nulo.
    if (scope === "root") q = q.is("parent_id", null);
    if (scope === "children") q = q.eq("parent_id", parent_id as string);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("services", data ?? [], { total: count, payload: { view: full ? "full" : "summary", scope } });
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

