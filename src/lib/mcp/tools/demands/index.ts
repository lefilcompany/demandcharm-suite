import { defineTool } from "@lovable.dev/mcp-js";
import { idempotentWrite, unprotected, zIdempotencyKey, NO_KEY_WARNING } from "../../_shared/idempotency";
import { openPage, project, zPage, zView, type View } from "../../_shared/pagination";
import { DEMAND_LIST_COLS, DEMAND_SUMMARY, assigneeEmbed, assigneeFilter, type DemandListRow, overdueReference, overdueUnknownWarning, readOverdue, searchFilter, toListedDemand, zAssigneeId, zAssigneeRole, zListTimezone } from "./listing";
import { z } from "zod";
import { sb, type Json, type Row, type Update } from "../../_shared/supabase";
import { jsonObject } from "../../_shared/json";
import { ok, okCreated, okUpdated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { affectedRow, applyState, noEffect } from "../../_shared/effect";
import { urls } from "../../_shared/urls";
import { zUuid, zPriority, zIsoDate, zCalendarDate, zAeiouOrigin, PRIORITY_DB, definedOnly } from "../../_shared/zod-common";
import { assigneeState, historyView, HISTORY_LIMIT, type HistoryAccess } from "./detail";
import { KEPT_RESPONSIBLE_WARNING, RESTORE_GUIDE, deliveredRefusal, isDeliveredStage, lastParticipant, linkRole, moveError, responsibleNotFollower, stageRefusal, trashState, trashedRefusal, type AssigneeLink } from "./transitions";
import { INDEX_CONVENTION, MAX_CHAIN, checkPlan, cycleRefusal, idMap, otherBoard, ownParent, raceRefusal, selfDependency, trashedEnd, unverifiableChain } from "./tree";
import { callReschedule, decideDeadline, deadlineDay, mixedDeadlineRefusal } from "./deadline";

const DEMAND_COLS = "id, title, description, status_id, board_id, team_id, due_date, original_due_date, priority, board_sequence_number, service_id, parent_demand_id, is_overdue, archived, delivered_at, created_by, created_at, updated_at";

type EditableField = "title" | "description" | "priority" | "service_id";

type Stage = { link_id: string; status_id: string; position: number; name: string };

/** Etapas ativas do quadro que o papel enxerga. `status_id` é o que a demanda grava; `link_id` é o vínculo. */
type StageRow = Pick<Row<"board_statuses">, "id" | "status_id" | "position" | "is_active" | "visible_to_roles"> & {
  status: Pick<Row<"demand_statuses">, "id" | "name"> | null;
};

function allowedStages(rows: StageRow[] | null, role: string | null): Stage[] {
  // O tipo vem da projeção; a forma é conferida em tempo de execução (uma linha solta vira lista).
  const list: StageRow[] = Array.isArray(rows) ? rows : rows ? [rows] : [];
  return list.flatMap((row) => {
    if (row.is_active === false) return [];
    const st = Array.isArray(row.status) ? row.status[0] : row.status;
    const status_id = row.status_id ?? st?.id;
    if (!status_id) return [];
    const visibleTo = Array.isArray(row.visible_to_roles) && row.visible_to_roles.length ? row.visible_to_roles : null;
    if (role && visibleTo && !visibleTo.includes(role)) return [];
    return [{ link_id: row.id, status_id, position: row.position ?? 0, name: String(st?.name ?? "") }];
  });
}

/** Etapa de entrada do quadro: espelho de `board_entry_status_id` no banco. */
function entryStage(stages: Stage[]): Stage | undefined {
  const rank = (name: string) => {
    const n = name.trim().toLowerCase();
    if (["fazendo", "em ajuste", "ajuste"].includes(n)) return 3;
    if (["solicitações", "solicitacoes", "atrasado"].includes(n)) return 2;
    if (n.startsWith("aprova") || n.startsWith("em revis") || n.startsWith("em_aprova")) return 1;
    return 0;
  };
  return stages
    .filter((s) => s.name.trim().toLowerCase() !== "entregue")
    .sort((a, b) => rank(a.name) - rank(b.name) || a.position - b.position)[0];
}

/** Erro de uma função transacional: como ela é tudo ou nada, nenhuma parte ficou gravada. */
function transactionError(e: { message?: string; code?: string }, resource: string, kept: string) {
  const message = e.message ?? "";
  const detail = (prefix: string) => `${message.slice(prefix.length).trim()} ${kept}`;
  if (e.code === "PGRST202" || /could not find the function/i.test(message)) {
    return err("UNSUPPORTED", `Esta operação ainda não está instalada no banco do SoMA+. ${kept}`, { recovery: ["Usar a interface do SoMA+"] });
  }
  if (message.startsWith("NOT_FOUND:") || e.code === "P0002") return noEffect(resource);
  if (message.startsWith("VALIDATION:")) return err("VALIDATION", detail("VALIDATION:"));
  if (message.startsWith("ASSIGNEE_UNAVAILABLE:")) {
    return err("VALIDATION", detail("ASSIGNEE_UNAVAILABLE:"), { recovery: ["Escolher outra pessoa", "Ajustar o prazo da demanda"] });
  }
  if (message.startsWith("PERMISSION_DENIED:")) return err("PERMISSION_DENIED", detail("PERMISSION_DENIED:"));
  return fromPgError(e);
}

export const listDemandsTool = defineTool({
  name: "list_demands",
  title: "List demands",
  description: "List demands on a board, newest first. Optional filters, all applied in the database and combinable: status_id, priority, assignee_id (the responsible by default; assignee_role: 'any' includes followers), include_archived. Each row carries responsible_id and is_overdue (same rule and date as the board summary; see `reference`). Use view: 'summary' for compact rows and get_demand for the detail. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: {
    board_id: zUuid, status_id: zUuid.optional(), priority: zPriority.optional(), assignee_id: zAssigneeId, assignee_role: zAssigneeRole,
    include_archived: z.boolean().optional(), timezone: zListTimezone, ...zPage(), view: zView,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ board_id, status_id, priority, assignee_id, assignee_role, include_archived, timezone, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const person = assigneeFilter(assignee_id, assignee_role);
    if ("error" in person) return person.error;
    const ref = overdueReference(timezone);
    if ("error" in ref) return ref.error;
    const opened = openPage({
      tool: "list_demands", table: "demands", sort: { column: "created_at", ascending: false },
      userId: ctx.getUserId(), filters: { board_id, status_id, priority, include_archived: !!include_archived, assignee: person.filter },
      input: { limit, cursor, include_total }, defaultLimit: 50,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const client = sb(ctx);
    let q = client.from("demands").select(DEMAND_LIST_COLS, { count: page.countMode }).eq("board_id", board_id).eq("responsible.is_primary", true);
    const who = assigneeEmbed(person.filter);
    if (who) q = q.eq(`${who.embed}.user_id`, who.id).not(who.embed, "is", null);
    if (status_id) q = q.eq("status_id", status_id);
    // O banco guarda a prioridade em português; o contrato do MCP usa low/medium/high/urgent.
    if (priority) q = q.eq("priority", PRIORITY_DB[priority]);
    if (!include_archived) q = q.eq("archived", false);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    const listed = await listedDemands(client, data ?? [], page.size, view, ref.reference.timezone);
    return page.close("demands", data ?? [], { map: listed.map, total: count, extras: listed.extras, payload: { reference: ref.reference, partial: listed.partial } });
  },
});

/** Preparo comum das duas listas: atraso pela regra do resumo, responsável do vínculo principal e projeção. */
async function listedDemands(client: ReturnType<typeof sb>, rows: DemandListRow[], size: number, view: View | undefined, timezone: string) {
  // só as linhas da página: a linha lida a mais (para saber se há outra página) não é consultada
  const { overdue, unknown } = await readOverdue(client, rows.slice(0, size), timezone);
  return {
    map: (row: DemandListRow) => project(toListedDemand(row, overdue), view, DEMAND_SUMMARY),
    partial: unknown > 0,
    extras: unknown > 0 ? { warnings: [overdueUnknownWarning(unknown)] } : {},
  };
}

export const searchDemandsTool = defineTool({
  name: "search_demands",
  title: "Search demands",
  description: "Search demands whose title or description contains the text (case-insensitive, accents and punctuation matched literally, no wildcards), across the boards the account can read, newest first. Optional filters, all applied in the database and combinable: team_id, board_id, status_id, priority, assignee_id (the responsible by default; assignee_role: 'any' includes followers). Archived demands are excluded. Each row carries responsible_id and is_overdue (same rule and date as the board summary; see `reference`). Use view: 'summary' for compact rows and get_demand for the detail. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: {
    query: z.string().trim().min(1).max(200), team_id: zUuid.optional(), board_id: zUuid.optional(), status_id: zUuid.optional(), priority: zPriority.optional(),
    assignee_id: zAssigneeId, assignee_role: zAssigneeRole, timezone: zListTimezone, ...zPage(100), view: zView,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ query, team_id, board_id, status_id, priority, assignee_id, assignee_role, timezone, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const person = assigneeFilter(assignee_id, assignee_role);
    if ("error" in person) return person.error;
    const ref = overdueReference(timezone);
    if ("error" in ref) return ref.error;
    const opened = openPage({
      tool: "search_demands", table: "demands", sort: { column: "created_at", ascending: false },
      userId: ctx.getUserId(), filters: { query, team_id, board_id, status_id, priority, assignee: person.filter },
      input: { limit, cursor, include_total }, defaultLimit: 25,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const client = sb(ctx);
    let q = client.from("demands").select(DEMAND_LIST_COLS, { count: page.countMode }).eq("archived", false).eq("responsible.is_primary", true);
    const who = assigneeEmbed(person.filter);
    if (who) q = q.eq(`${who.embed}.user_id`, who.id).not(who.embed, "is", null);
    // O texto vai como literal: nenhum caractere digitado vira curinga nem outro filtro.
    q = q.or(searchFilter(query));
    if (team_id) q = q.eq("team_id", team_id);
    if (board_id) q = q.eq("board_id", board_id);
    if (status_id) q = q.eq("status_id", status_id);
    if (priority) q = q.eq("priority", PRIORITY_DB[priority]);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    const listed = await listedDemands(client, data ?? [], page.size, view, ref.reference.timezone);
    return page.close("demands", data ?? [], { map: listed.map, total: count, extras: listed.extras, payload: { reference: ref.reference, partial: listed.partial } });
  },
});

export const getDemandTool = defineTool({
  name: "get_demand",
  title: "Get demand",
  description:
    "Fetch a single demand with its responsible and followers. `assignees_status` tells apart: ok, no_responsible (people linked, none " +
    "marked as responsible), none (nobody linked, confirmed) and unavailable (the people could not be read: `assignees` is null and " +
    "`partial` is true — do not report the demand as unassigned). `demand.is_overdue` follows the board summary rule on " +
    "`reference.today` (null when unknown). A demand that does not exist or is not visible returns NOT_FOUND.",
  inputSchema: { demand_id: zUuid, timezone: zListTimezone },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, timezone }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const ref = overdueReference(timezone);
    if ("error" in ref) return ref.error;
    const client = sb(ctx);
    // falha da leitura auxiliar (inclusive de rede) nunca derruba o detalhe nem vira lista vazia
    const readPeople = async (): Promise<{ data: unknown; error: unknown }> => {
      try {
        return await client.from("demand_assignees").select("user_id, is_primary, profiles(id, full_name, avatar_url)").eq("demand_id", demand_id);
      } catch (e) { return { data: null, error: e ?? true }; }
    };
    const [{ data: demand, error }, people] = await Promise.all([
      client.from("demands").select("*").eq("id", demand_id).maybeSingle(),
      readPeople(),
    ]);
    if (error) return fromPgError(error);
    if (!demand) return err("NOT_FOUND", "Demand not found");
    const state = assigneeState(people, demand.assigned_to);
    const { overdue, unknown } = await readOverdue(client, [demand], ref.reference.timezone);
    const is_overdue = demand.archived ? false : overdue.get(demand.id) ?? null;
    return ok({
      demand: { ...demand, is_overdue },
      assignees: state.assignees,
      responsible: state.responsible,
      assignees_status: state.status,
      reference: ref.reference,
      partial: state.partial || unknown > 0,
    }, { open_url: urls.demand(demand_id), warnings: [...state.warnings, ...(unknown > 0 ? [overdueUnknownWarning(unknown)] : [])] });
  },
});

export const createDemandTool = defineTool({
  name: "create_demand",
  title: "Create demand",
  description:
    "Create a demand on a board together with its responsible and followers, in one database transaction: if any " +
    "required link fails, nothing is created. `status_id` must be the status_id of an active stage of that board that " +
    "your role can see (from list_board_statuses; not the board-stage link id); when omitted, the board entry stage " +
    "is used. `responsible_user_id` and followers must be board members; when the responsible is omitted, the caller " +
    "becomes the responsible. `aeiou_origin` is stored as sent. Send `idempotency_key` so a retried call returns the same demand " +
    "instead of creating another; `effect` is \"already_applied\" on a repeat.",
  inputSchema: {
    board_id: zUuid,
    title: z.string().trim().min(1).max(500),
    description: z.string().max(20000).optional(),
    status_id: zUuid.optional(),
    due_date: zIsoDate.optional(),
    priority: zPriority.optional(),
    service_id: zUuid.optional(),
    responsible_user_id: zUuid.optional().describe("Primary responsible (is_primary=true). Defaults to the caller."),
    follower_user_ids: z.array(zUuid).max(20).optional(),
    aeiou_origin: zAeiouOrigin.optional(),
    idempotency_key: zIdempotencyKey,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const userId = ctx.getUserId()!;

    // Leitura com as políticas da conta: quadro invisível é igual a quadro inexistente.
    const { data: board, error: bErr } = await client.from("boards").select("id, team_id").eq("id", input.board_id).maybeSingle();
    if (bErr) return fromPgError(bErr);
    if (!board) return err("NOT_FOUND", "Quadro não encontrado ou não visível para sua conta. Nada foi criado.");

    // Etapas ativas do quadro que o papel da conta enxerga, identificadas por status_id.
    const [stagesRes, memberRes] = await Promise.all([
      client.from("board_statuses")
        .select("id, status_id, position, is_active, visible_to_roles, status:demand_statuses(id, name)")
        .eq("board_id", input.board_id)
        .eq("is_active", true)
        .order("position", { ascending: true })
        .order("id", { ascending: true }),
      client.from("board_members").select("role").eq("board_id", input.board_id).eq("user_id", userId).maybeSingle(),
    ]);
    if (stagesRes.error) return fromPgError(stagesRes.error);
    if (memberRes.error) return fromPgError(memberRes.error);
    const stages = allowedStages(stagesRes.data, memberRes.data?.role ?? null);

    let status_id = input.status_id;
    if (status_id) {
      if (!stages.some((s) => s.status_id === status_id)) {
        const isLinkId = stages.some((s) => s.link_id === status_id);
        return err(
          "VALIDATION",
          isLinkId
            ? "O valor enviado é o ID do vínculo da etapa. Envie o status_id da etapa, como devolvido por list_board_statuses. Nada foi criado."
            : "A etapa informada não é uma etapa ativa deste quadro disponível para o seu papel. Nada foi criado.",
          { recovery: ["Consultar list_board_statuses deste quadro e usar o status_id"] },
        );
      }
    } else {
      status_id = entryStage(stages)?.status_id;
      if (!status_id) return err("VALIDATION", "O quadro não tem etapa ativa disponível para receber a demanda. Nada foi criado.");
    }

    const responsible = input.responsible_user_id ?? userId;
    const followers = [...new Set(input.follower_user_ids ?? [])].filter((u) => u !== responsible);
    const p_demand: Record<string, Json | undefined> = {
      board_id: input.board_id,
      status_id,
      title: input.title,
      description: input.description,
      due_date: input.due_date,
      priority: input.priority ? PRIORITY_DB[input.priority] : undefined,
      service_id: input.service_id,
      aeiou_origin: input.aeiou_origin,
    };

    // Demanda e vínculos obrigatórios na mesma transação (função do banco, com as políticas da conta).
    // Com idempotency_key, o registro da chave entra na mesma transação: repetir devolve a mesma demanda.
    let created: Record<string, any> | null;
    let idempotency = unprotected();
    if (input.idempotency_key) {
      const w = await idempotentWrite(client, {
        teamId: board.team_id, operation: "create_demand", key: input.idempotency_key, input,
        args: { demand: definedOnly(p_demand), responsible_user_id: responsible, follower_user_ids: followers },
      });
      if ("error" in w) return w.error;
      created = w.result; idempotency = w.idempotency;
    } else {
      const { data, error } = await client.rpc("create_demand_with_assignees", {
        p_demand: definedOnly(p_demand), p_responsible_user_id: responsible, p_follower_user_ids: followers,
      });
      if (error) return transactionError(error, "o quadro", "Nada foi criado.");
      created = jsonObject(data);
    }
    const demand = created?.demand;
    if (!demand?.id) return err("DB_ERROR", "O banco não devolveu a demanda criada; a criação não foi confirmada.");

    const warnings = input.responsible_user_id
      ? []
      : ["Nenhum responsável foi informado: quem criou a demanda ficou como responsável."];
    if (!idempotency.protected) warnings.push(NO_KEY_WARNING);
    return okCreated(
      { effect: idempotency.replayed ? "already_applied" : "confirmed", demand, assignees: created.assignees ?? [], responsible_user_id: responsible, idempotency },
      { open_url: urls.demand(demand.id), warnings },
    );
  },
});

export const updateDemandTool = defineTool({
  name: "update_demand",
  title: "Update demand",
  description:
    "Update demand fields (title, description, priority, service_id, due_date). Title, description and priority can be " +
    "edited on their own. The deadline is mandatory: it cannot be cleared, and changing an existing deadline requires " +
    "`due_date_reason` in a call that carries only `due_date` (same rule as reschedule_demand; the change is logged and " +
    "the original deadline stays frozen). A refused deadline change modifies nothing else in the request. `effect` is " +
    "\"confirmed\" when saved now and \"already_applied\" when the demand already had those values.",
  inputSchema: {
    demand_id: zUuid,
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().max(20000).optional(),
    due_date: zIsoDate.nullable().optional(),
    due_date_reason: z.string().trim().max(2000).optional()
      .describe("Why the deadline was renegotiated. Required (3+ characters) when due_date changes an existing deadline."),
    priority: zPriority.optional(),
    service_id: zUuid.nullable().optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, due_date, due_date_reason, ...rest }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    // Só os campos editáveis por aqui, com os nomes e tipos da tabela.
    const requested: Pick<Update<"demands">, EditableField> = definedOnly({
      title: rest.title, description: rest.description, service_id: rest.service_id,
      priority: rest.priority ? PRIORITY_DB[rest.priority] : undefined,
    });
    if (due_date === undefined && !Object.keys(requested).length) return err("VALIDATION", "No fields to update");

    // Leitura com as políticas da conta: demanda invisível e inexistente recebem a mesma recusa.
    const client = sb(ctx);
    const read = await client.from("demands").select(DEMAND_COLS).eq("id", demand_id).maybeSingle();
    if (read.error) return fromPgError(read.error);
    const current = read.data;
    if (!current) return noEffect("a demanda");

    // A regra de prazo decide antes de qualquer gravação.
    const deadline = decideDeadline(current.due_date, due_date, due_date_reason);
    if (deadline.kind === "refuse") return deadline.response;

    const patch: Update<"demands"> = {};
    for (const k of Object.keys(requested) as EditableField[]) {
      if ((current[k] ?? null) !== (requested[k] ?? null)) patch[k] = requested[k];
    }
    if (deadline.kind === "first") patch.due_date = deadline.due_date;
    const extras = { open_url: urls.demand(demand_id) };

    if (deadline.kind === "reschedule") {
      if (Object.keys(patch).length) return mixedDeadlineRefusal();
      const changed = await callReschedule(client, { demand_id, new_due_date: deadline.due_date, reason: deadline.reason });
      if ("response" in changed) return changed.response;
      const after = await client.from("demands").select(DEMAND_COLS).eq("id", demand_id).maybeSingle();
      const demand = after.data ?? null;
      const saved = demand ? deadlineDay(demand.due_date) === deadline.due_date : true;
      if (demand && !saved) {
        return err("DB_ERROR", "A mudança de prazo foi enviada, mas o prazo gravado não confere com o pedido. Consulte demand_deadline_history antes de repetir.");
      }
      return okUpdated({
        ...(demand ? { demand } : {}),
        deadline: {
          previous_due_date: current.due_date,
          new_due_date: demand?.due_date ?? changed.result.new_due_date ?? deadline.due_date,
          original_due_date: demand?.original_due_date ?? changed.result.original_due_date ?? null,
          reason: deadline.reason,
          reschedule_count: changed.result.reschedule_count ?? null,
        },
      }, demand ? extras : { ...extras, warnings: ["O prazo foi alterado e registrado, mas a demanda não pôde ser relida agora."] });
    }

    if (!Object.keys(patch).length) return okUpdated({ effect: "already_applied", demand: current }, extras);

    const { data, error } = await client.from("demands").update(patch).eq("id", demand_id).select(DEMAND_COLS).maybeSingle();
    if (error) return fromPgError(error);
    const demand = affectedRow(data);
    if (!demand) return noEffect("a demanda");
    return okUpdated({ demand }, extras);
  },
});

