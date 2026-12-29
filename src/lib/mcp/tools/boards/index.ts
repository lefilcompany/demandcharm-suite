import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb, type Db, type Enum, type Insert } from "../../_shared/supabase";
import { NO_KEY_WARNING, idempotentWrite, unprotected, zIdempotencyKey } from "../../_shared/idempotency";
import { jsonObject } from "../../_shared/json";
import { ok, okList, okCreated, okUpdated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { affectedRow, noEffect } from "../../_shared/effect";
import { urls } from "../../_shared/urls";
import { MEMBER_FIELDS, MEMBERSHIP_RESOURCE, applyMembershipChange, describeTarget, membershipOutcome, roleLabel } from "./membership";
import { zUuid, zBoardRole, zIsoDateTime, definedOnly } from "../../_shared/zod-common";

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

// Detalhe do quadro: as colunas da tabela, nomeadas uma a uma. `updated_at` é a versão usada por update_board.
const BOARD_DETAIL_FIELDS = "id, name, description, team_id, created_at, created_by, updated_at, is_default, monthly_demand_limit, whatsapp_enabled, kanban_cleared_at";
const BOARD_NOT_FOUND = "Quadro não encontrado: não existe ou não está visível para sua conta.";

/**
 * MCP-22 — como a conta enxerga o quadro. As regras do banco dão três situações:
 *  - integrante do quadro: quadro, etapas, métricas e demandas (solicitante só as que pediu);
 *  - administrador ou moderador da equipe fora do quadro: quadro, etapas e métricas, sem as linhas de demandas;
 *  - leitor de um projeto ligado ao quadro: só demandas do projeto, sem o quadro (acesso parcial).
 */
function boardAccess(role: Enum<"team_role"> | null) {
  return {
    board_role: role,
    via: role ? "board_member" as const : "team_manager" as const,
    demand_rows: role === "requester" ? "own_requests" as const : role ? "all" as const : "outside_board" as const,
  };
}

export const getBoardTool = defineTool({
  name: "get_board",
  title: "Get board",
  description: "Fetch a single board by id, with how your account sees it (`access`: your board role, whether you see it as a board member or as a team manager, and which demand rows you can list). `board.updated_at` is the version to send as `expected_updated_at` in update_board. A board you cannot see answers NOT_FOUND, the same as a board that does not exist; if your account can read some of its demands through a project, the answer says the access is partial.",
  inputSchema: { board_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const [board, member] = await Promise.all([
      client.from("boards").select(BOARD_DETAIL_FIELDS).eq("id", board_id).maybeSingle(),
      client.from("board_members").select("role").eq("board_id", board_id).eq("user_id", ctx.getUserId()!).maybeSingle(),
    ]);
    if (board.error) return fromPgError(board.error);
    if (!board.data) {
      // Acesso parcial: a conta lê demandas deste quadro (por projeto) sem enxergar o quadro. Só é dito a quem
      // já recebe essas demandas das políticas; para qualquer outra conta a resposta é a de quadro inexistente.
      const seen = await client.from("demands").select("id").eq("board_id", board_id).limit(1);
      if (!seen.error && (seen.data ?? []).length > 0) {
        const out = err("PERMISSION_DENIED", "Acesso parcial: sua conta enxerga demandas deste quadro por um projeto, mas não participa do quadro. Detalhe, etapas e resumos do quadro não estão disponíveis.", {
          recovery: ["Consultar as demandas com list_demands ou pelo projeto", "Pedir a um administrador do quadro para ser adicionado"],
        });
        return { ...out, structuredContent: { ...out.structuredContent, board_access: "partial" as const } };
      }
      return err("NOT_FOUND", BOARD_NOT_FOUND);
    }
    if (member.error) return fromPgError(member.error);
    return ok({ board: board.data, access: boardAccess(member.data?.role ?? null) }, { open_url: urls.board(board_id) });
  },
});

type PgFailure = { message?: string; code?: string; details?: string };
/** Recusa da função do aplicativo para nome repetido na equipe. */
const isDuplicateName = (e: PgFailure | undefined | null) => !!e && (e.code === "23505" || /already exists/i.test(e.message ?? ""));
const sc = (r: { structuredContent: unknown }) => r.structuredContent as { domain_code?: string };
const SERIAL_ONLY_WARNING = "Neste banco a criação de quadro ainda não tem a fila por nome: duas criações simultâneas do mesmo nome podem gerar dois quadros.";
const sameName = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();

/** Etapas de um quadro como a conta as lê, na ordem do Kanban. */
async function readBoardStages(client: Db, boardId: string) {
  const { data, error } = await client.from("board_statuses").select(BOARD_STATUS_SELECT)
    .eq("board_id", boardId).eq("is_active", true).order("position", { ascending: true }).order("id", { ascending: true });
  if (error) return { error };
  const stages = ((data ?? []) as RawBoardStatusRow[]).flatMap((row) => {
    const st = Array.isArray(row.status) ? (row.status[0] ?? null) : row.status;
    return st ? [{ id: row.id, status_id: st.id ?? row.status_id, name: st.name, color: st.color, position: row.position, adjustment_type: row.adjustment_type ?? "none" }] : [];
  });
  return { stages };
}

export const createBoardTool = defineTool({
  name: "create_board",
  title: "Create board",
  description: "Create a board in a team (team admins and moderators), through the same routine as the app: the creator becomes board admin and the default Kanban stages are created; they come back in `statuses`. Board names are unique within a team: asking again for a name that already exists creates nothing and returns the existing board (`already_existed: true`, `effect: already_applied`). Send `idempotency_key` to make a retry return the first result.",
  inputSchema: {
    team_id: zUuid,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(2000).optional(),
    idempotency_key: zIdempotencyKey,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { team_id, idempotency_key } = input;
    const name = input.name.trim(); const description = input.description?.trim() || undefined;
    const client = sb(ctx);
    const warnings: string[] = [];
    let boardId: string | null = null;
    let idempotency = unprotected();
    let refused: PgFailure | null = null;
    // Com ou sem chave, a criação passa pela função de gravação protegida: lá, duas criações simultâneas do
    // mesmo nome na equipe entram em fila e a chave (quando enviada) é registrada na mesma transação.
    const w = await idempotentWrite(client, { teamId: team_id, operation: "create_board", args: { name, description: description ?? null }, key: idempotency_key, input });
    if (!("error" in w)) {
      const created = jsonObject(w.result.board);
      boardId = typeof created?.id === "string" ? created.id : null;
      idempotency = w.idempotency;
      if (!idempotency_key) warnings.push(NO_KEY_WARNING);
    } else if (isDuplicateName(w.pg)) {
      refused = w.pg ?? null;
    } else if (sc(w.error).domain_code !== "UNSUPPORTED" || idempotency_key) {
      // Proteção pedida e ainda não instalada: nunca grava sem ela.
      return w.error;
    } else {
      // Banco ainda sem a operação protegida e nenhuma chave pedida: a função do aplicativo, direto.
      const r = await client.rpc("create_board_with_services", { p_team_id: team_id, p_name: name, ...(description ? { p_description: description } : {}) });
      if (r.error) { if (!isDuplicateName(r.error)) return fromPgError(r.error); refused = r.error; }
      else { boardId = r.data?.id ?? null; warnings.push(NO_KEY_WARNING, SERIAL_ONLY_WARNING); }
    }
    let existed = false;
    if (refused) {
      // Nome já usado na equipe: o quadro existente é lido com as políticas da conta e devolvido; nada é criado nem alterado.
      const boards = await client.from("boards").select("id, name").eq("team_id", team_id).order("created_at", { ascending: true }).order("id", { ascending: true }).limit(1000);
      if (boards.error) return fromPgError(boards.error);
      const found = (boards.data ?? []).find((b) => sameName(b.name, name));
      if (!found) return fromPgError(refused);
      boardId = found.id; existed = true;
      warnings.push("Já existia um quadro com este nome nesta equipe: nada foi criado e o quadro existente foi devolvido sem alteração.");
    }
    if (!boardId) return err("DB_ERROR", "A criação não devolveu o quadro; o efeito não foi confirmado. Consulte list_boards antes de repetir.");
    const board = await client.from("boards").select(BOARD_DETAIL_FIELDS).eq("id", boardId).maybeSingle();
    if (board.error) return fromPgError(board.error);
    if (!board.data) return err("DB_ERROR", "O quadro foi gravado, mas não pôde ser lido pela sua conta. Consulte list_boards antes de repetir.");
    const read = await readBoardStages(client, boardId);
    if (read.error) return fromPgError(read.error);
    const stages = read.stages ?? [];
    if (stages.length === 0) warnings.push("Nenhuma etapa ativa foi encontrada neste quadro: confira com list_board_statuses antes de criar demandas.");
    return okCreated({
      board: board.data, statuses: stages, statuses_count: stages.length,
      effect: existed || idempotency.replayed ? "already_applied" : "confirmed", already_existed: existed,
      idempotency, ...(stages.length === 0 ? { partial: true } : {}),
    }, { open_url: urls.board(boardId), warnings });
  },
});

const STALE_BOARD = () => {
  const out = err("CONFLICT", "O quadro foi alterado depois da versão em que esta edição se baseou. Nada foi gravado: a versão mais recente foi preservada.", {
    recovery: ["Ler o quadro de novo com get_board", "Reaplicar a edição sobre a versão atual, enviando o novo updated_at em expected_updated_at"],
    hint: "Não repita a mesma chamada: ela será recusada de novo.",
  });
  return { ...out, structuredContent: { ...out.structuredContent, effect: "none" as const } };
};
const NO_VERSION_WARNING = "Sem expected_updated_at: a edição foi aplicada sobre a versão lida nesta chamada. Para que uma edição baseada em dados antigos seja recusada, envie o updated_at do quadro que você leu.";

export const updateBoardTool = defineTool({
  name: "update_board",
  title: "Update board",
  description: "Update board name or description. Send `expected_updated_at` with the `updated_at` you read (get_board or list_boards): if the board changed since then the edit is refused with CONFLICT and nothing is written. The answer brings the new `updated_at`. `effect` is `already_applied` when the board already has the requested values.",
  inputSchema: {
    board_id: zUuid,
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).optional(),
    expected_updated_at: zIsoDateTime.optional().describe("Version the edit is based on: the board's updated_at as last read."),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, expected_updated_at, name, description }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    // Como na tela: descrição vazia limpa o campo.
    const patch = definedOnly({ name: name?.trim(), description: description === undefined ? undefined : description.trim() || null });
    const fields = Object.keys(patch) as (keyof typeof patch)[];
    if (!fields.length) return err("VALIDATION", "No fields to update");
    const client = sb(ctx);
    const current = await client.from("boards").select(BOARD_DETAIL_FIELDS).eq("id", board_id).maybeSingle();
    if (current.error) return fromPgError(current.error);
    if (!current.data) return noEffect("o quadro");
    const version = expected_updated_at ?? current.data.updated_at;
    const warnings = expected_updated_at ? [] : [NO_VERSION_WARNING];
    // A versão é comparada pelo banco (mesmo instante, qualquer formato de data), nunca como texto.
    const versionHolds = async () => {
      const probe = await client.from("boards").select("id").eq("id", board_id).eq("updated_at", version).maybeSingle();
      return probe.error ? { error: probe.error } : { holds: !!probe.data };
    };
    if (fields.every((f) => current.data[f] === patch[f])) {
      return okUpdated({ board: current.data, effect: "already_applied" }, { open_url: urls.board(board_id), warnings });
    }
    // Condição de versão na própria gravação: uma edição concorrente que chegou antes deixa esta sem linha afetada.
    const { data, error } = await client.from("boards").update(patch).eq("id", board_id).eq("updated_at", version).select(BOARD_DETAIL_FIELDS).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) {
      const v = await versionHolds();
      if (v.error) return fromPgError(v.error);
      return v.holds ? noEffect("o quadro") : STALE_BOARD();
    }
    return okUpdated({ board: data }, { open_url: urls.board(board_id), warnings });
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
  description: "Add a person of the board's team to a board with a role. It never changes the role of someone who already participates: same role answers `effect: \"already_applied\"` with `already_member: true`; a different role is refused with CONFLICT and nothing is written (use update_board_member_role to change a role). The answer names the board and the person and returns the effective role (external client members always enter as requester).",
  inputSchema: { board_id: zUuid, user_id: zUuid, role: zBoardRole },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, user_id, role }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const plan = await membershipOutcome("add_board_member", client, { board_id, user_id, role });
    if ("response" in plan) return plan.response;
    // Inclusão pura: se outra chamada incluiu a pessoa antes, o vínculo único recusa e nada é alterado.
    const { data, error } = await client.from("board_members")
      .insert({ board_id, user_id, role, added_by: ctx.getUserId() }).select(MEMBER_FIELDS).maybeSingle();
    if (error?.code === "23505") {
      const again = await membershipOutcome("add_board_member", client, { board_id, user_id, role });
      return "response" in again ? again.response : noEffect(MEMBERSHIP_RESOURCE);
    }
    if (error) return fromPgError(error);
    if (!data) return noEffect(MEMBERSHIP_RESOURCE);
    const warnings = data.role === role ? [] : [`A pessoa entrou como ${roleLabel(data.role)}, não como ${roleLabel(role)}: integrantes externos (clientes) só podem ser solicitantes.`];
    return okCreated({ member: data, effect: "confirmed", already_member: false, ...describeTarget(plan.state) }, { open_url: urls.board(board_id), warnings });
  },
});

