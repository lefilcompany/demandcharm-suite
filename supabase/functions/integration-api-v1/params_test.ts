import { deepStrictEqual as assertEquals } from "node:assert/strict";
import { decodeCursor, encodeCursor, keyAllows, parseListParams, parseResource } from "./params.ts";

const ID = "35e8b17c-3550-4e01-a2d3-96bb558a7659";
const key = (over = {}) => ({ id: "k", permissions: { "teams.read": true, "projects.read": true }, is_active: true, expires_at: null, ...over });

Deno.test("só /teams e /projects são recursos válidos", () => {
  assertEquals(parseResource("/integration-api-v1/teams"), "teams");
  assertEquals(parseResource("/functions/v1/integration-api-v1/projects"), "projects");
  assertEquals(parseResource("/integration-api-v1"), null);
  assertEquals(parseResource("/integration-api-v1/demands"), null);
  assertEquals(parseResource("/integration-api-v1/teams/extra"), null);
});

Deno.test("cursor vai e volta, e cursor adulterado é recusado", () => {
  const c = { created_at: "2026-06-16T12:34:56.123456+00:00", id: ID };
  assertEquals(decodeCursor(encodeCursor(c)), c);
  assertEquals(decodeCursor("abc"), null);
  assertEquals(decodeCursor(btoa(JSON.stringify({ c: "ontem", i: ID }))), null);
});

Deno.test("parâmetros: padrão 100, limite 1..200, datas ISO e filtros conhecidos", () => {
  assertEquals(parseListParams("teams", new URLSearchParams()), { limit: 100, cursor: null, updatedSince: null, teamId: null });
  assertEquals(parseListParams("projects", new URLSearchParams({ team_id: ID, limit: "200" }))?.teamId, ID);
  assertEquals(parseListParams("teams", new URLSearchParams({ limit: "0" })), null);
  assertEquals(parseListParams("teams", new URLSearchParams({ limit: "201" })), null);
  assertEquals(parseListParams("teams", new URLSearchParams({ updated_since: "2026-12-01" })), null);
  assertEquals(parseListParams("teams", new URLSearchParams({ updated_since: "2026-12-01T00:00:00Z" }))?.updatedSince, "2026-12-01T00:00:00Z");
  assertEquals(parseListParams("teams", new URLSearchParams({ team_id: ID })), null);
  assertEquals(parseListParams("projects", new URLSearchParams({ team_id: "x" })), null);
  assertEquals(parseListParams("projects", new URLSearchParams({ select: "*" })), null);
  assertEquals(parseListParams("teams", new URLSearchParams("limit=1&limit=2")), null);
  assertEquals(parseListParams("teams", new URLSearchParams({ cursor: "abc" })), null);
});

Deno.test("chave revogada, vencida, sem permissão ou inexistente não acessa", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  assertEquals(keyAllows(key(), "teams", now), true);
  assertEquals(keyAllows(null, "teams", now), false);
  assertEquals(keyAllows(key({ is_active: false }), "teams", now), false);
  assertEquals(keyAllows(key({ expires_at: "2026-12-23T11:59:59Z" }), "teams", now), false);
  assertEquals(keyAllows(key({ expires_at: "2026-12-24T00:00:00Z" }), "projects", now), true);
  assertEquals(keyAllows(key({ permissions: { "teams.read": true } }), "projects", now), false);
  assertEquals(keyAllows(key({ permissions: { "teams.read": "true" } }), "teams", now), false);
});