const MOVE_COLS = "id, title, description, status_id, board_id, team_id, due_date, original_due_date, priority, board_sequence_number, service_id, parent_demand_id, is_overdue, archived, delivered_at, created_by, created_at, updated_at, status_changed_at, status_changed_by";

export const moveDemandTool = defineTool({
  name: "move_demand",
  title: "Move demand (change status)",
  description:
    "Move a demand to another stage of its own board. `status_id` must be the status_id of an active stage of the " +
    "demand's board that your role can see (from list_board_statuses; not the board-stage link id): a stage of another " +
    "board or an inactive one is refused and nothing is written. Delivered demands and demands in the trash are not " +
    "moved. `effect` is \"confirmed\" when moved now and \"already_applied\" when the demand already was in that stage: " +
    "a repeat writes nothing and keeps the original transition date (`transition.changed_at`).",
  inputSchema: { demand_id: zUuid, status_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, status_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const userId = ctx.getUserId()!;
    const extras = { open_url: urls.demand(demand_id) };

    // Leitura com as políticas da conta: demanda invisível e inexistente recebem a mesma recusa.
    const read = await client.from("demands").select(MOVE_COLS).eq("id", demand_id).maybeSingle();
    if (read.error) return fromPgError(read.error);
    const current = read.data;
    if (!current) return noEffect("a demanda");
    if (current.archived) return trashedRefusal("demandas na lixeira não mudam de etapa");

    // Etapas ativas do quadro DA DEMANDA: a etapa pedida precisa estar entre elas.
    const [stagesRes, memberRes] = await Promise.all([
      client.from("board_statuses")
        .select("id, status_id, position, is_active, visible_to_roles, status:demand_statuses(id, name)")
        .eq("board_id", current.board_id)
        .eq("is_active", true)
        .order("position", { ascending: true })
        .order("id", { ascending: true }),
      client.from("board_members").select("role").eq("board_id", current.board_id).eq("user_id", userId).maybeSingle(),
    ]);
    if (stagesRes.error) return fromPgError(stagesRes.error);
    if (memberRes.error) return fromPgError(memberRes.error);
    const active = allowedStages(stagesRes.data, null);
    const stages = allowedStages(stagesRes.data, memberRes.data?.role ?? null);
    const target = stages.find((s) => s.status_id === status_id);
    if (!target) return stageRefusal(active.some((s) => s.link_id === status_id));
    const from = active.find((s) => s.status_id === current.status_id) ?? null;
    const transitionOf = (row: typeof current, changed: boolean) => ({
      changed,
      from_status_id: current.status_id, from_stage: from?.name ?? null,
      to_status_id: target.status_id, to_stage: target.name,
      changed_at: row.status_changed_at ?? null, changed_by: row.status_changed_by ?? null,
      delivered_at: row.delivered_at ?? null,
    });

    // Repetição: a demanda já está na etapa pedida. Nada é gravado, a data da transição fica como estava.
    if (current.status_id === status_id) {
      return okUpdated({ effect: "already_applied", demand: current, transition: transitionOf(current, false) }, extras);
    }
    if (isDeliveredStage(from?.name)) return deliveredRefusal();

    // A data da transição é do banco (gatilho, só quando a etapa muda); a condição da etapa lida impede que
    // duas chamadas iguais gravem duas vezes.
    const { data, error } = await client.from("demands")
      .update({ status_id, status_changed_by: userId })
      .eq("id", demand_id).eq("status_id", current.status_id).eq("archived", false)
      .select(MOVE_COLS).maybeSingle();
    if (error) return moveError(error);
    const demand = affectedRow(data);
    if (!demand) {
      const again = await client.from("demands").select(MOVE_COLS).eq("id", demand_id).maybeSingle();
      if (again.error) return fromPgError(again.error);
      if (!again.data) return noEffect("a demanda");
      if (again.data.status_id === status_id && !again.data.archived) {
        return okUpdated({ effect: "already_applied", demand: again.data, transition: transitionOf(again.data, false) }, extras);
      }
      if (again.data.status_id !== current.status_id || again.data.archived) {
        return err("CONFLICT", "A demanda mudou de etapa ou foi para a lixeira durante a chamada. Nada foi gravado por esta chamada.", {
          recovery: ["Ler a demanda com get_demand e decidir de novo"],
        });
      }
      return noEffect("a demanda");
    }
    if (demand.status_id !== status_id) {
      return err("DB_ERROR", "A mudança foi enviada, mas o banco manteve a demanda em outra etapa. Consulte get_demand antes de repetir.");
    }
    return okUpdated({ demand, transition: transitionOf(demand, true) }, extras);
  },
});