export const updateBoardMemberRoleTool = defineTool({
  name: "update_board_member_role",
  title: "Update board member role",
  description: "Change the role of someone who already participates in a board; it never adds a person. The change is written only if the role is still the one read (otherwise CONFLICT). A board keeps at least one administrator: demoting the only one is refused. The answer names the board and the person and returns `previous_role`.",
  inputSchema: { board_id: zUuid, user_id: zUuid, role: zBoardRole },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, user_id, role }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const plan = await membershipOutcome("update_board_member_role", client, { board_id, user_id, role });
    if ("response" in plan) return plan.response;
    const applied = await applyMembershipChange(client, plan, role);
    if ("response" in applied) return applied.response;
    return okUpdated({ member: applied.member, previous_role: plan.expected, ...describeTarget(plan.state) }, { open_url: urls.board(board_id) });
  },
});

export const removeBoardMemberTool = defineTool({
  name: "remove_board_member",
  title: "Remove board member",
  description: "Remove a person's participation in ONE board. Only that link is removed: the account, the team membership and the person's other boards are untouched. A board keeps at least one administrator: removing the only one is refused. Repeating the call after the removal answers NOT_FOUND and confirms nothing. The answer names the board and the person and returns the role that was removed.",
  inputSchema: { board_id: zUuid, user_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, user_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const plan = await membershipOutcome("remove_board_member", client, { board_id, user_id });
    if ("response" in plan) return plan.response;
    const applied = await applyMembershipChange(client, plan, null);
    if ("response" in applied) return applied.response;
    return okDeleted(user_id, { open_url: urls.board(board_id) }, {
      membership_id: applied.member.id, removed_role: applied.member.role, scope: "board_membership", ...describeTarget(plan.state),
    });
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

const LINK_FIELDS = "id, board_id, service_id, monthly_limit, created_at";
const refused = (out: ReturnType<typeof err>) => ({ ...out, structuredContent: { ...out.structuredContent, effect: "none" as const } });
/** No SoMA+ o limite mensal 0 significa "sem limite". */
const describeLimit = (n: number) => (n > 0 ? `${n} por mês` : "sem limite");

export const attachServiceToBoardTool = defineTool({
  name: "attach_service_to_board",
  title: "Attach service to board",
  description: "Authorize a service of the board's team on a board, or change the monthly limit of a service already attached. `monthly_limit`: OMIT it to leave the limit untouched (a new link starts without limit; an existing link keeps its value); send a positive integer to set or change it; send null to explicitly REMOVE the limit (unlimited). 0 is stored as 'no limit' in SoMA+, so 0 is refused when it would erase an existing limit — send null for that. The answer returns `limit_change` (created | kept | changed | removed) and `previous_monthly_limit`. Note: once a board has at least one attached service, only attached services can be used in new demands of that board.",
  inputSchema: {
    board_id: zUuid, service_id: zUuid,
    monthly_limit: z.number().int().min(0).max(100000).nullable().optional()
      .describe("Omit = keep the current limit (or no limit on a new link); positive integer = demands per month; null = explicitly remove the limit."),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, service_id, monthly_limit }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const board = await client.from("boards").select("id, name, team_id").eq("id", board_id).maybeSingle();
    if (board.error) return fromPgError(board.error);
    if (!board.data) return noEffect("o quadro");
    // Serviço de outra equipe e serviço inexistente recebem a mesma recusa.
    const service = await client.from("services").select("id, name, is_folder, is_active").eq("id", service_id).eq("team_id", board.data.team_id).maybeSingle();
    if (service.error) return fromPgError(service.error);
    if (!service.data) return noEffect("o serviço, no catálogo da equipe deste quadro,");

    const describe = { board: { id: board.data.id, name: board.data.name }, service: { id: service.data.id, name: service.data.name } };
    const open_url = urls.board(board_id);
    // Omitido = não mexer; null = remoção explícita; número = valor pedido.
    const intent: "omitted" | "remove" | "set" = monthly_limit === undefined ? "omitted" : monthly_limit === null ? "remove" : "set";
    const wanted = intent === "set" ? (monthly_limit as number) : 0;
    const answer = (attachment: { monthly_limit: number }, previous: number | null, change: "created" | "kept" | "changed" | "removed", effect: "confirmed" | "already_applied", warnings: string[] = []) =>
      okCreated({ attachment, effect, already_attached: previous !== null, limit_change: change, previous_monthly_limit: previous, unlimited: attachment.monthly_limit === 0, ...describe }, { open_url, warnings });

    const readLinks = () => client.from("board_services").select(LINK_FIELDS).eq("board_id", board_id);
    const links = await readLinks();
    if (links.error) return fromPgError(links.error);
    let current = (links.data ?? []).find((l) => l.service_id === service_id) ?? null;

    if (!current) {
      const first = (links.data ?? []).length === 0;
      // Vínculo novo: sem valor informado, a coluna fica com o padrão do banco (sem limite).
      const row: Insert<"board_services"> = intent === "set" ? { board_id, service_id, monthly_limit: wanted } : { board_id, service_id };
      const created = await client.from("board_services").insert(row).select(LINK_FIELDS).maybeSingle();
      if (!created.error) {
        if (!created.data) return noEffect("o vínculo do serviço com o quadro");
        return answer(created.data, null, "created", "confirmed", first
          ? ["Este é o primeiro serviço vinculado ao quadro: a partir de agora só serviços vinculados podem ser usados em novas demandas dele."] : []);
      }
      if (created.error.code !== "23505") return fromPgError(created.error);
      // Outra chamada vinculou antes: segue como vínculo existente, sem sobrescrever.
      const again = await readLinks();
      if (again.error) return fromPgError(again.error);
      current = (again.data ?? []).find((l) => l.service_id === service_id) ?? null;
      if (!current) return noEffect("o vínculo do serviço com o quadro");
    }

    const previous = current.monthly_limit;
    if (intent === "omitted") return answer(current, previous, "kept", "already_applied");
    if (wanted === previous) return answer(current, previous, "kept", "already_applied");
    if (intent === "set" && wanted === 0) {
      return refused(err("VALIDATION", `Este serviço tem limite de ${describeLimit(previous)} neste quadro e 0 significa "sem limite". Nada foi alterado.`, {
        recovery: ["Para remover o limite, enviar monthly_limit: null", "Para manter o limite, omitir monthly_limit"],
      }));
    }
    // Só grava se o limite ainda for o lido: uma alteração que chegou antes não é sobrescrita.
    const changed = await client.from("board_services").update({ monthly_limit: wanted })
      .eq("id", current.id).eq("monthly_limit", previous).select(LINK_FIELDS).maybeSingle();
    if (changed.error) return fromPgError(changed.error);
    if (!changed.data) {
      const now = await client.from("board_services").select("monthly_limit").eq("id", current.id).maybeSingle();
      if (now.error) return fromPgError(now.error);
      if (now.data?.monthly_limit === previous) return noEffect("o vínculo do serviço com o quadro");
      return refused(err("CONFLICT", "O limite deste serviço no quadro mudou depois da leitura (outra alteração chegou antes). Nada foi alterado.", {
        recovery: ["Consultar list_board_services e decidir de novo com o valor atual"],
      }));
    }
    return answer(changed.data, previous, intent === "remove" ? "removed" : "changed", "confirmed");
  },
});
