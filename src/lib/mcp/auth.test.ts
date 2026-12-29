// @vitest-environment node
/**
 * MCP-19 — identidade e limites do token, em ambiente isolado.
 *
 * O servidor é o mesmo que a função publicada monta (createSupabaseHandler sobre a definição de
 * index.ts, com as 101 ferramentas). O emissor é fictício: um par de chaves gerado aqui, publicado
 * por um `fetch` falso nos endereços de descoberta do emissor configurado. A API de dados também é
 * falsa. Nenhuma chamada sai para a rede e nenhuma credencial real é usada.
 */
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { defineMcp, defineTool } from "@lovable.dev/mcp-js";
import { createSupabaseHandler } from "@lovable.dev/mcp-js/stacks/supabase";
import mcp from "./index";
import { ALLOWED_CLIENTS_ENV, REQUIRED_SCOPES, TOKEN_AUDIENCE, allowedClients, identityProblem, issuerOf, mcpAuth, withIdentity } from "./_shared/auth";
import { sb } from "./_shared/supabase";

const REF = import.meta.env.VITE_SUPABASE_PROJECT_ID ?? "project-ref-unset";
const ISSUER = issuerOf(REF);
const RESOURCE = `https://${REF}.supabase.co/functions/v1/mcp`;
const DATA = "https://dados.invalid";
const USER = "10000000-0000-4000-8000-000000000001";
const CLIENT = "cliente-sintetico";

type Key = Awaited<ReturnType<typeof generateKeyPair>>;
let issuerKey: Key, strangerKey: Key;
const dataCalls: Array<{ url: string; bearer: string | null }> = [];
const outside: string[] = [];
const usage: Array<{ auth: string; body: string }> = [];
const realFetch = globalThis.fetch;
const evidence: string[] = [];

const now = () => Math.floor(Date.now() / 1000);
const baseClaims = () => ({ role: "authenticated", client_id: CLIENT, email: "pessoa.ficticia@example.invalid", session_id: "sessao-sintetica" });
type TokenSpec = {
  claims?: Record<string, unknown>; drop?: string[]; iss?: string | null; aud?: string | string[] | null; sub?: string | null;
  exp?: number; nbf?: number; key?: Key; kid?: string; typ?: string;
};
async function token(spec: TokenSpec = {}) {
  const claims: Record<string, unknown> = { ...baseClaims(), ...spec.claims };
  for (const k of spec.drop ?? []) delete claims[k];
  let jwt = new SignJWT(claims).setProtectedHeader({ alg: "ES256", typ: spec.typ ?? "JWT", kid: spec.kid ?? "chave-1" }).setIssuedAt(now() - 5);
  if (spec.iss !== null) jwt = jwt.setIssuer(spec.iss ?? ISSUER);
  if (spec.aud !== null) jwt = jwt.setAudience(spec.aud ?? TOKEN_AUDIENCE);
  if (spec.sub !== null) jwt = jwt.setSubject(spec.sub ?? USER);
  jwt = jwt.setExpirationTime(spec.exp ?? now() + 600);
  if (spec.nbf) jwt = jwt.setNotBefore(spec.nbf);
  return jwt.sign((spec.key ?? issuerKey).privateKey);
}
async function sharedSecretToken() {
  return new SignJWT(baseClaims()).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer(ISSUER).setAudience(TOKEN_AUDIENCE)
    .setSubject(USER).setExpirationTime(now() + 600).sign(new TextEncoder().encode("segredo-compartilhado-sintetico-0123456789"));
}

const handler = createSupabaseHandler(mcp as any, { functionName: "mcp" });
const scopedTool = defineTool({
  name: "eco", title: "Eco", description: "Ferramenta de teste.", inputSchema: {},
  handler: async (_a, ctx) => ({ content: [{ type: "text", text: "ok" }], structuredContent: { scopes: ctx.getScopes() ?? [] } }),
});
const scopedHandler = createSupabaseHandler(
  defineMcp({ name: "soma-mcp-escopo", title: "Teste de escopo", version: "0.0.0", instructions: "Só para o teste de escopo.", auth: mcpAuth(REF, { requiredScopes: ["soma:mcp"] }), tools: [withIdentity(scopedTool)] }) as any,
  { functionName: "mcp" },
);