export const assignDemandTool = defineTool({
  name: "assign_demand",
  title: "Assign responsible",
  description:
    "Set the primary responsible for a demand in one database transaction: the previous responsible becomes a " +
    "follower and nobody is removed. If the change fails, the original responsible stays. The person must be a member " +
    "of the demand's board. `effect` is \"confirmed\" when changed now and \"already_applied\" when that person " +
    "already was the responsible.",
  inputSchema: { demand_id: zUuid, user_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, user_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    // Rebaixar o anterior e promover o novo acontecem juntos no banco, uma troca por vez em cada demanda.
    const { data, error } = await sb(ctx).rpc("set_demand_responsible", { p_demand_id: demand_id, p_user_id: user_id });
    if (error) return transactionError(error, "a demanda", "O responsável atual foi mantido.");
    const result = jsonObject(data);
    if (!result?.assignee) return noEffect("a demanda");
    return okUpdated({
      effect: result.effect === "already_applied" ? "already_applied" : "confirmed",
      assignee: result.assignee,
      previous_responsible_user_id: result.previous_responsible_user_id ?? null,
      assignees: result.assignees ?? [],
    }, { open_url: urls.demand(demand_id) });
  },
});

const LINK_COLS = "id, demand_id, user_id, is_primary, assigned_at";

