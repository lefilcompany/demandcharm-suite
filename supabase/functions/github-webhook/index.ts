// Public endpoint GitHub calls on issue events. The caller is verified by the
// X-Hub-Signature-256 HMAC of the raw body with the link's own secret. Never returns data.
import { decryptConnectionKey } from "../_shared/connectionKeyCrypto.ts";
import { adminClient, applyIssue } from "../_shared/github/common.ts";
import { webhookToAction } from "../_shared/github/issueRules.ts";
import { verifyGithubSignature } from "../_shared/github/signature.ts";

const reply = (status: number, body: Record<string, unknown> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405);
  const signature = req.headers.get("x-hub-signature-256");
  const event = req.headers.get("x-github-event");
  const deliveryId = req.headers.get("x-github-delivery");
  if (!signature || !event || !deliveryId || deliveryId.length > 100) return reply(401);

  const raw = await req.text();
  if (raw.length > 2_000_000) return reply(413);
  let payload: Record<string, any>;
  try {
    payload = JSON.parse(raw);
  } catch {
    return reply(400);
  }
  const repoId = payload?.repository?.id;
  if (typeof repoId !== "number") return reply(400);

  const admin = adminClient();
  try {
    const { data: link } = await admin.from("board_github_links").select("id").eq("repo_id", repoId).maybeSingle();
    if (!link) return reply(401);
    const { data: secretRow } = await admin
      .from("board_github_link_secrets").select("webhook_secret_ciphertext").eq("link_id", link.id).maybeSingle();
    if (!secretRow) return reply(401);
    const secret = await decryptConnectionKey(secretRow.webhook_secret_ciphertext);
    if (!(await verifyGithubSignature(secret, raw, signature))) return reply(401);

    if (event === "ping") return reply(200, { ok: true });
    const action = webhookToAction(event, payload);
    if (!action) return reply(200, { ok: true, ignored: true });

    // A repeated delivery is acknowledged and not applied twice.
    const { error: dupError } = await admin.from("github_webhook_deliveries").insert({ delivery_id: deliveryId, link_id: link.id });
    if (dupError) {
      if (dupError.code === "23505") return reply(200, { ok: true, duplicate: true });
      throw dupError;
    }
    try {
      await applyIssue(admin, link.id, action, false);
    } catch (err) {
      // Let a redelivery try again.
      await admin.from("github_webhook_deliveries").delete().eq("delivery_id", deliveryId);
      throw err;
    }
    return reply(200, { ok: true });
  } catch (err) {
    console.error("github-webhook failed:", err instanceof Error ? err.message : err);
    return reply(500);
  }
});
