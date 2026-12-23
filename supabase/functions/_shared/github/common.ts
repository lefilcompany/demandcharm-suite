// Shared server code for the board <-> GitHub repository link. Server-only.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { appUserReconnectRequired, callAsAppUser } from "../appUserConnector.ts";
import { GITHUB_SCOPES } from "../appUserScopes.ts";
import { issueToAction, type IssueSyncAction } from "./issueRules.ts";
import { canManageBoardGithub } from "./permissions.ts";

export const GATEWAY_BASE_URL = "https://connector-gateway.lovable.dev";
export const GITHUB_CONNECTOR_ID = "github";
/** Upper bound of issues read per import, so one request never runs unbounded. */
export const MAX_IMPORT_ISSUES = 1000;

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function errorResponse(err: unknown) {
  if (err instanceof HttpError) return json({ error: err.code, message: err.message }, err.status);
  console.error("github function failed:", err instanceof Error ? err.message : err);
  return json({ error: "internal_error", message: err instanceof Error ? err.message : "Erro inesperado" }, 500);
}

export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

/** The signed-in SoMA user, from the verified JWT — never from the request body. */
export async function requireUser(req: Request): Promise<string> {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) throw new HttpError(401, "unauthorized");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;
  const client = createClient(Deno.env.get("SUPABASE_URL")!, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user) throw new HttpError(401, "unauthorized");
  return data.user.id;
}

/** Board administrators, team administrators and board agents may manage the link. */
export async function requireBoardGithubAccess(admin: SupabaseClient, userId: string, boardId: string) {
  const { data: board, error } = await admin.from("boards").select("id, team_id, name").eq("id", boardId).maybeSingle();
  if (error) throw error;
  if (!board) throw new HttpError(404, "board_not_found");
  const [teamAdminResult, memberResult] = await Promise.all([
    admin.rpc("is_team_admin", { _user_id: userId, _team_id: board.team_id }),
    admin.from("board_members").select("role").eq("board_id", boardId).eq("user_id", userId).maybeSingle(),
  ]);
  if (teamAdminResult.error) throw teamAdminResult.error;
  if (memberResult.error) throw memberResult.error;
  if (!canManageBoardGithub(memberResult.data?.role, teamAdminResult.data === true)) throw new HttpError(403, "forbidden");
  return board as { id: string; team_id: string; name: string };
}

export function github(connectionAPIKey: string, path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/vnd.github+json");
  headers.set("X-GitHub-Api-Version", "2022-11-28");
  if (init?.body) headers.set("Content-Type", "application/json");
  return callAsAppUser({
    gatewayBaseUrl: GATEWAY_BASE_URL,
    connectionAPIKey,
    connectorId: GITHUB_CONNECTOR_ID,
    path,
    init: { ...init, headers },
    requiredScopes: GITHUB_SCOPES,
  });
}

/** Throws a typed error for a failed GitHub call, keeping the provider's status and text. */
export async function assertGithubOk(res: Response, what: string) {
  if (res.ok) return;
  if (await appUserReconnectRequired(res)) throw new HttpError(409, "reconnect_required");
  const body = await res.text();
  console.error(`GitHub ${what} failed [${res.status}]: ${body.slice(0, 500)}`);
  if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") {
    throw new HttpError(429, "github_rate_limited", "O limite de consultas do GitHub foi atingido. Tente mais tarde.");
  }
  throw new HttpError(502, "github_error", `GitHub respondeu ${res.status} em ${what}.`);
}

export interface SyncCounts {
  created: number;
  delivered: number;
  reopened: number;
  removed: number;
  updated: number;
  pending: number;
  truncated: boolean;
}

export function emptyCounts(): SyncCounts {
  return { created: 0, delivered: 0, reopened: 0, removed: 0, updated: 0, pending: 0, truncated: false };
}

export async function applyIssue(
  admin: SupabaseClient,
  linkId: string,
  action: IssueSyncAction,
  quiet: boolean,
  counts?: SyncCounts,
) {
  const { data, error } = await admin.rpc("apply_github_issue", {
    _link_id: linkId,
    _issue_id: action.issueId,
    _issue_number: action.number,
    _title: action.title,
    _body: action.body,
    _state: action.state,
    _html_url: action.htmlUrl,
    _quiet: quiet,
  });
  if (error) throw error;
  const result = (data as { result?: string } | null)?.result;
  if (counts && result && result in counts) (counts as unknown as Record<string, number>)[result] += 1;
  return data;
}

/** Reads every open issue of the repository (pull requests excluded) and applies each one. */
export async function importOpenIssues(
  admin: SupabaseClient,
  link: { id: string; repo_full_name: string },
  connectionAPIKey: string,
  counts: SyncCounts,
): Promise<Set<number>> {
  const seen = new Set<number>();
  for (let page = 1; seen.size < MAX_IMPORT_ISSUES; page++) {
    const res = await github(
      connectionAPIKey,
      `/repos/${link.repo_full_name}/issues?state=open&per_page=100&sort=created&direction=asc&page=${page}`,
    );
    await assertGithubOk(res, "listar issues");
    const items = (await res.json()) as unknown[];
    if (!Array.isArray(items) || items.length === 0) break;
    const actions = items.map((i) => issueToAction(i as never)).filter((a): a is IssueSyncAction => a !== null);
    for (let i = 0; i < actions.length; i += 8) {
      await Promise.all(actions.slice(i, i + 8).map((a) => applyIssue(admin, link.id, a, true, counts)));
    }
    actions.forEach((a) => seen.add(a.issueId));
    if (items.length < 100) break;
    if (seen.size >= MAX_IMPORT_ISSUES) counts.truncated = true;
  }
  return seen;
}

export function webhookUrl() {
  return `${Deno.env.get("SUPABASE_URL")}/functions/v1/github-webhook`;
}