export const addFollowerTool = defineTool({
  name: "add_follower",
  title: "Add follower",
  description:
    "Add a follower (non-primary assignee) to a demand. The person must be a member of the demand's board. Someone who " +
    "is already linked keeps the current role: the responsible stays responsible and nothing is written (`effect` " +
    "\"already_applied\", `role` tells which one). To change the responsible use assign_demand.",
  inputSchema: { demand_id: zUuid, user_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, user_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const extras = { open_url: urls.demand(demand_id) };
    const dem = await client.from("demands").select("id, board_id, archived").eq("id", demand_id).maybeSingle();
    if (dem.error) return fromPgError(dem.error);
    if (!dem.data) return noEffect("a demanda");

    const readLink = () => client.from("demand_assignees").select(LINK_COLS).eq("demand_id", demand_id).eq("user_id", user_id).maybeSingle();
    // Quem já está ligado à demanda fica como está: nunca um incluir-ou-atualizar, que rebaixaria o responsável.
    const kept = (link: AssigneeLink) => okCreated(
      { effect: "already_applied", assignee: link, role: linkRole(link), already_linked: true },
      link.is_primary ? { ...extras, warnings: [KEPT_RESPONSIBLE_WARNING] } : extras,
    );
    const existing = await readLink();
    if (existing.error) return fromPgError(existing.error);
    if (existing.data) return kept(existing.data);
    if (dem.data.archived) return trashedRefusal("não recebe acompanhantes");

    const member = await client.from("board_members").select("user_id").eq("board_id", dem.data.board_id).eq("user_id", user_id).maybeSingle();
    if (member.error) return fromPgError(member.error);
    if (!member.data) {
      return err("VALIDATION", "A pessoa informada não participa do quadro desta demanda ou não está visível para sua conta. Ninguém foi incluído.", {
        recovery: ["Consultar list_board_members do quadro da demanda"],
      });
    }

    const { data, error } = await client.from("demand_assignees")
      .insert({ demand_id, user_id, is_primary: false }).select(LINK_COLS).maybeSingle();
    if (error) {
      if (error.code === "23505") {
        // outra chamada incluiu a mesma pessoa no intervalo: vale o vínculo que ficou
        const again = await readLink();
        if (again.data) return kept(again.data);
      }
      return transactionError(error, "a demanda", "Ninguém foi incluído.");
    }
    const link = affectedRow(data);
    if (!link) return noEffect("a demanda");
    return okCreated({ effect: "confirmed", assignee: link, role: linkRole(link), already_linked: false }, extras);
  },
});

