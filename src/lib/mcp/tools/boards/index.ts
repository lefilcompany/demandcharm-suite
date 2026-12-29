import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { ok, okList, okCreated, okUpdated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { affectedRow, noEffect } from "../../_shared/effect";
import { urls } from "../../_shared/urls";
import { zUuid, zBoardRole, definedOnly } from "../../_shared/zod-common";

// boards não possui archived_at no esquema atual. O produto também não oferece
// arquivamento de quadros; a leitura deve continuar útil sem inventar esse estado.
const BOARD_OPERATIONAL_FIELDS = "id, name, description, team_id, created_at, created_by, updated_at, is_default, monthly_demand_limit";
const BOARD_ARCHIVING_WARNING = "O SoMA+ não possui arquivamento de quadros; include_archived não altera o resultado.";

export const listBoardsTool = defineTool({
  name: "list_boards",
  title: "List boards",
  description: "List boards for a team, oldest first. Board archiving is not supported, so include_archived has no effect. Respects RLS — only boards the user can see. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { team_id: zUuid, include_archived: z.boolean().optional(), ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    // include_archived não muda o conjunto (não existe arquivamento de quadro), então não entra no cursor.
    const opened = openPage({
      tool: "list_boards", table: "boards", sort: { column: "created_at", ascending: true },
      userId: ctx.getUserId(), filters: { team_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const q = sb(ctx).from("boards")
      .select(BOARD_OPERATIONAL_FIELDS, { count: page.countMode })
      .eq("team_id", team_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("boards", data ?? [], { total: count, extras: { warnings: [BOARD_ARCHIVING_WARNING] } });
  },
});

export const getBoardTool = defineTool({
  name: "get_board",
  title: "Get board",
  description: "Fetch a single board by id.",
  inputSchema: { board_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("boards").select("*").eq("id", board_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return err("NOT_FOUND", "Board not found");
    return ok({ board: data }, { open_url: urls.board(board_id) });
  },
});

export const createBoardTool = defineTool({
  name: "create_board",
  title: "Create board",
  description: "Create a new board in a team. The board is initialized with default statuses.",
  inputSchema: {
    team_id: zUuid,
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("boards")
      .insert({ ...input, created_by: ctx.getUserId() })
      .select().maybeSingle();
    if (error) return fromPgError(error);
    return okCreated({ board: data }, { open_url: data ? urls.board(data.id) : null });
  },
});

export const updateBoardTool = defineTool({
  name: "update_board",
  title: "Update board",
  description: "Update board name or description.",
  inputSchema: {
    board_id: zUuid,
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, ...fields }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const patch = definedOnly(fields);
    if (!Object.keys(patch).length) return err("VALIDATION", "No fields to update");
    const { data, error } = await sb(ctx).from("boards").update(patch).eq("id", board_id).select().maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return noEffect("o quadro");
    return okUpdated({ board: data }, { open_url: urls.board(board_id) });
  },
});

export const archiveBoardTool = defineTool({
  name: "archive_board",
  title: "Archive board",
  description: "Board archiving is unavailable because the product has no board archive state.",
  inputSchema: { board_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (_i, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    return err(
      "UNSUPPORTED",
      "O SoMA+ não possui arquivamento de quadros. Nenhum dado foi alterado.",
      {
        recovery: ["Usar a interface do SoMA+"],
        hint: "A listagem continua disponível; include_archived não altera o resultado.",
      },
    );
  },
});

// Há duas relações entre board_members e profiles: user_id (o membro) e
// added_by (quem adicionou). A ferramenta precisa sempre do perfil do membro.
const BOARD_MEMBER_SELECT =
  "id, board_id, user_id, role, added_by, joined_at, profiles:profiles!board_members_user_id_fkey(id, full_name, avatar_url, job_title)";

type RawBoardMemberRow = {
  id: string;
  board_id: string;
  user_id: string;
  role: string;
  added_by: string | null;
  joined_at: string;
  profiles:
    | { id: string; full_name: string | null; avatar_url: string | null; job_title: string | null }
    | Array<{ id: string; full_name: string | null; avatar_url: string | null; job_title: string | null }>
    | null;
};

function toBoardMember(row: RawBoardMemberRow) {
  const profile = Array.isArray(row.profiles) ? (row.profiles[0] ?? null) : row.profiles;
  return {
    id: row.id,
    board_id: row.board_id,
    user_id: row.user_id,
    role: row.role,
    added_by: row.added_by,
    joined_at: row.joined_at,
    profiles: profile ? {
      id: profile.id,
      full_name: profile.full_name,
      avatar_url: profile.avatar_url,
      job_title: profile.job_title,
    } : null,
  };
}

export const listBoardMembersTool = defineTool({
  name: "list_board_members",
  title: "List board members",
  description: "List members of a board with role, joined_at and the member's public profile, oldest membership first. Email addresses are not exposed. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { board_id: zUuid, ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_board_members", table: "board_members", sort: { column: "joined_at", ascending: true },
      userId: ctx.getUserId(), filters: { board_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const q = sb(ctx).from("board_members")
      .select(BOARD_MEMBER_SELECT, { count: page.countMode })
      .eq("board_id", board_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    const rows = (data ?? []) as RawBoardMemberRow[];
    const missingProfiles = rows.slice(0, page.size).filter((row) => toBoardMember(row).profiles === null).length;
    const warnings = missingProfiles === 0 ? [] : [
      missingProfiles === 1
        ? "1 membro está sem perfil visível; o vínculo foi mantido."
        : `${missingProfiles} membros estão sem perfil visível; os vínculos foram mantidos.`,
    ];
    return page.close("members", rows, { map: toBoardMember, total: count, extras: { warnings } });
  },
});

export const addBoardMemberTool = defineTool({
  name: "add_board_member",
  title: "Add board member",
  description: "Add a team user to a board with a specific role.",
  inputSchema: { board_id: zUuid, user_id: zUuid, role: zBoardRole },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, user_id, role }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("board_members")
      .upsert({ board_id, user_id, role }, { onConflict: "board_id,user_id" })
      .select().maybeSingle();
    if (error) return fromPgError(error);
    return okCreated({ member: data });
  },
});

export const updateBoardMemberRoleTool = defineTool({
  name: "update_board_member_role",
  title: "Update board member role",
  description: "Change a board member's role.",
  inputSchema: { board_id: zUuid, user_id: zUuid, role: zBoardRole },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, user_id, role }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("board_members")
      .update({ role }).eq("board_id", board_id).eq("user_id", user_id).select().maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return noEffect("o integrante do quadro");
    return okUpdated({ member: data });
  },
});

export const removeBoardMemberTool = defineTool({
  name: "remove_board_member",
  title: "Remove board member",
  description: "Remove a user from a board.",
  inputSchema: { board_id: zUuid, user_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, user_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("board_members").delete()
      .eq("board_id", board_id).eq("user_id", user_id).select("user_id");
    if (error) return fromPgError(error);
    if (!affectedRow(data)) return noEffect("o integrante do quadro");
    return okDeleted(user_id);
  },
});

// board_statuses guarda o vínculo (id, position, is_active, visible_to_roles);
// nome e cor da etapa vivem em demand_statuses (status_id).
const BOARD_STATUS_SELECT =
  "id, board_id, status_id, position, is_active, adjustment_type, visible_to_roles, status:demand_statuses(id, name, color, is_system)";
const NO_VALID_BOARD_STATUSES_WARNING =
  "Nenhuma etapa ativa e visível encontrada para este quadro.";

type RawBoardStatusRow = {
  id: string;
  board_id: string;
  status_id: string;
  position: number;
  is_active: boolean;
  adjustment_type: string | null;
  visible_to_roles: string[] | null;
  status:
    | { id: string; name: string; color: string; is_system?: boolean | null }
    | Array<{ id: string; name: string; color: string; is_system?: boolean | null }>
    | null;
};

export const listBoardStatusesTool = defineTool({
  name: "list_board_statuses",
  title: "List board statuses",
  description: "List active, visible Kanban stages for a board, ordered by position and id. Use status_id when creating or moving demands; id and board_status_id identify the board-stage link.",
  inputSchema: { board_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const [statusesRes, memberRes] = await Promise.all([
      client.from("board_statuses")
        .select(BOARD_STATUS_SELECT)
        .eq("board_id", board_id)
        .eq("is_active", true)
        .order("position", { ascending: true })
        .order("id", { ascending: true }),
      client.from("board_members")
        .select("role")
        .eq("board_id", board_id)
        .eq("user_id", ctx.getUserId()!)
        .maybeSingle(),
    ]);
    if (statusesRes.error) return fromPgError(statusesRes.error);
    if (memberRes.error) return fromPgError(memberRes.error);

    const userRole = (memberRes.data?.role as string | undefined) ?? null;
    const rows = (statusesRes.data ?? []) as RawBoardStatusRow[];
    const statuses = rows
      .map((row) => {
        if (!row.is_active) return null;
        const st = Array.isArray(row.status) ? (row.status[0] ?? null) : row.status;
        if (!st) return null;
        const visibleTo = row.visible_to_roles && row.visible_to_roles.length > 0 ? row.visible_to_roles : null;
        if (userRole && visibleTo && !visibleTo.includes(userRole)) return null;
        return {
          id: row.id,
          board_status_id: row.id,
          status_id: st.id ?? row.status_id,
          board_id: row.board_id,
          name: st.name,
          color: st.color,
          position: row.position,
          is_active: row.is_active,
          is_system: st.is_system ?? false,
          adjustment_type: row.adjustment_type ?? "none",
          visible_to_roles: visibleTo,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((x, y) => x.position - y.position || x.id.localeCompare(y.id));

    return okList(
      "statuses",
      statuses,
      statuses.length === 0 ? { warnings: [NO_VALID_BOARD_STATUSES_WARNING] } : {},
    );
  },
});

export const listBoardServicesTool = defineTool({
  name: "list_board_services",
  title: "List board services",
  description: "List services attached (authorized) to a board, oldest link first. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { board_id: zUuid, ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_board_services", table: "board_services", sort: { column: "created_at", ascending: true },
      userId: ctx.getUserId(), filters: { board_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("board_services").select("id, service_id, monthly_limit, created_at, services(id, name, description, estimated_hours, price_cents)", { count: page.countMode }).eq("board_id", board_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("services", data ?? [], { total: count });
  },
});

export const attachServiceToBoardTool = defineTool({
  name: "attach_service_to_board",
  title: "Attach service to board",
  description: "Authorize a service on a board, optionally with a monthly limit.",
  inputSchema: { board_id: zUuid, service_id: zUuid, monthly_limit: z.number().int().min(0).nullable().optional() },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, service_id, monthly_limit }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("board_services")
      .upsert({ board_id, service_id, monthly_limit: monthly_limit ?? null }, { onConflict: "board_id,service_id" })
      .select().maybeSingle();
    if (error) return fromPgError(error);
    return okCreated({ attachment: data });
  },
});
