// Prevent the module from starting its HTTP server during tests.
Deno.env.set("SKIP_SERVE", "1");

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
// Static imports run before env.set above; import only after SKIP_SERVE is set.
const { handler } = await import("./index.ts");

const SECRET = "test-cron-secret-abc123";
const VAULT_TOKEN = "test-vault-cron-token";

function setEnv() {
  Deno.env.set("CRON_SECRET", SECRET);
  // All Supabase HTTP requests are handled by the fixture below.
  Deno.env.set("SUPABASE_URL", "http://localhost");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "stub");
}

async function withSupabase(run: (paths: string[]) => Promise<void>) {
  setEnv();
  const originalFetch = globalThis.fetch;
  const paths: string[] = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    paths.push(path);
    assertEquals(request.headers.get("authorization"), "Bearer stub");
    if (path === "/rest/v1/rpc/get_recurring_demands_cron_token") {
      return Response.json(VAULT_TOKEN);
    }
    if (path === "/rest/v1/recurring_demands") {
      return Response.json([]);
    }
    throw new Error(`Unexpected Supabase request: ${path}`);
  };
  try {
    await run(paths);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

Deno.test("handler: returns 401 when no Authorization header", async () => {
  await withSupabase(async (paths) => {
    const res = await handler(new Request("http://localhost/", { method: "POST" }));
    assertEquals(res.status, 401);
    assertEquals(await res.json(), { error: "Unauthorized" });
    assertEquals(paths, ["/rest/v1/rpc/get_recurring_demands_cron_token"]);
  });
});

Deno.test("handler: returns 401 when bearer is wrong", async () => {
  await withSupabase(async (paths) => {
    const res = await handler(
      new Request("http://localhost/", {
        method: "POST",
        headers: { Authorization: "Bearer wrong" },
      }),
    );
    assertEquals(res.status, 401);
    assertEquals(await res.json(), { error: "Unauthorized" });
    assertEquals(paths, ["/rest/v1/rpc/get_recurring_demands_cron_token"]);
  });
});

for (const [name, token] of [["CRON_SECRET", SECRET], ["Vault token", VAULT_TOKEN]]) {
  Deno.test(`handler: accepts ${name} without leaking auth timers`, async () => {
    await withSupabase(async (paths) => {
      const res = await handler(new Request("http://localhost/", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      }));
      assertEquals(res.status, 200);
      assertEquals(await res.json(), { message: "No recurring demands to process", processed: 0 });
      assertEquals(paths, ["/rest/v1/rpc/get_recurring_demands_cron_token", "/rest/v1/recurring_demands"]);
    });
  });
}

Deno.test("handler: returns 204-style 200 on OPTIONS preflight", async () => {
  setEnv();
  const res = await handler(new Request("http://localhost/", { method: "OPTIONS" }));
  await res.text();
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("Access-Control-Allow-Origin"), "*");
});