export const removeFollowerTool = defineTool({
  name: "remove_follower",
  title: "Remove follower",
  description:
    "Remove a follower (non-primary) from a demand. The responsible is never removed here: asking for the " +
    "responsible is refused and nothing is written (change it first with assign_demand). The only person linked to a " +
    "demand that has no responsible is not removed either. Someone who is not linked returns NOT_FOUND with effect \"none\".",
  inputSchema: { demand_id: zUuid, user_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, user_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const dem = await client.from("demands").select("id").eq("id", demand_id).maybeSingle();
    if (dem.error) return fromPgError(dem.error);
    if (!dem.data) return noEffect("a demanda");
    const people = await client.from("demand_assignees").select("id, user_id, is_primary").eq("demand_id", demand_id);
    if (people.error) return fromPgError(people.error);
    const links = people.data ?? [];
    const link = links.find((p) => p.user_id === user_id);
    if (!link) return noEffect("o acompanhante da demanda");
    if (link.is_primary) return responsibleNotFollower();
    const responsible = links.find((p) => p.is_primary) ?? null;
    if (!responsible && links.length === 1) return lastParticipant();

    // A condição `is_primary = false` vale no banco no instante da exclusão: quem virou responsável no intervalo fica.
    const { data, error } = await client.from("demand_assignees").delete()
      .eq("id", link.id).eq("is_primary", false).select("id, user_id");
    if (error) return fromPgError(error);
    if (!affectedRow(data)) {
      const again = await client.from("demand_assignees").select("id, is_primary").eq("id", link.id).maybeSingle();
      if (again.data?.is_primary) return responsibleNotFollower();
      return noEffect("o acompanhante da demanda");
    }
    return okDeleted(user_id, { open_url: urls.demand(demand_id) }, {
      demand_id, responsible_user_id: responsible?.user_id ?? null, remaining_people: links.length - 1,
    });
  },
});

const DEP_COLS = "id, demand_id, depends_on_demand_id, created_at";

