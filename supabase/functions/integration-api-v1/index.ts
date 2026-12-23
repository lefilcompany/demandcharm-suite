// Read-only integration contract v1: teams and projects of every team, for system-to-system sync.
// Auth: `Authorization: Bearer sk_int_...` (platform key created by a system admin). Contract: docs/api-integracao-v1.md.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { encodeCursor, keyAllows, parseListParams, parseResource, type KeyRow } from "./params.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // The key is checked before anything else, so an unauthenticated caller learns nothing about routes or params.
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token.startsWith("sk_int_") || token.length > 200) return json({ error: "UNAUTHORIZED" }, 401);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: key, error: keyError } = await admin.from("platform_api_keys")
    .select("id, permissions, is_active, expires_at")
    .eq("key_hash", await sha256Hex(token)).maybeSingle();
  if (keyError) return json({ error: "INTERNAL" }, 500);
  const row = key as KeyRow | null;
  if (!row || !row.is_active || (row.expires_at && new Date(row.expires_at) <= new Date())) return json({ error: "UNAUTHORIZED" }, 401);

  const url = new URL(req.url);
  const resource = parseResource(url.pathname);
  const logPath = `/${resource ?? "unknown"}`;
  const log = (status: number) =>
    admin.from("platform_api_logs").insert({ api_key_id: row.id, method: req.method, path: logPath, status_code: status }).then(() => {});
  const fail = async (error: string, status: number) => { await log(status); return json({ error }, status); };

  if (!resource) return fail("NOT_FOUND", 404);
  if (req.method !== "GET") return fail("METHOD_NOT_ALLOWED", 405);
  if (!keyAllows(row, resource)) return fail("UNAUTHORIZED", 401);

  const params = parseListParams(resource, url.searchParams);
  if (!params) {
    await log(400);
    return json({ error: "INVALID_PARAMS", hint: "limit=1..200, cursor=<next_cursor>, updated_since=<ISO 8601 with offset>" + (resource === "projects" ? ", team_id=<uuid>" : "") }, 400);
  }

  const common = {
    _cursor_created_at: params.cursor?.created_at ?? null,
    _cursor_id: params.cursor?.id ?? null,
    _updated_since: params.updatedSince,
    _limit: params.limit,
  };
  const { data, error } = resource === "teams"
    ? await admin.rpc("integration_v1_teams_page", common)
    : await admin.rpc("integration_v1_projects_page", { ...common, _team_id: params.teamId });
  if (error || !data) return fail("INTERNAL", 500);

  const page = data as { data: unknown[]; next: { created_at: string; id: string } | null };
  await Promise.all([log(200), admin.from("platform_api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", row.id)]);
  return json({ data: page.data, next_cursor: page.next ? encodeCursor(page.next) : null });
});
