// Manual reconciliation: re-reads open issues, then checks linked demands whose issue
// is no longer open (closed -> delivered; gone -> trash).
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { appUserReconnectRequired } from "../_shared/appUserConnector.ts";
import { getConnectionKeyForUser } from "../_shared/appUserConnections.ts";
import {
  adminClient, applyIssue, assertGithubOk, emptyCounts, errorResponse, github, GITHUB_CONNECTOR_ID, HttpError,
  importOpenIssues, json, requireBoardGithubAccess, requireUser,
} from "../_shared/github/common.ts";
import { issueToAction } from "../_shared/github/issueRules.ts";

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

    const needsReconnect = async () => {
      await admin.from("board_github_links").update({ state: "needs_reconnect" }).eq("id", link.id);
      return json({ ok: false, reconnectRequired: true });
    };

    // The link acts with the account that connected it, while that person is still on the team.
    const { data: member } = await admin
      .from("team_members").select("user_id").eq("team_id", link.team_id).eq("user_id", link.connected_by).maybeSingle();
    const key = member ? await getConnectionKeyForUser(link.connected_by, GITHUB_CONNECTOR_ID) : null;
    if (!key) return await needsReconnect();

    const probe = await github(key, `/repos/${link.repo_full_name}`);
    if (await appUserReconnectRequired(probe) || probe.status === 404 || probe.status === 403) {
      await probe.text();
      return await needsReconnect();
    }
    await assertGithubOk(probe, "ler o repositório");
    await probe.text();

    const counts = emptyCounts();
    const open = await importOpenIssues(admin, link, key, counts);

    if (!counts.truncated) {
      const { data: rows, error } = await admin
        .from("demand_github_issues")
        .select("issue_id, issue_number, pending_reason, issue_state")
        .eq("link_id", link.id)
        .is("removed_at", null)
        .or("issue_state.eq.open,pending_reason.not.is.null")
        .limit(1000);
      if (error) throw error;
      for (const row of rows ?? []) {
        if (open.has(Number(row.issue_id))) continue;
        const res = await github(key, `/repos/${link.repo_full_name}/issues/${row.issue_number}`, { redirect: "manual" });
        if (res.status === 404 || res.status === 410 || res.status === 301 || res.status === 302) {
          await res.text();
          await applyIssue(admin, link.id, {
            issueId: Number(row.issue_id), number: row.issue_number, title: "", body: null, htmlUrl: null, state: "removed",
          }, true, counts);
          continue;
        }
        await assertGithubOk(res, "ler a issue");
        const issue = await res.json();
        const action = issueToAction(issue);
        // A followed redirect answers with another issue: the original left the repository.
        if (!action || action.issueId !== Number(row.issue_id)) {
          await applyIssue(admin, link.id, {
            issueId: Number(row.issue_id), number: row.issue_number, title: "", body: null, htmlUrl: null, state: "removed",
          }, true, counts);
        } else {
          await applyIssue(admin, link.id, action, true, counts);
        }
      }
    }

    await admin.from("board_github_links")
      .update({ state: "active", last_synced_at: new Date().toISOString(), last_error: null })
      .eq("id", link.id);
    return json({ ok: true, counts });
  } catch (err) {
    return errorResponse(err);
  }
});