export const addDependencyTool = defineTool({
  name: "add_dependency",
  title: "Add demand dependency",
  description:
    "Declare that one demand depends on (is blocked by) another. Both demands must be visible to your account, active (not in " +
    "the trash) and on the same board. Refused, with nothing written: a demand depending on itself, a subdemand depending on " +
    "its own parent, and a link that would close a cycle. Repeating the same dependency returns the existing link with " +
    "`effect` \"already_applied\".",
  inputSchema: { demand_id: zUuid, depends_on_demand_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, depends_on_demand_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    if (demand_id === depends_on_demand_id) return selfDependency();
    const client = sb(ctx);
    const extras = { open_url: urls.demand(demand_id) };

    // Os dois extremos lidos com as políticas da conta: o banco só confere a demanda dependente.
    const ends = await client.from("demands").select("id, board_id, parent_demand_id, archived").in("id", [demand_id, depends_on_demand_id]);
    if (ends.error) return fromPgError(ends.error);
    const dependent = ends.data?.find((d) => d.id === demand_id);
    const blocker = ends.data?.find((d) => d.id === depends_on_demand_id);
    if (!dependent || !blocker) return noEffect("uma das duas demandas");

    const readLink = () => client.from("demand_dependencies").select(DEP_COLS)
      .eq("demand_id", demand_id).eq("depends_on_demand_id", depends_on_demand_id).maybeSingle();
    const kept = (dependency: Row<"demand_dependencies">) => okCreated({ effect: "already_applied", dependency, already_linked: true }, extras);
    const existing = await readLink();
    if (existing.error) return fromPgError(existing.error);
    if (existing.data) return kept(existing.data);

    if (dependent.archived || blocker.archived) return trashedEnd();
    if (dependent.board_id !== blocker.board_id) return otherBoard();
    if (dependent.parent_demand_id === depends_on_demand_id) return ownParent();

    // Ciclo: existe caminho de "depende de" saindo da outra demanda e chegando a esta?
    const pathBack = async (): Promise<{ steps: number | null; error: ReturnType<typeof fromPgError> | null }> => {
      const seen = new Set<string>([depends_on_demand_id]);
      let frontier = [depends_on_demand_id];
      for (let steps = 1; frontier.length; steps++) {
        const next: string[] = [];
        for (let i = 0; i < frontier.length; i += 100) {
          const { data, error } = await client.from("demand_dependencies").select("demand_id, depends_on_demand_id").in("demand_id", frontier.slice(i, i + 100));
          if (error) return { steps: null, error: fromPgError(error) };
          for (const e of data ?? []) {
            if (e.depends_on_demand_id === demand_id) return { steps, error: null };
            if (!seen.has(e.depends_on_demand_id)) { seen.add(e.depends_on_demand_id); next.push(e.depends_on_demand_id); }
          }
        }
        if (seen.size > MAX_CHAIN) return { steps: null, error: unverifiableChain() };
        frontier = next;
      }
      return { steps: null, error: null };
    };
    const before = await pathBack();
    if (before.error) return before.error;
    if (before.steps !== null) return cycleRefusal(before.steps);

    const { data, error } = await client.from("demand_dependencies").insert({ demand_id, depends_on_demand_id }).select(DEP_COLS).maybeSingle();
    if (error) {
      if (error.code === "23505") {
        // outra chamada gravou a mesma dependência no intervalo: vale a que ficou
        const again = await readLink();
        if (again.data) return kept(again.data);
      }
      if (error.code === "23514") return selfDependency();
      return transactionError(error, "uma das duas demandas", "Nenhuma dependência foi gravada.");
    }
    const dependency = affectedRow(data);
    if (!dependency) return noEffect("uma das duas demandas");

    // Duas chamadas simultâneas em sentidos opostos passam pela conferência acima: confere de novo e desfaz a própria.
    const after = await pathBack();
    if (after.error || after.steps !== null) {
      const undo = await client.from("demand_dependencies").delete().eq("id", dependency.id).select("id");
      if (undo.error || !affectedRow(undo.data)) {
        return err("DB_ERROR", "A dependência foi gravada, mas a conferência de ciclo não pôde ser concluída nem a gravação desfeita. Confira as dependências desta demanda na tela do SoMA+ antes de continuar.");
      }
      return after.error ?? raceRefusal();
    }
    return okCreated({ effect: "confirmed", dependency, already_linked: false }, extras);
  },
});

const ARCHIVE_COLS = "id, title, description, status_id, board_id, team_id, due_date, original_due_date, priority, board_sequence_number, service_id, parent_demand_id, is_overdue, archived, delivered_at, created_by, created_at, updated_at, archived_at, trash_expires_at";

export const archiveDemandTool = defineTool({
  name: "archive_demand",
  title: "Archive demand",
  description:
    "Send a demand to the trash (reversible for 30 days — removes it from active views). Same effect as delete_demand " +
    "without `permanent`. `effect` is \"confirmed\" when it was moved now and \"already_applied\" when it was already in " +
    "the trash: a repeat writes nothing and `trash.archived_at` keeps the first date. `restore` explains how the demand " +
    "is restored in the SoMA+ app (the MCP does not restore) and how to verify it with get_demand.",
  inputSchema: { demand_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const extras = { open_url: urls.demand(demand_id) };
    const read = await client.from("demands").select(ARCHIVE_COLS).eq("id", demand_id).maybeSingle();
    if (read.error) return fromPgError(read.error);
    if (!read.data) return noEffect("a demanda");
    if (read.data.archived) {
      return okUpdated({ effect: "already_applied", demand: read.data, trash: trashState(read.data), restore: RESTORE_GUIDE }, extras);
    }
    // A data da lixeira é do banco (gatilho) e só na primeira vez: nada de data enviada daqui, e a condição
    // `archived = false` impede que uma repetição simultânea grave por cima.
    const { data, error } = await client.from("demands")
      .update({ archived: true }).eq("id", demand_id).eq("archived", false).select(ARCHIVE_COLS).maybeSingle();
    if (error) return fromPgError(error);
    const demand = affectedRow(data);
    if (!demand) {
      const again = await client.from("demands").select(ARCHIVE_COLS).eq("id", demand_id).maybeSingle();
      if (again.error) return fromPgError(again.error);
      if (again.data?.archived) {
        return okUpdated({ effect: "already_applied", demand: again.data, trash: trashState(again.data), restore: RESTORE_GUIDE }, extras);
      }
      return noEffect("a demanda");
    }
    return okUpdated({ demand, trash: trashState(demand), restore: RESTORE_GUIDE }, extras);
  },
});

const TRASH_COLS = "id, title, archived, archived_at, trash_expires_at";
const sameTitle = (a: string, b: string) => {
  const norm = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
};

export const deleteDemandTool = defineTool({
  name: "delete_demand",
  title: "Delete demand (to trash)",
  description:
    "Delete a demand following the app's trash policy: it goes to the trash and can be restored for 30 days " +
    "(`restorable_until`). Requires `confirm: true` and `confirm_title` with the demand's exact current title " +
    "(read it with get_demand and confirm with the user first). `effect` tells what happened: \"confirmed\" (moved now) " +
    "or \"already_applied\" (it was already in the trash; nothing was written). `permanent: true` permanently deletes " +
    "a demand that is already in the trash and cannot be undone. A demand that does not exist or is not visible to " +
    "the account returns NOT_FOUND with effect \"none\".",
  inputSchema: {
    demand_id: zUuid,
    confirm: z.literal(true).describe("Must be `true` to confirm."),
    confirm_title: z.string().trim().min(1).max(500)
      .describe("Exact current title of the demand being deleted, to prove the right resource was identified."),
    permanent: z.boolean().optional()
      .describe("`true` permanently deletes a demand that is already in the trash. Irreversible."),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, confirm, confirm_title, permanent }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    if (confirm !== true) return err("VALIDATION", "Confirmação ausente: envie confirm: true. Nada foi excluído.");
    if (typeof confirm_title !== "string" || !confirm_title.trim()) {
      return err("VALIDATION", "Informe confirm_title com o título atual da demanda para identificar o que será excluído. Nada foi excluído.", {
        recovery: ["Ler a demanda com get_demand e confirmar o título com a pessoa"],
      });
    }
    const client = sb(ctx);

    // Leitura com as políticas da conta: inexistente e invisível são indistinguíveis.
    const { data: current, error: readError } = await client.from("demands")
      .select(TRASH_COLS).eq("id", demand_id).maybeSingle();
    if (readError) return fromPgError(readError);
    if (!current) return noEffect("a demanda");
    if (!sameTitle(String(current.title ?? ""), confirm_title)) {
      return err("VALIDATION", "confirm_title não corresponde ao título atual desta demanda. Nada foi excluído.", {
        recovery: ["Ler a demanda com get_demand e confirmar o título com a pessoa"],
      });
    }
    const row = current;

    if (permanent === true) {
      // Política do produto: exclusão definitiva só a partir da lixeira.
      if (!row.archived) {
        return err("VALIDATION", "A exclusão definitiva só vale para demandas que já estão na lixeira. Nada foi excluído.", {
          recovery: ["Chamar delete_demand sem permanent para enviar a demanda à lixeira"],
        });
      }
      const { data, error } = await client.from("demands").delete()
        .eq("id", demand_id).eq("archived", true).select("id");
      if (error) return fromPgError(error);
      if (!affectedRow(data)) return noEffect("a demanda");
      return okDeleted(demand_id, {}, { mode: "permanent", restorable_until: null });
    }

    if (row.archived) {
      return okDeleted(demand_id, { open_url: urls.demand(demand_id) }, {
        effect: "already_applied", mode: "trash", restorable_until: row.trash_expires_at ?? null,
      });
    }
    const { data, error } = await client.from("demands")
      .update({ archived: true, archived_at: new Date().toISOString() })
      .eq("id", demand_id).eq("archived", false).select(TRASH_COLS).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return noEffect("a demanda");
    return okDeleted(demand_id, { open_url: urls.demand(demand_id) }, {
      mode: "trash", restorable_until: data.trash_expires_at ?? null,
    });
  },
});

