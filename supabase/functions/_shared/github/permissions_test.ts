import { deepStrictEqual as assertEquals, rejects } from "node:assert/strict";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { HttpError, requireBoardGithubAccess } from "./common.ts";

function client(role: string | null, isTeamAdmin = false, memberError: Error | null = null) {
  const queries: Array<{ table: string; filters: Record<string, string> }> = [];
  const admin = {
    rpc: () => Promise.resolve({ data: isTeamAdmin, error: null }),
    from: (table: string) => {
      const filters: Record<string, string> = {};
      queries.push({ table, filters });
      const query = {
        select: () => query,
        eq: (key: string, value: string) => { filters[key] = value; return query; },
        maybeSingle: () => Promise.resolve(table === "boards"
          ? { data: { id: "board-1", team_id: "team-1", name: "Teste" }, error: null }
          : { data: role ? { role } : null, error: memberError }),
      };
      return query;
    },
  };
  return { admin: admin as unknown as SupabaseClient, queries };
}

Deno.test("agente pode gerenciar GitHub somente pelo vínculo no quadro solicitado", async () => {
  const { admin, queries } = client("executor");
  assertEquals((await requireBoardGithubAccess(admin, "agent-1", "board-1")).id, "board-1");
  assertEquals(queries.find((q) => q.table === "board_members")?.filters,
    { board_id: "board-1", user_id: "agent-1" });
});

Deno.test("administradores mantêm acesso", async () => {
  for (const [role, teamAdmin] of [["admin", false], [null, true]] as const) {
    await requireBoardGithubAccess(client(role, teamAdmin).admin, "user-1", "board-1");
  }
});

Deno.test("solicitantes e pessoas sem vínculo são recusados", async () => {
  for (const role of ["requester", null, "moderator"]) {
    await rejects(
      () => requireBoardGithubAccess(client(role).admin, "user-1", "board-1"),
      (error: unknown) => error instanceof HttpError && error.status === 403,
    );
  }
});

Deno.test("erro de leitura de permissão não concede acesso", async () => {
  await rejects(
    () => requireBoardGithubAccess(client("executor", false, new Error("read failed")).admin, "user-1", "board-1"),
    /read failed/,
  );
});