async function rpc(h: typeof handler, bearer: string | undefined, method: string, params?: unknown, path = "") {
  const res = await h(new Request(RESOURCE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }),
  }));
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  let body: any = null;
  try { body = JSON.parse(line ? line.slice(5) : text); } catch { body = null; }
  return { status: res.status, challenge: res.headers.get("WWW-Authenticate") ?? "", body, text };
}
const record = (layer: string, label: string, r: { status: number; challenge: string }, extra = "") => {
  const error = /error="([^"]+)"/.exec(r.challenge)?.[1] ?? "-";
  evidence.push(`${layer} | ${label} | ${r.status} | ${error}${extra ? " | " + extra : ""}`);
};

beforeAll(async () => {
  for (const level of ["error", "warn", "info", "debug", "log"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  issuerKey = await generateKeyPair("ES256", { extractable: true });
  strangerKey = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(issuerKey.publicKey)), kid: "chave-1", alg: "ES256", use: "sig" };
  process.env.SUPABASE_URL = DATA;
  process.env.SUPABASE_PUBLISHABLE_KEY = "chave-publica-sintetica";
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.startsWith(`https://${REF}.supabase.co/`) && url.includes("/.well-known/") && !url.endsWith("jwks.json")) return json({ issuer: ISSUER, jwks_uri: `${ISSUER}/.well-known/jwks.json` });
    if (url === `${ISSUER}/.well-known/jwks.json`) return json({ keys: [jwk] });
    if (url.startsWith(`${DATA}/rest/v1/`)) {
      const headers = new Headers(init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined));
      dataCalls.push({ url, bearer: headers.get("Authorization") });
      return json({ id: USER, full_name: "Pessoa fictícia", avatar_url: null, job_title: null });
    }
    if (url === "https://api.lovable.dev/v1/app-mcp-usage") {
      // Medição de uso da plataforma (feita pelo SDK): não pode levar o token nem dados da pessoa.
      const headers = new Headers(init?.headers);
      usage.push({ auth: headers.get("Authorization") ?? "", body: typeof init?.body === "string" ? init.body : "" });
      return json({});
    }
    outside.push(url.slice(0, 80));
    throw new Error("chamada fora do ambiente isolado");
  }) as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
  if (process.env.MCP19_LOG) writeFileSync(process.env.MCP19_LOG, ["camada | caso | status HTTP | erro OAuth | observação", ...evidence].join("\n") + "\n");
});

describe("MCP-19 — camada HTTP: credencial adequada", () => {
  it("token do emissor, para o destinatário aceito, válido e de cliente OAuth lista as 101 ferramentas", async () => {
    const r = await rpc(handler, await token(), "tools/list");
    record("HTTP", "credencial adequada: tools/list", r, `${r.body?.result?.tools?.length} ferramentas`);
    expect(r.status).toBe(200);
    expect(r.body.result.tools.length).toBe(101);
  });

  it("a chamada age como a pessoa do token e repassa o mesmo token só à API de dados do projeto", async () => {
    const bearer = await token();
    dataCalls.length = 0;
    const r = await rpc(handler, bearer, "tools/call", { name: "whoami", arguments: {} });
    record("HTTP", "credencial adequada: tools/call whoami", r, `${dataCalls.length} chamada(s) à API de dados, 0 fora dela`);
    expect(r.status).toBe(200);
    expect(r.body.result.isError ?? false).toBe(false);
    expect(dataCalls.length).toBeGreaterThan(0);
    expect(dataCalls.every((c) => c.url.startsWith(`${DATA}/rest/v1/`) && c.bearer === `Bearer ${bearer}`)).toBe(true);
    expect(outside).toEqual([]);
    expect(JSON.stringify(r.body)).not.toContain(bearer);
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (const u of usage) {
      expect(u.auth).not.toContain(bearer);
      expect(u.body).not.toContain(bearer);
      expect(u.body).not.toContain("pessoa.ficticia@example.invalid");
    }
    if (process.env.MCP19_USAGE && usage[0]) writeFileSync(process.env.MCP19_USAGE, usage[0].body);
  });

  it("os metadados do recurso apontam o emissor e não exigem credencial", async () => {
    const res = await handler(new Request(`${RESOURCE}/.well-known/oauth-protected-resource`));
    const meta = await res.json();
    expect(res.status).toBe(200);
    expect(meta.resource).toBe(RESOURCE);
    expect(meta.authorization_servers).toEqual([ISSUER]);
  });
});