export const createDemandWithSubdemandsTool = defineTool({
  name: "create_demand_with_subdemands",
  title: "Create demand with subdemands",
  description:
    "Atomically create a parent demand and its subdemands (and optional dependencies) using the SoMA+ RPC. `status_id` must be the " +
    "status_id of an active stage of the board; when omitted, the board entry stage is used (subdemands start there too). " +
    "`aeiou_origin` is stored on the parent and on every subdemand. Send `idempotency_key` so a retried call returns the same " +
    "parent_id and subdemand_ids instead of creating the set again. " + INDEX_CONVENTION + " An index out of range, a repeated " +
    "pair, a self-reference or a cycle is refused before anything is written. `id_map` returns the created ID of the parent, of " +
    "each subdemand (by index) and of each dependency.",
  inputSchema: {
    parent: z.object({
      board_id: zUuid,
      title: z.string().min(1).max(500),
      description: z.string().max(20000).optional(),
      due_date: zIsoDate.optional(),
      priority: zPriority.optional(),
      service_id: zUuid.optional(),
      status_id: zUuid.optional(),
    }),
    subdemands: z.array(z.object({
      title: z.string().min(1).max(500),
      description: z.string().max(20000).optional(),
      due_date: zIsoDate.optional(),
      priority: zPriority.optional(),
      service_id: zUuid.optional(),
    })).max(50).optional(),
    dependencies: z.array(z.object({
      demand_index: z.number().int().min(1).describe("1-based position in `subdemands` of the subdemand that waits."),
      depends_on_index: z.number().int().min(1).describe("1-based position in `subdemands` of the subdemand it depends on."),
    })).max(100).optional(),
    aeiou_origin: zAeiouOrigin.optional(),
    idempotency_key: zIdempotencyKey,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { parent, subdemands, dependencies, aeiou_origin, idempotency_key } = input;
    // Índices, autorreferência, par repetido e ciclo: recusados antes de qualquer leitura ou gravação.
    const edges = (dependencies ?? []).map((d) => ({ demand_index: Number(d.demand_index), depends_on_index: Number(d.depends_on_index) }));
    const invalid = checkPlan(subdemands?.length ?? 0, edges);
    if (invalid) return invalid;
    const client = sb(ctx);
    const userId = ctx.getUserId()!;

    // Quadro lido com as políticas da conta: a equipe e a etapa vêm dele, nunca da entrada.
    const { data: board, error: bErr } = await client.from("boards").select("id, team_id").eq("id", parent.board_id).maybeSingle();
    if (bErr) return fromPgError(bErr);
    if (!board) return err("NOT_FOUND", "Quadro não encontrado ou não visível para sua conta. Nada foi criado.");
    const [stagesRes, memberRes] = await Promise.all([
      client.from("board_statuses")
        .select("id, status_id, position, is_active, visible_to_roles, status:demand_statuses(id, name)")
        .eq("board_id", parent.board_id)
        .eq("is_active", true)
        .order("position", { ascending: true })
        .order("id", { ascending: true }),
      client.from("board_members").select("role").eq("board_id", parent.board_id).eq("user_id", userId).maybeSingle(),
    ]);
    if (stagesRes.error) return fromPgError(stagesRes.error);
    if (memberRes.error) return fromPgError(memberRes.error);
    const stages = allowedStages(stagesRes.data, memberRes.data?.role ?? null);
    const entry = entryStage(stages)?.status_id;
    if (parent.status_id && !stages.some((s) => s.status_id === parent.status_id)) {
      return err("VALIDATION", "A etapa informada não é uma etapa ativa deste quadro disponível para o seu papel. Nada foi criado.", {
        recovery: ["Consultar list_board_statuses deste quadro e usar o status_id"],
      });
    }
    const parentStatus = parent.status_id ?? entry;
    if (!parentStatus || !entry) return err("VALIDATION", "O quadro não tem etapa ativa disponível para receber a demanda. Nada foi criado.");

    // A função composta roda com privilégio próprio: o serviço precisa ser visível para a conta antes de ser ligado.
    const serviceIds = [...new Set([parent.service_id, ...(subdemands ?? []).map((s) => s.service_id)].filter((v): v is string => !!v))];
    if (serviceIds.length) {
      const services = await client.from("services").select("id").in("id", serviceIds);
      if (services.error) return fromPgError(services.error);
      const visible = new Set((services.data ?? []).map((s) => s.id));
      if (serviceIds.some((id) => !visible.has(id))) {
        return err("VALIDATION", "Um dos serviços informados não existe ou não está visível para sua conta. Nada foi criado.", {
          recovery: ["Consultar list_services da equipe do quadro e usar o ID devolvido"],
        });
      }
    }

    // O banco guarda a prioridade em português; equipe e etapa acompanham cada linha.
    const toDb = (d: { priority?: keyof typeof PRIORITY_DB }) => (d.priority ? { priority: PRIORITY_DB[d.priority] } : {});
    const p_parent = definedOnly({ ...parent, ...toDb(parent), status_id: parentStatus, team_id: board.team_id });
    const p_subdemands = (subdemands ?? []).map((sub) => definedOnly({ ...sub, ...toDb(sub), status_id: entry }));
    const p_dependencies = edges;

    let result: Json | undefined;
    let idempotency = unprotected();
    if (idempotency_key || aeiou_origin) {
      // Criação, origem AEIOU e registro da chave na mesma transação.
      const w = await idempotentWrite(client, {
        teamId: board.team_id, operation: "create_demand_with_subdemands", key: idempotency_key, input,
        args: definedOnly({ parent: p_parent, subdemands: p_subdemands, dependencies: p_dependencies, aeiou_origin }),
      });
      if ("error" in w) return w.error;
      result = w.result; idempotency = w.idempotency;
    } else {
      const { data, error } = await client.rpc("create_demand_with_subdemands", { p_parent, p_subdemands, p_dependencies });
      if (error) return fromPgError(error);
      result = data;
    }
    const created = jsonObject(result ?? null);
    if (typeof created?.parent_id !== "string") return err("DB_ERROR", "O banco não devolveu a demanda criada; a criação não foi confirmada.");
    const map = idMap({ parent_id: created.parent_id, subdemand_ids: created.subdemand_ids }, subdemands ?? [], p_dependencies);
    const warnings = idempotency.protected ? [] : [NO_KEY_WARNING];
    if (!map.complete) warnings.push("O banco devolveu um número de subdemandas diferente do pedido: confira a demanda principal com get_demand antes de continuar.");
    return okCreated({ result: created, id_map: map, idempotency }, { open_url: urls.demand(created.parent_id), warnings });
  },
});

