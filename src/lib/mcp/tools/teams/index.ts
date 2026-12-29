import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb, type Row } from "../../_shared/supabase";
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

export const listTeamMembersTool = defineTool({
  name: "list_team_members",
  title: "List team members",
  description: "List members of a team with profile and role, oldest membership first. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { team_id: zUuid, ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_team_members", table: "team_members", sort: { column: "joined_at", ascending: true },
      userId: ctx.getUserId(), filters: { team_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("team_members").select("id, user_id, role, joined_at, profiles(id, full_name, avatar_url, email, job_title)", { count: page.countMode }).eq("team_id", team_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("members", data ?? [], { total: count });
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

export const joinTeamWithCodeTool = defineTool({
  name: "join_team_with_code",
  title: "Join team with access code",
  description: "Join a team using its 20-char access code. User becomes a 'member'.",
  inputSchema: { access_code: z.string().min(6).max(40) },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ access_code }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).rpc("join_team_with_code", { p_code: access_code });
    if (error) return fromPgError(error);
    return ok({ success: true, result: data });
  },
});

export const getPlanLimitsTool = defineTool({
  name: "get_plan_limits",
  title: "Get plan limits",
  description: "Fetch the current plan limits for a team (max boards, demands, members, services, notes).",
  inputSchema: { team_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data: sub, error } = await sb(ctx).from("subscriptions")
      .select("plan_id, status, plans(id, name, max_boards, max_demands_per_month, max_team_members:max_members, max_services, max_notes)")
      .eq("team_id", team_id).maybeSingle();
    if (error) return fromPgError(error);
    return ok({ subscription: sub });
  },
});