describe("MCP-19 — camada HTTP: credencial inválida ou expirada recebe 401", () => {
  const cases: Array<[string, () => Promise<string | undefined>]> = [
    ["sem credencial", async () => undefined],
    ["texto que não é token", async () => "nao-e-um-token"],
    ["assinado por outra chave", () => token({ key: strangerKey })],
    ["chave desconhecida do emissor", () => token({ kid: "chave-inexistente" })],
    ["expirado", () => token({ exp: now() - 120 })],
    ["ainda não válido", () => token({ nbf: now() + 3600 })],
    ["de outro emissor", () => token({ iss: "https://outro-emissor.invalid/auth/v1" })],
    ["sem emissor", () => token({ iss: null })],
    ["para outro destinatário", () => token({ aud: "https://outro-recurso.invalid/mcp" })],
    ["sem destinatário, só com o campo resource", () => token({ aud: null, claims: { resource: TOKEN_AUDIENCE } })],
    ["sem identificação da conta", () => token({ sub: null })],
    ["sessão copiada do navegador (sem cliente OAuth)", () => token({ drop: ["client_id"] })],
    ["assinado com segredo compartilhado", () => sharedSecretToken()],
    ["tipo de token não aceito", () => token({ typ: "id+jwt" })],
  ];
  it.each(cases)("%s", async (label, make) => {
    const bearer = await make();
    dataCalls.length = 0;
    const r = await rpc(handler, bearer, "tools/call", { name: "whoami", arguments: {} });
    record("HTTP", label, r);
    expect(r.status).toBe(401);
    expect(r.challenge).toContain('Bearer realm="mcp"');
    expect(r.challenge).toContain("resource_metadata=");
    if (bearer) expect(r.challenge).toContain('error="invalid_token"');
    expect(r.text).toBe('{"error":"unauthorized"}');
    expect(dataCalls).toEqual([]);
  });

  it("a mesma barreira vale para a lista e a chamada pelas rotas auxiliares", async () => {
    for (const path of ["/.mcp/list-tools", "/.mcp/invoke-tool/whoami"]) {
      const r = await rpc(handler, await token({ exp: now() - 120 }), "tools/list", undefined, path);
      record("HTTP", `expirado em ${path}`, r);
      expect(r.status).toBe(401);
    }
  });
});

describe("MCP-19 — camada HTTP: escopo insuficiente recebe 403", () => {
  it("com um escopo exigido, token válido sem ele recebe 403 insufficient_scope e a ferramenta não roda", async () => {
    for (const [label, claims] of [["sem escopo", {}], ["só com escopos de identidade", { scope: "openid email profile" }]] as const) {
      const r = await rpc(scopedHandler, await token({ claims }), "tools/call", { name: "eco", arguments: {} });
      record("HTTP (escopo exigido)", label, r);
      expect(r.status).toBe(403);
      expect(r.challenge).toContain('error="insufficient_scope"');
      expect(r.challenge).toContain('scope="soma:mcp"');
      expect(r.text).toBe('{"error":"forbidden"}');
    }
  });

  it("com o escopo exigido o mesmo token passa; inválido continua 401 e não vira 403", async () => {
    const good = await rpc(scopedHandler, await token({ claims: { scope: "openid soma:mcp" } }), "tools/call", { name: "eco", arguments: {} });
    record("HTTP (escopo exigido)", "com o escopo", good);
    expect(good.status).toBe(200);
    expect(good.body.result.structuredContent.scopes).toContain("soma:mcp");
    const bad = await rpc(scopedHandler, await token({ exp: now() - 120, claims: { scope: "soma:mcp" } }), "tools/call", { name: "eco", arguments: {} });
    record("HTTP (escopo exigido)", "expirado com o escopo", bad);
    expect(bad.status).toBe(401);
  });

  it("a configuração publicada não exige escopo: o emissor do projeto ainda não concede um escopo do MCP", () => {
    expect(REQUIRED_SCOPES).toEqual([]);
    expect((mcp as any).auth.requiredScopes ?? []).toEqual([]);
    expect((mcp as any).auth.acceptedAudiences).toEqual([TOKEN_AUDIENCE]);
    expect((mcp as any).auth.acceptResourceClaim).toBe(false);
    expect((mcp as any).auth.requireOAuthClientClaim).toBe(true);
    expect((mcp as any).auth.algorithms).toEqual(["ES256", "RS256"]);
    expect((mcp as any).auth.issuer).toBe(ISSUER);
  });
});

