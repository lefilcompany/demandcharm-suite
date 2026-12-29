import { defineTool } from "@lovable.dev/mcp-js";
import { idempotentWrite, unprotected, zIdempotencyKey, NO_KEY_WARNING } from "../../_shared/idempotency";
import { openPage, project, zPage, zView } from "../../_shared/pagination";
import { z } from "zod";
import { sb, type Db, type Row } from "../../_shared/supabase";
import { ok, okCreated, okUpdated, err, fromPgError, requireAuth, type ErrorCode } from "../../_shared/envelope";
import { urls } from "../../_shared/urls";
import { zUuid, zPriority, zIsoDate, definedOnly } from "../../_shared/zod-common";
import { affectedRow, noEffect } from "../../_shared/effect";
import { buildMeetingRange, emptyMeetingForm, DEFAULT_MEETING_TIMEZONE } from "../../../meetingUtils";

const MIN_REASON = 3;
const APPROVER_ROLES = ["admin", "moderator"];
const STATUS_LABEL: Record<string, string> = { pending: "pendente", approved: "aprovada", rejected: "rejeitada", returned: "devolvida" };
const UNCHANGED = "A solicitação continua como estava e nenhuma demanda foi criada.";

/** Erro da função de aprovação: ela é tudo ou nada, então a solicitação não mudou. */
function approvalError(e: { message?: string; code?: string }) {
  const message = (e.message ?? "Erro no banco").replace(/\.$/, "");
  const detail = `${message}. ${UNCHANGED}`;
  if (/n[ãa]o encontrada/i.test(message)) return noEffect("a solicitação");
  if (/permiss[ãa]o/i.test(message)) return err("PERMISSION_DENIED", detail);
  if (/j[áa] aprovada/i.test(message)) {
    return err("VALIDATION", "Esta solicitação consta como aprovada, mas sem demanda vinculada. Nada foi criado agora; confira a solicitação no SoMA+.");
  }
  if (e.code === "P0001" || /pendentes|sem quadro|status padr[ãa]o/i.test(message)) return err("VALIDATION", detail);
  const base = fromPgError(e);
  return err(base.structuredContent.error_code as ErrorCode, detail);
}

/** A conta é aprovadora desta solicitação? (administrador ou coordenador do quadro ou da equipe) */
async function isApprover(
  client: Db, userId: string, request: Pick<Row<"demand_requests">, "board_id" | "team_id">,
): Promise<boolean | { error: { message?: string; code?: string } }> {
  if (request.board_id) {
    const { data, error } = await client.from("board_members").select("role").eq("board_id", request.board_id).eq("user_id", userId);
    if (error) return { error };
    if ((data ?? []).some((m) => APPROVER_ROLES.includes(m.role))) return true;
  }
  const { data, error } = await client.from("team_members").select("role").eq("team_id", request.team_id).eq("user_id", userId);
  if (error) return { error };
  return (data ?? []).some((m) => APPROVER_ROLES.includes(m.role));
}

export const listDemandRequestsTool = defineTool({
  name: "list_demand_requests",
  title: "List demand requests",
  description: "List demand requests (solicitations) for a team, newest first, filterable by status. Use view: 'summary' for compact rows and get_demand_request for the detail. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { team_id: zUuid, status: z.enum(["pending", "approved", "rejected", "returned"]).optional(), ...zPage(), view: zView },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, status, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_demand_requests", table: "demand_requests", sort: { column: "created_at", ascending: false },
      userId: ctx.getUserId(), filters: { team_id, status }, input: { limit, cursor, include_total }, defaultLimit: 50,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("demand_requests").select("*", { count: page.countMode }).eq("team_id", team_id);
    if (status) q = q.eq("status", status);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("requests", data ?? [], { map: (row) => project(row, view, ["id", "title", "status", "priority", "board_id", "service_id", "created_by", "created_at", "responded_at", "approved_demand_id"]), total: count });
  },
});