export const rescheduleDemandTool = defineTool({
  name: "reschedule_demand",
  title: "Reschedule demand deadline",
  description:
    "Change a demand deadline with a mandatory justification. The original (first) deadline stays frozen and every change is logged. " +
    "`new_due_date` must be a real calendar date. `effect` is \"already_applied\" when the demand already has that deadline (nothing is " +
    "logged). Send `idempotency_key` so a retried call never logs a second event, even if the deadline changed again in between.",
  inputSchema: {
    demand_id: zUuid,
    new_due_date: zCalendarDate,
    reason: z.string().trim().min(3).max(2000).refine((v) => /[\p{L}\p{N}]/u.test(v), "The reason must contain words, not only punctuation")
      .describe("Why the deadline was renegotiated."),
    idempotency_key: zIdempotencyKey,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { demand_id, new_due_date, reason, idempotency_key } = input;
    // A função de negócio só confere a participação no quadro. A leitura com as políticas da conta
    // garante que ninguém mude o prazo de uma demanda que não enxerga (ex.: solicitante).
    const client = sb(ctx);
    const read = await client.from("demands").select("id, team_id, due_date, original_due_date").eq("id", demand_id).maybeSingle();
    if (read.error) return fromPgError(read.error);
    const current = read.data;
    if (!current) return noEffect("a demanda");
    const extras = { open_url: urls.demand(demand_id) };
    if (idempotency_key) {
      // Com chave, a conferência do prazo atual, a mudança e o registro da chave acontecem em uma transação,
      // em fila por demanda: repetir a chamada devolve o primeiro resultado mesmo que o prazo já seja outro.
      const written = await idempotentWrite(client, {
        teamId: current.team_id, operation: "reschedule_demand",
        args: { demand_id, new_due_date, reason }, key: idempotency_key, input,
      });
      if ("error" in written) return written.error;
      const repeated = written.idempotency.replayed || written.result.effect === "already_applied";
      return okUpdated({ effect: repeated ? "already_applied" : "confirmed", result: written.result, idempotency: written.idempotency }, extras);
    }
    if (deadlineDay(current.due_date) === new_due_date) {
      return okUpdated({
        effect: "already_applied",
        result: { demand_id, original_due_date: current.original_due_date ?? null, previous_due_date: current.due_date, new_due_date: current.due_date },
        idempotency: unprotected(),
      }, extras);
    }
    const changed = await callReschedule(client, { demand_id, new_due_date, reason });
    if ("response" in changed) return changed.response;
    return okUpdated({
      result: { ...changed.result, previous_due_date: current.due_date },
      idempotency: unprotected(),
    }, { ...extras, warnings: [NO_KEY_WARNING] });
  },
});

export const demandDeadlineHistoryTool = defineTool({
  name: "demand_deadline_history",
  title: "Demand deadline history",
  description:
    "Original (frozen) deadline, current deadline and every recorded change, oldest first (ties broken by id), each with its reason, " +
    "author and kind (first_deadline or reschedule). `history_status` tells apart none (no change, confirmed) from not_visible/unavailable " +
    "(`changes` is null and `partial` is true — do not report zero reschedules). `checks` says whether the stored deadlines match the events; " +
    "`is_overdue` follows the board summary rule on `reference.today`.",
  inputSchema: { demand_id: zUuid, timezone: zListTimezone },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, timezone }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const ref = overdueReference(timezone);
    if ("error" in ref) return ref.error;
    const client = sb(ctx);
    const { data: demand, error } = await client.from("demands")
      .select("id, title, board_id, board_sequence_number, due_date, original_due_date, is_overdue, delivered_at, archived")
      .eq("id", demand_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!demand) return err("NOT_FOUND", "Demand not found");
    const { data: changes, error: cErr, count } = await client.from("demand_due_date_changes")
      .select("id, previous_due_date, new_due_date, reason, changed_by, created_at", { count: "exact" })
      .eq("demand_id", demand_id)
      .order("created_at", { ascending: true }).order("id", { ascending: true })
      .limit(HISTORY_LIMIT);
    if (cErr) return fromPgError(cErr);
    const rows = changes ?? [];
    // Só quem participa do quadro lê os eventos. Lista vazia para quem não participa não é "nunca mudou".
    let access: HistoryAccess = "member";
    if (rows.length === 0) {
      const member = await client.rpc("is_board_member", { _user_id: ctx.getUserId()!, _board_id: demand.board_id });
      access = member.error ? "unknown" : member.data === true ? "member" : "not_member";
    }
    const history = historyView(demand, rows, count ?? null, access);
    const { overdue, unknown } = await readOverdue(client, [demand], ref.reference.timezone);
    const is_overdue = demand.archived ? false : overdue.get(demand.id) ?? null;
    return ok({
      demand: { ...demand, is_overdue },
      original_due_date: demand.original_due_date,
      current_due_date: demand.due_date,
      reschedule_count: history.reschedule_count,
      event_count: history.event_count,
      unjustified_count: history.unjustified_count,
      changes: history.changes,
      history_status: history.status,
      checks: history.checks,
      is_overdue,
      reference: ref.reference,
      partial: history.partial || unknown > 0,
    }, { open_url: urls.demand(demand_id), warnings: [...history.warnings, ...(unknown > 0 ? [overdueUnknownWarning(unknown)] : [])] });
  },
});