describe("MCP-19 — camada da ferramenta: o que o token válido ainda precisa ter", () => {
  const call = async (claims: Record<string, unknown>, sub?: string) => {
    dataCalls.length = 0;
    const r = await rpc(handler, await token({ claims, sub }), "tools/call", { name: "whoami", arguments: {} });
    return { r, sc: r.body?.result?.structuredContent ?? {}, isError: r.body?.result?.isError };
  };
  it.each([
    ["papel de serviço", { role: "service_role" }, undefined],
    ["papel de visitante", { role: "anon" }, undefined],
    ["sem papel", { role: undefined }, undefined],
    ["conta anônima", { is_anonymous: true }, undefined],
    ["conta que não é um identificador do SoMA+", {}, "conta-sem-formato"],
  ])("%s é recusado sem tocar nos dados", async (label, claims, sub) => {
    const { r, sc, isError } = await call(claims as Record<string, unknown>, sub as string | undefined);
    record("Ferramenta", label, r, `${sc.domain_code}, ${dataCalls.length} chamada(s) à API de dados`);
    expect(r.status).toBe(200);
    expect(isError).toBe(true);
    expect(sc.domain_code).toBe("PERMISSION_DENIED");
    expect(sc.retryable).toBe(false);
    expect(typeof sc.request_id).toBe("string");
    expect(dataCalls).toEqual([]);
  });

  it("lista de clientes permitidos: sem lista vale qualquer cliente; com lista, só os listados", async () => {
    expect(allowedClients(undefined)).toBeNull();
    expect(allowedClients(" , ")).toBeNull();
    try {
      process.env[ALLOWED_CLIENTS_ENV] = "outro-cliente, mais-um";
      const blocked = await call({});
      record("Ferramenta", "cliente fora da lista de permitidos", blocked.r, `${blocked.sc.domain_code}, ${dataCalls.length} chamada(s) à API de dados`);
      expect(blocked.sc.domain_code).toBe("PERMISSION_DENIED");
      expect(JSON.stringify(blocked.sc)).not.toContain(CLIENT);
      expect(dataCalls).toEqual([]);
      process.env[ALLOWED_CLIENTS_ENV] = `outro-cliente, ${CLIENT}`;
      const allowed = await call({});
      record("Ferramenta", "cliente na lista de permitidos", allowed.r, "aceito");
      expect(allowed.isError ?? false).toBe(false);
    } finally {
      delete process.env[ALLOWED_CLIENTS_ENV];
    }
  });

  it("todas as ferramentas registradas passam pela conferência de identidade", async () => {
    const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico", getClientId: () => CLIENT, getClaims: () => ({ role: "service_role" }) } as any;
    const refused: string[] = [];
    for (const tool of (mcp as any).tools as Array<any>) {
      const out = await tool.handler({}, ctx);
      if (out?.isError && out.structuredContent?.domain_code === "PERMISSION_DENIED") refused.push(tool.name);
    }
    expect(refused.length).toBe(101);
    expect(dataCalls.filter((c) => c.bearer === "Bearer token-sintetico")).toEqual([]);
  });

  it("sem token verificado não existe cliente de dados (nunca há consulta anônima no lugar)", () => {
    expect(() => sb({ getToken: () => undefined } as any)).toThrow();
    expect(identityProblem({ isAuthenticated: () => false } as any)?.structuredContent.domain_code).toBe("PERMISSION_DENIED");
  });
});
