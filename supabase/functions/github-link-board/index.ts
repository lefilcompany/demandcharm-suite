// Links a board to a GitHub repository: creates the repository webhook, stores the link
// and imports the open issues. Also used to reconnect an existing link with another account.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { getConnectionKeyForUser } from "../_shared/appUserConnections.ts";
import { encryptConnectionKey } from "../_shared/connectionKeyCrypto.ts";
import {
  adminClient, assertGithubOk, emptyCounts, errorResponse, github, GITHUB_CONNECTOR_ID, HttpError,
  importOpenIssues, json, requireBoardGithubAccess, requireUser, webhookUrl,
} from "../_shared/github/common.ts";

const Body = z.object({
  board_id: z.string().uuid(),
  repo_full_name: z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/),
  open_status_id: z.string().uuid().nullable().optional(),
});

function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function createHook(key: string, repo: string, secret: string): Promise<number> {
  const body = JSON.stringify({
    name: "web",
    active: true,
    events: ["issues"],
    config: { url: webhookUrl(), content_type: "json", secret, insecure_ssl: "0" },
  });
  let res = await github(key, `/repos/${repo}/hooks`, { method: "POST", body });
  if (res.status === 422) {
    // A hook pointing at SoMA already exists (older link): replace it, since its secret is unknown.
    await res.text();
    const list = await github(key, `/repos/${repo}/hooks?per_page=100`);
    await assertGithubOk(list, "listar avisos do repositório");
    for (const h of (await list.json()) as Record<string, any>[]) {
      if (h?.config?.url === webhookUrl()) {
        await (await github(key, `/repos/${repo}/hooks/${h.id}`, { method: "DELETE" })).text();
      }
    }
    res = await github(key, `/repos/${repo}/hooks`, { method: "POST", body });
  }
  await assertGithubOk(res, "criar o aviso no repositório");
  return ((await res.json()) as { id: number }).id;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const userId = await requireUser(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const { board_id, repo_full_name } = parsed.data;

    const admin = adminClient();
    const board = await requireBoardGithubAccess(admin, userId, board_id);

    const key = await getConnectionKeyForUser(userId, GITHUB_CONNECTOR_ID);
    if (!key) throw new HttpError(409, "not_connected");

    const repoRes = await github(key, `/repos/${repo_full_name}`);
    if (repoRes.status === 404) throw new HttpError(404, "repo_not_found");
    await assertGithubOk(repoRes, "ler o repositório");
    const repo = (await repoRes.json()) as Record<string, any>;
    if (!repo?.permissions?.admin) throw new HttpError(403, "repo_admin_required");
    if (repo.has_issues === false) throw new HttpError(409, "repo_issues_disabled");

    // Entry stage must belong to this board, be active and not be the delivery stage.
    let openStatusId: string | null = parsed.data.open_status_id ?? null;
    if (openStatusId) {
      const { data: stage } = await admin
        .from("board_statuses")
        .select("status_id, is_active, demand_statuses(name)")
        .eq("board_id", board_id)
        .eq("status_id", openStatusId)
        .maybeSingle();
      const name = String((stage as any)?.demand_statuses?.name ?? "").trim().toLowerCase();
      if (!stage || !stage.is_active || name === "entregue") throw new HttpError(400, "invalid_stage");
    }

    const { data: existing } = await admin.from("board_github_links").select("*").eq("board_id", board_id).maybeSingle();
    if (existing && Number(existing.repo_id) !== repo.id) throw new HttpError(409, "board_already_linked");
    const { data: other } = await admin.from("board_github_links").select("board_id").eq("repo_id", repo.id).maybeSingle();
    if (other && other.board_id !== board_id) throw new HttpError(409, "repo_already_linked");

    const secret = randomSecret();
    const hookId = await createHook(key, repo.full_name, secret);

    const row = {
      board_id,
      team_id: board.team_id,
      repo_id: repo.id,
      repo_full_name: repo.full_name,
      repo_html_url: repo.html_url ?? null,
      connected_by: userId,
      open_status_id: openStatusId,
      hook_id: hookId,
      state: "active",
      last_error: null,
      updated_at: new Date().toISOString(),
    };
    const { data: link, error: linkError } = await admin
      .from("board_github_links")
      .upsert(row, { onConflict: "board_id" })
      .select("id, repo_full_name")
      .single();
    if (linkError) throw linkError;

    const { error: secretError } = await admin
      .from("board_github_link_secrets")
      .upsert({ link_id: link.id, webhook_secret_ciphertext: await encryptConnectionKey(secret) }, { onConflict: "link_id" });
    if (secretError) throw secretError;

    // Demands kept from an earlier link to this same repository follow GitHub again.
    await admin
      .from("demand_github_issues")
      .update({ link_id: link.id })
      .is("link_id", null)
      .eq("board_id", board_id)
      .eq("repo_id", repo.id)
      .is("removed_at", null);

    const counts = emptyCounts();
    await importOpenIssues(admin, link, key, counts);
    return json({ ok: true, link_id: link.id, counts });
  } catch (err) {
    return errorResponse(err);
  }
});
