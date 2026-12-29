import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb, type Enum, type Row } from "../../_shared/supabase";
import type { Effect } from "../../_shared/effect";
import { ok, okList, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { urls } from "../../_shared/urls";
import { zUuid } from "../../_shared/zod-common";

// Projeção explícita: teams também contém credenciais e dados comerciais que
// não fazem parte da descoberta nem do detalhe operacional pelo MCP.
const TEAM_OPERATIONAL_FIELDS = "id, name, description, created_at, updated_at, created_by, active";

type TeamOperational = Pick<Row<"teams">, "id" | "name" | "description" | "created_at" | "updated_at" | "created_by" | "active">;

function toTeamOperational(team: TeamOperational) {
  return {
    id: team.id,
    name: team.name,
    description: team.description,
    created_at: team.created_at,
    updated_at: team.updated_at,
    created_by: team.created_by,
    active: team.active,
  };
}

function toTeamMembership(membership: Pick<Row<"team_members">, "role" | "team_id" | "joined_at"> & { teams: TeamOperational | null }) {
  return {
    role: membership.role,
    team_id: membership.team_id,
    joined_at: membership.joined_at,
    teams: membership.teams ? toTeamOperational(membership.teams) : membership.teams,
  };
}

export const listMyTeamsTool = defineTool({
  name: "list_my_teams",
  title: "List my teams",
  description: "List the teams the signed-in user belongs to, with role. Start here.",
  inputSchema: {},
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (_i, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("team_members")
      .select(`role, team_id, joined_at, teams(${TEAM_OPERATIONAL_FIELDS})`)
      .eq("user_id", ctx.getUserId());
    if (error) return fromPgError(error);
    return okList("teams", (data ?? []).map(toTeamMembership));
  },
});

export const getTeamTool = defineTool({
  name: "get_team",
  title: "Get team",
  description: "Fetch a team by id.",
  inputSchema: { team_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("teams").select(TEAM_OPERATIONAL_FIELDS).eq("id", team_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return err("NOT_FOUND", "Team not found");
    return ok({ team: toTeamOperational(data) }, { open_url: urls.team(team_id) });
  },
});

/** MCP-21 — papéis da equipe que podem pedir o e-mail dos integrantes (dono e moderador). */
export const EMAIL_ROLES: readonly Enum<"team_role">[] = ["admin", "moderator"];
const TEAM_NOT_VISIBLE = "A equipe não existe ou sua conta não participa dela. Nada foi lido.";

type MemberRow = Pick<Row<"team_members">, "id" | "user_id" | "role" | "joined_at"> & {
  profiles: (Pick<Row<"profiles">, "id" | "full_name" | "avatar_url" | "job_title"> & { email?: string | null }) | null;
};

/** Linha devolvida: campos nomeados um a um, para que nada além deles saia; o e-mail só entra quando foi autorizado. */
function toMember(m: MemberRow, withEmail: boolean) {
  const p = m.profiles;
  return {
    id: m.id, user_id: m.user_id, role: m.role, joined_at: m.joined_at,
    profiles: p ? { id: p.id, full_name: p.full_name, avatar_url: p.avatar_url, job_title: p.job_title, ...(withEmail ? { email: p.email ?? null } : {}) } : null,
  };
}

export const listTeamMembersTool = defineTool({
  name: "list_team_members",
  title: "List team members",
  description: "List members of a team you belong to (name, job title, avatar, team role), oldest membership first. E-mail addresses are not returned by default: send `include_email: true`, which only team admins and moderators are allowed (`emails` tells what happened; `viewer_role` is your own role). Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: {
    team_id: zUuid,
    include_email: z.boolean().optional().describe("Ask for members' e-mail addresses. Honoured only for team admins and moderators; default false."),
    ...zPage(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, include_email, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    // O papel de quem consulta vem do próprio vínculo, lido com as políticas da conta.
    const me = await client.from("team_members").select("role").eq("team_id", team_id).eq("user_id", ctx.getUserId()!).maybeSingle();
    if (me.error) return fromPgError(me.error);
    if (!me.data) return err("NOT_FOUND", TEAM_NOT_VISIBLE);
    const withEmail = include_email === true && EMAIL_ROLES.includes(me.data.role);
    const emails = withEmail ? "included" : include_email === true ? "not_allowed_for_role" : "hidden";
    const opened = openPage({
      tool: "list_team_members", table: "team_members", sort: { column: "joined_at", ascending: true },
      userId: ctx.getUserId(), filters: { team_id, with_email: withEmail }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const members = client.from("team_members");
    const { data, error, count } = withEmail
      ? await page.apply(members.select("id, user_id, role, joined_at, profiles(id, full_name, avatar_url, job_title, email)", { count: page.countMode }).eq("team_id", team_id))
      : await page.apply(members.select("id, user_id, role, joined_at, profiles(id, full_name, avatar_url, job_title)", { count: page.countMode }).eq("team_id", team_id));
    if (error) return fromPgError(error);
    return page.close("members", (data ?? []) as MemberRow[], {
      total: count, map: (m) => toMember(m, withEmail), payload: { viewer_role: me.data.role, emails },
      extras: emails === "not_allowed_for_role" ? { warnings: ["E-mails omitidos: só administradores e moderadores da equipe podem consultá-los."] } : {},
    });
  },
});

export const listTeamPositionsTool = defineTool({
  name: "list_team_positions",
  title: "List team motors",
  description: "List the motors (groups of internal members) of a team, by name, with their member ids. A member can belong to several. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { team_id: zUuid, ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_team_positions", table: "team_performances", sort: { column: "name", ascending: true },
      userId: ctx.getUserId(), filters: { team_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("team_performances").select("*, team_performance_members(team_member_id)", { count: page.countMode }).eq("team_id", team_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("performances", data ?? [], { total: count });
  },
});

/** Tira o código de ingresso de qualquer texto de erro antes de ele ir para a resposta ou para o registro do servidor. */
function withoutCode<E extends { message?: string; code?: string; details?: string }>(e: E, code: string): { message?: string; code?: string } {
  const strip = (t?: string) => (t ? t.split(code).join("[código]").split(code.toLowerCase()).join("[código]") : t);
  return { code: e.code, message: strip(e.message) };
}

export const joinTeamWithCodeTool = defineTool({
  name: "join_team_with_code",
  title: "Join team with access code",
  description: "Join a team using its access code. The role is decided by the server (new members enter with the lowest team role) and returned in `role`. Calling it again for a team you already belong to changes nothing: `effect` is `already_applied`, `already_member` is true and `role` is your current role.",
  inputSchema: { access_code: z.string().trim().min(6).max(40) },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ access_code }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const userId = ctx.getUserId()!;
    const code = access_code.trim().toUpperCase(); // a função do banco compara assim
    const joined = await client.rpc("join_team_with_code", { p_code: code });
    let teamId: string | null = joined.data ?? null;
    let effect: Effect = "confirmed";
    if (joined.error) {
      if (/invalid access code/i.test(joined.error.message ?? "")) {
        return err("NOT_FOUND", "Código de acesso inválido. Nenhum vínculo foi criado.", { recovery: ["Conferir o código com quem administra a equipe"] });
      }
      if (joined.error.code !== "23505") return fromPgError(withoutCode(joined.error, code));
      // Vínculo repetido: o banco recusou a segunda linha. A equipe é lida com as políticas da conta
      // (quem já participa enxerga a própria equipe); só o ID é pedido, nunca o código.
      const team = await client.from("teams").select("id").eq("access_code", code).maybeSingle();
      if (team.error) return fromPgError(withoutCode(team.error, code));
      if (!team.data) return fromPgError(withoutCode(joined.error, code));
      teamId = team.data.id;
      effect = "already_applied";
    }
    if (!teamId) return err("DB_ERROR", "O ingresso não devolveu a equipe. Consulte list_my_teams antes de repetir.");
    const mine = await client.from("team_members").select("role, joined_at").eq("team_id", teamId).eq("user_id", userId).maybeSingle();
    if (effect === "already_applied" && !mine.data) return fromPgError(withoutCode(joined.error ?? {}, code));
    const warnings = mine.data ? [] : ["O ingresso foi feito, mas o papel não pôde ser lido agora: consulte list_my_teams."];
    return ok({
      success: true, effect, already_member: effect === "already_applied",
      team_id: teamId, role: mine.data?.role ?? null, joined_at: mine.data?.joined_at ?? null,
      result: teamId, // nome anterior do retorno, mantido
    }, { open_url: urls.team(teamId), warnings });
  },
});

export type PlanState = "active" | "trial" | "trial_expired" | "inactive" | "no_subscription";

/**
 * Situação da assinatura da equipe, com a mesma regra da função `get_team_active_plan`:
 * vale a assinatura ativa ou o período de teste ainda não vencido.
 */
export function subscriptionState(sub: { status: string; trial_ends_at: string | null } | null, now: Date = new Date()): PlanState {
  if (!sub) return "no_subscription";
  if (sub.status === "active") return "active";
  if (sub.status === "trialing") return !sub.trial_ends_at || new Date(sub.trial_ends_at).getTime() > now.getTime() ? "trial" : "trial_expired";
  return "inactive";
}

type PlanLimits = Pick<Row<"plans">, "id" | "name" | "max_boards" | "max_demands_per_month" | "max_services" | "max_notes"> & { slug?: string | null; max_members?: number | null; max_team_members?: number | null };

/** Limites de um plano. `max_team_members` é o nome antigo de `max_members`, mantido para quem já lia. */
function toLimits(p: PlanLimits) {
  const members = p.max_members ?? p.max_team_members ?? null;
  return {
    plan_id: p.id, plan_name: p.name, plan_slug: p.slug ?? null,
    max_boards: p.max_boards, max_demands_per_month: p.max_demands_per_month,
    max_members: members, max_team_members: members, max_services: p.max_services, max_notes: p.max_notes,
  };
}

export const getPlanLimitsTool = defineTool({
  name: "get_plan_limits",
  title: "Get plan limits",
  description: "Plan situation and limits of a team you can see. `state`: `active` or `trial` (a subscription is in force), `trial_expired` or `inactive` (the team had a subscription that no longer applies; it is returned in `subscription` as history) or `no_subscription`. `limits` are the limits the database enforces right now (from the subscription in force, otherwise the default plan — see `limits_source`); -1 means unlimited. `max_team_members` is kept as an alias of `max_members`.",
  inputSchema: { team_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    // A equipe é lida com as políticas da conta antes de qualquer função do banco.
    const team = await client.from("teams").select("id").eq("id", team_id).maybeSingle();
    if (team.error) return fromPgError(team.error);
    if (!team.data) return err("NOT_FOUND", "Team not found");
    const { data: sub, error } = await client.from("subscriptions")
      .select("plan_id, status, current_period_start, current_period_end, trial_ends_at, cancel_at_period_end, plans(id, name, slug, max_boards, max_demands_per_month, max_team_members:max_members, max_services, max_notes)")
      .eq("team_id", team_id).maybeSingle();
    if (error) return fromPgError(error);
    const state = subscriptionState(sub);
    const inForce = state === "active" || state === "trial";
    // Plano que o banco aplica agora (assinatura em vigor ou plano padrão): a mesma função usada pelos limites.
    const active = await client.rpc("get_team_active_plan", { _team_id: team_id });
    if (active.error) return fromPgError(active.error);
    const plan = active.data && active.data.id ? active.data : null;
    return ok({
      state, in_force: inForce,
      subscription: sub ? {
        plan_id: sub.plan_id, status: sub.status,
        current_period_start: sub.current_period_start, current_period_end: sub.current_period_end,
        trial_ends_at: sub.trial_ends_at, cancel_at_period_end: sub.cancel_at_period_end,
        plans: sub.plans ? toLimits(sub.plans) : null,
      } : null,
      limits: plan ? toLimits(plan) : null,
      limits_source: !plan ? "none" : inForce ? "subscription" : "default_plan",
    }, { open_url: urls.team(team_id) });
  },
});
