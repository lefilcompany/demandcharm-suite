// Turns the link off: removes the repository webhook and the link. Demands stay on the board.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { getConnectionKeyForUser } from "../_shared/appUserConnections.ts";
import { adminClient, errorResponse, github, GITHUB_CONNECTOR_ID, HttpError, json, requireBoardGithubAccess, requireUser } from "../_shared/github/common.ts";

const Body = z.object({ board_id: z.string().uuid() });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const userId = await requireUser(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);

    const admin = adminClient();
    await requireBoardGithubAccess(admin, userId, parsed.data.board_id);
    const { data: link } = await admin.from("board_github_links").select("*").eq("board_id", parsed.data.board_id).maybeSingle();
    if (!link) throw new HttpError(404, "link_not_found");

    // Best effort: the caller's account first, then the account that connected.
    let hookRemoved = false;
    if (link.hook_id) {
      for (const uid of [userId, link.connected_by]) {
        const key = await getConnectionKeyForUser(uid, GITHUB_CONNECTOR_ID);
        if (!key) continue;
        const res = await github(key, `/repos/${link.repo_full_name}/hooks/${link.hook_id}`, { method: "DELETE" });
        await res.text();
        if (res.status === 204 || res.status === 404) { hookRemoved = true; break; }
      }
    }

    // Issues that never became a demand have nothing to keep.
    await admin.from("demand_github_issues").delete().eq("link_id", link.id).is("demand_id", null);
    const { error } = await admin.from("board_github_links").delete().eq("id", link.id);
    if (error) throw error;
    return json({ ok: true, hook_removed: hookRemoved });
  } catch (err) {
    return errorResponse(err);
  }
});