export const getDemandRequestTool = defineTool({
  name: "get_demand_request",
  title: "Get demand request",
  description: "Fetch a demand request by id.",
  inputSchema: { request_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ request_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("demand_requests").select("*").eq("id", request_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return err("NOT_FOUND", "Request not found");
    return ok({ request: data }, { open_url: urls.request(request_id) });
  },
});

export const createDemandRequestTool = defineTool({
  name: "create_demand_request",
  title: "Create demand request",
  description: "Create a solicitation. Use when the user is a requester or shouldn't create a demand directly. Send `idempotency_key` so a retried call does not create the request twice.",
  inputSchema: {
    team_id: zUuid,
    title: z.string().min(1).max(500),
    description: z.string().max(20000).optional(),
    board_id: zUuid.optional(),
    service_id: zUuid.optional(),
    priority: zPriority.optional(),
    idempotency_key: zIdempotencyKey,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { idempotency_key, ...fields } = input;
    const client = sb(ctx);
    if (idempotency_key) {
      const { team_id, ...row } = fields;
      const w = await idempotentWrite(client, { teamId: team_id, operation: "create_demand_request", args: { row: definedOnly(row) }, key: idempotency_key, input });
      if ("error" in w) return w.error;
      const request = w.result.row;
      const id = request && typeof request === "object" && !Array.isArray(request) && typeof request.id === "string" ? request.id : null;
      return okCreated({ request: request ?? null, idempotency: w.idempotency }, { open_url: id ? urls.request(id) : null });
    }
    const { data, error } = await client.from("demand_requests")
      .insert({ ...fields, created_by: ctx.getUserId(), status: "pending" }).select().maybeSingle();
    if (error) return fromPgError(error);
    return okCreated({ request: data, idempotency: unprotected() }, { open_url: data ? urls.request(data.id) : null, warnings: [NO_KEY_WARNING] });
  },
});

export const respondToRequestTool = defineTool({
  name: "respond_to_request",
  title: "Respond to demand request",
  description:
    "Approve, reject or return a demand request, following the same flow as the SoMA+ app. " +
    "approve: requires `responsible_user_id` (board member) and creates the demand, its sub-demands and attachments in one " +
    "database transaction; it is only confirmed with the created demand id (`parent_id`). Repeating it returns the same " +
    "`parent_id` and sub-demands (`effect: \"already_applied\"`). Meeting requests also require `due_date` (the meeting " +
    "day) and the requester's Google Calendar to be connected. reject/return: require `reason` and never create a demand.",
  inputSchema: {
    request_id: zUuid,
    action: z.enum(["approve", "reject", "return"]),
    reason: z.string().max(2000).optional().describe("Required for reject/return (3+ characters)."),
    due_date: zIsoDate.optional().describe("approve: deadline of the created demand. Required for meeting requests (meeting day)."),
    responsible_user_id: zUuid.optional().describe("approve: primary responsible of the created demand. Required to approve."),
    follower_user_ids: z.array(zUuid).max(20).optional().describe("approve: other assignees (followers)."),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  handler: async ({ request_id, action, reason, due_date, responsible_user_id, follower_user_ids }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const userId = ctx.getUserId() as string;
    const text = (reason ?? "").trim();
    if (action !== "approve" && text.length < MIN_REASON) {
      return err("VALIDATION", `Rejeitar e devolver exigem justificativa: informe reason (mínimo de ${MIN_REASON} caracteres). Nada foi alterado.`);
    }

    // Leitura com as políticas da conta: solicitação invisível e inexistente recebem a mesma recusa.
    const client = sb(ctx);
    const read = await client.from("demand_requests").select("*").eq("id", request_id).maybeSingle();
    if (read.error) return fromPgError(read.error);
    const request = read.data;
    if (!request) return noEffect("a solicitação");
    const current = STATUS_LABEL[request.status] ?? request.status;

    if (action !== "approve") {
      const status = action === "reject" ? "rejected" : "returned";
      const verb = action === "reject" ? "rejeitadas" : "devolvidas";
      const extras = { open_url: urls.request(request_id) };
      if (request.status === status) {
        return okUpdated({ effect: "already_applied", request_id, status, demand_created: false, request }, extras);
      }
      if (request.status !== "pending") {
        return err("VALIDATION", `Só solicitações pendentes podem ser ${verb}; esta está ${current}. Nada foi alterado.`);
      }
      if (request.created_by === userId) {
        // A política do banco deixa quem pediu editar a própria solicitação pendente; responder é só para aprovadores.
        const approver = await isApprover(client, userId, request);
        if (typeof approver === "object") return fromPgError(approver.error);
        if (!approver) return err("PERMISSION_DENIED", "Só aprovadores do quadro respondem a uma solicitação. Nada foi alterado.");
      }
      const { data, error } = await client.from("demand_requests")
        .update({ status, rejection_reason: text, responded_by: userId, responded_at: new Date().toISOString() })
        .eq("id", request_id).eq("status", "pending").select().maybeSingle();
      if (error) return fromPgError(error);
      const updated = affectedRow(data);
      if (!updated) return noEffect("a solicitação");
      return okUpdated({ request_id, status, demand_created: false, request: updated }, extras);
    }

    // ---- Aprovação: mesmos passos da tela (reunião conferida antes, demanda criada pela função de negócio).
    const plan = request.meeting_plan as { time?: string; duration?: string; customMinutes?: number; createGoogleMeet?: boolean; timezone?: string } | null;
    const assignees = [...new Set([responsible_user_id, ...(follower_user_ids ?? [])].filter(Boolean) as string[])];

    if (request.status !== "approved") {
      if (request.status !== "pending") {
        return err("VALIDATION", `Apenas solicitações pendentes podem ser aprovadas; esta está ${current}. ${UNCHANGED}`, {
          recovery: ["Aguardar o solicitante reenviar a solicitação"],
        });
      }
      if (!request.board_id) return err("VALIDATION", `Solicitação sem quadro vinculado não pode ser aprovada. ${UNCHANGED}`);
      if (!responsible_user_id) {
        return err("VALIDATION", `Informe responsible_user_id: toda demanda precisa de um responsável. ${UNCHANGED}`, {
          recovery: ["Consultar list_board_members e repetir com responsible_user_id"],
        });
      }
      const members = await client.from("board_members").select("user_id").eq("board_id", request.board_id).in("user_id", assignees);
      if (members.error) return fromPgError(members.error);
      const found = new Set((members.data ?? []).map((m) => m.user_id));
      if (assignees.some((id) => !found.has(id))) {
        return err("VALIDATION", `Responsável e acompanhantes precisam participar do quadro da solicitação. ${UNCHANGED}`, {
          recovery: ["Consultar list_board_members", "Adicionar a pessoa ao quadro antes de aprovar"],
        });
      }
      if (plan) {
        if (!due_date) {
          return err("VALIDATION", `Esta solicitação é de reunião: informe due_date com o dia da reunião (o horário já está na solicitação). ${UNCHANGED}`);
        }
        const readiness = await client.rpc("get_request_meeting_readiness", { p_request_id: request_id });
        if (readiness.error) return approvalError(readiness.error);
        const ready = readiness.data as { is_meeting?: boolean; organizer_connected?: boolean } | null;
        if (!ready) {
          return err("PERMISSION_DENIED", `Não foi possível conferir os requisitos da reunião: só administradores e coordenadores do quadro aprovam solicitações de reunião. ${UNCHANGED}`);
        }
        if (!ready.organizer_connected) {
          return err("VALIDATION", `O solicitante precisa conectar o Google Calendar antes da aprovação, porque a reunião é criada na agenda dele. ${UNCHANGED}`, {
            recovery: ["Pedir ao solicitante para conectar o Google Calendar no perfil do SoMA+ e repetir a aprovação", "Devolver a solicitação com a orientação (action: return)"],
          });
        }
      }
    }

    const approved = await client.rpc("approve_demand_request", {
      p_request_id: request_id, p_assignee_ids: assignees, p_due_date: due_date ?? null,
    });
    if (approved.error) return approvalError(approved.error);
    const result = approved.data as { parent_id?: string; subdemand_ids?: string[]; already_approved?: boolean } | null;
    if (!result?.parent_id) {
      return err("DB_ERROR", "A aprovação não retornou a demanda criada. Confira a solicitação antes de repetir.");
    }
    const parentId = result.parent_id;
    const repeated = result.already_approved === true;
    const warnings: string[] = [];

    // Na repetição a função não devolve as subdemandas; a lista vem das filhas da demanda criada.
    let subdemandIds = result.subdemand_ids ?? [];
    if (repeated) {
      const subs = await client.from("demands").select("id").eq("parent_demand_id", parentId).order("created_at", { ascending: true });
      if (subs.error) warnings.push("As subdemandas não puderam ser lidas agora.");
      else subdemandIds = (subs.data ?? []).map((d) => d.id);
    }

    let meeting: Record<string, unknown> | null = null;
    if (plan) {
      const existing = await client.from("demand_meetings")
        .select("id, starts_at, ends_at, timezone, sync_status").eq("demand_id", parentId).maybeSingle();
      const found = existing.data;
      if (found) {
        meeting = { scheduled: true, meeting_id: found.id, starts_at: found.starts_at, ends_at: found.ends_at, timezone: found.timezone, calendar_sync: found.sync_status };
      } else if (existing.error || !due_date) {
        meeting = { scheduled: false };
        warnings.push(existing.error
          ? "A demanda foi criada, mas a reunião não pôde ser conferida agora. Repita a chamada para conferir."
          : "A demanda existe, mas a reunião ainda não foi registrada. Repita a chamada com due_date (dia da reunião).");
      } else {
        const timezone = plan.timezone || DEFAULT_MEETING_TIMEZONE;
        const range = buildMeetingRange(due_date, { ...emptyMeetingForm(), ...plan } as any, timezone);
        const saved = await client.rpc("upsert_demand_meeting", {
          p_demand_id: parentId, p_starts_at: range.starts_at, p_ends_at: range.ends_at,
          p_timezone: timezone, p_create_google_meet: plan.createGoogleMeet ?? true,
        });
        if (saved.error || !saved.data) {
          meeting = { scheduled: false };
          warnings.push("A demanda foi criada, mas a reunião não foi registrada. Repita a mesma chamada: ela não cria outra demanda e completa a reunião.");
        } else {
          meeting = { scheduled: true, meeting_id: saved.data, starts_at: range.starts_at, ends_at: range.ends_at, timezone, calendar_sync: "pending" };
        }
      }
      if (meeting.scheduled && meeting.calendar_sync === "pending") {
        warnings.push("A reunião está registrada, mas ainda não foi enviada ao Google Calendar: abra a demanda no SoMA+ e use o botão Tentar novamente na reunião.");
      }
    }

    const after = await client.from("demand_requests").select("*").eq("id", request_id).maybeSingle();
    return okUpdated({
      effect: repeated ? "already_applied" : "confirmed",
      request_id, status: "approved", parent_id: parentId, subdemand_ids: subdemandIds, meeting,
      ...(after.data ? { request: after.data } : {}),
    }, { open_url: urls.demand(parentId), warnings });
  },
});
