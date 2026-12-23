// Lists the repositories the signed-in user administers on GitHub (name and id only).
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { appUserReconnectRequired } from "../_shared/appUserConnector.ts";
import { getConnectionKeyForUser } from "../_shared/appUserConnections.ts";
import { assertGithubOk, errorResponse, github, GITHUB_CONNECTOR_ID, json, requireUser } from "../_shared/github/common.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const userId = await requireUser(req);
    const key = await getConnectionKeyForUser(userId, GITHUB_CONNECTOR_ID);
    if (!key) return json({ connected: false });

    const me = await github(key, "/user");
    if (await appUserReconnectRequired(me)) return json({ connected: false, reconnectRequired: true });
    await assertGithubOk(me, "ler a conta");
    const account = (await me.json()) as { login?: string };

    const repos: { id: number; full_name: string; private: boolean; has_issues: boolean }[] = [];
    for (let page = 1; page <= 5; page++) {
      const res = await github(
        key,
        `/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member&page=${page}`,
      );
      if (await appUserReconnectRequired(res)) return json({ connected: false, reconnectRequired: true });
      await assertGithubOk(res, "listar repositórios");
      const items = (await res.json()) as Record<string, any>[];
      for (const r of items) {
        if (r?.permissions?.admin && !r.archived) {
          repos.push({ id: r.id, full_name: r.full_name, private: !!r.private, has_issues: r.has_issues !== false });
        }
      }
      if (items.length < 100) break;
    }
    return json({ connected: true, login: account.login ?? null, repos });
  } catch (err) {
    return errorResponse(err);
  }
});
