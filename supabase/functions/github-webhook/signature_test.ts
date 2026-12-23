import { assertEquals } from "jsr:@std/assert@1";
import { signGithubBody, verifyGithubSignature } from "../_shared/github/signature.ts";

const secret = "s3cret-for-tests";
const body = JSON.stringify({ action: "opened", issue: { id: 1, number: 1 } });

Deno.test("accepts the signature GitHub would send", async () => {
  const header = await signGithubBody(secret, body);
  assertEquals(await verifyGithubSignature(secret, body, header), true);
});

Deno.test("matches GitHub's documented example", async () => {
  // https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
  const header = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";
  assertEquals(await verifyGithubSignature("It's a Secret to Everybody", "Hello, World!", header), true);
});

Deno.test("rejects a signature made with another secret", async () => {
  const header = await signGithubBody("other-secret", body);
  assertEquals(await verifyGithubSignature(secret, body, header), false);
});

Deno.test("rejects a changed body", async () => {
  const header = await signGithubBody(secret, body);
  assertEquals(await verifyGithubSignature(secret, body + " ", header), false);
});

Deno.test("rejects a missing or malformed signature", async () => {
  assertEquals(await verifyGithubSignature(secret, body, null), false);
  assertEquals(await verifyGithubSignature(secret, body, ""), false);
  assertEquals(await verifyGithubSignature(secret, body, "sha1=abc"), false);
});
