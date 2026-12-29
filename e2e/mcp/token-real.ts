/**
 * MCP-19 — conferência com um token OAuth real de uma conta de TESTE (nunca conta real).
 *
 * Recebe um arquivo fora do repositório com { client_id, access_token } obtido pelo fluxo de autorização
 * (registro do aplicativo, consentimento, troca do código) e, opcionalmente, o token de sessão comum da
 * mesma conta. Confere: (a) o servidor publicado; (b) o código atual montado aqui como a função publicada,
 * falando com o emissor e a API de dados reais; (c) a API de dados direta. Só leituras. Nada do token é impresso.
 *
 *   SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... bun e2e/mcp/token-real.ts /caminho/real.json [/caminho/sessao.json] [saida.txt]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { defineMcp, defineTool } from "@lovable.dev/mcp-js";
import { createSupabaseHandler } from "@lovable.dev/mcp-js/stacks/supabase";
import mcp from "../../src/lib/mcp/index";
import { ALLOWED_CLIENTS_ENV, mcpAuth, withIdentity } from "../../src/lib/mcp/_shared/auth";

const real = JSON.parse(readFileSync(process.argv[2], "utf8"));
const session: string | undefined = process.argv[3] && process.argv[3] !== "-" ? JSON.parse(readFileSync(process.argv[3], "utf8")).session?.access_token : undefined;
const URL_ = process.env.SUPABASE_URL!, KEY = process.env.SUPABASE_PUBLISHABLE_KEY!;
const REF = new URL(URL_).hostname.split(".")[0];
const RESOURCE = `${URL_}/functions/v1/mcp`;
const claims = JSON.parse(Buffer.from(real.access_token.split(".")[1], "base64url").toString());
const tampered = real.access_token.slice(0, -6) + (real.access_token.endsWith("AAAAAA") ? "BBBBBB" : "AAAAAA");

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

type Send = (req: Request) => Promise<Response>;
const published: Send = (req) => fetch(req);
const local: Send = createSupabaseHandler(mcp as any, { functionName: "mcp" });
const scoped = (scopes: string[]): Send => createSupabaseHandler(defineMcp({
  name: "soma-mcp-escopo", title: "Teste de escopo", version: "0.0.0", instructions: "Só para o teste de escopo.", auth: mcpAuth(REF, { requiredScopes: scopes }),
  tools: [withIdentity(defineTool({ name: "eco", title: "Eco", description: "Teste.", inputSchema: {}, handler: async () => ({ content: [{ type: "text", text: "ok" }], structuredContent: { ok: true } }) }))],
}) as any, { functionName: "mcp" });

async function rpc(send: Send, bearer: string | undefined, method: string, params?: unknown) {
  const res = await send(new Request(RESOURCE, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }),
  }));
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  let body: any = null;
  try { body = JSON.parse(line ? line.slice(5) : text); } catch { /* corpo não é JSON */ }
  return { status: res.status, oauth: /error="([^"]+)"/.exec(res.headers.get("WWW-Authenticate") ?? "")?.[1] ?? "-", body };
}
const sc = (r: any) => r.body?.result?.structuredContent ?? {};

section("Token real: conteúdo (valores pessoais omitidos)");
check("emissor é a autenticação do projeto", claims.iss === `${URL_}/auth/v1`);
check("destinatário é o do projeto inteiro", claims.aud === "authenticated", `aud=${claims.aud}`);
check("papel de conta comum", claims.role === "authenticated", `role=${claims.role}`);
check("cliente OAuth presente e igual ao registrado", claims.client_id === real.client_id);
check("não é conta anônima", claims.is_anonymous !== true);
out.push(`info | escopos no token | ${claims.scope ?? "(sem o campo)"}`);
out.push(`info | validade | ${claims.exp - claims.iat} s`);

for (const [name, send] of [["Servidor publicado", published], ["Código atual, montado como a função publicada (emissor e dados reais)", local]] as const) {
  section(name);
  const list = await rpc(send, real.access_token, "tools/list");
  check("token real lista as ferramentas", list.status === 200 && list.body?.result?.tools?.length === 101, `HTTP ${list.status}, ${list.body?.result?.tools?.length} ferramentas`);
  const who = await rpc(send, real.access_token, "tools/call", { name: "whoami", arguments: {} });
  check("whoami devolve a conta do token", who.status === 200 && !who.body?.result?.isError && JSON.stringify(sc(who)).includes(claims.sub), `HTTP ${who.status}${who.body?.result?.isError ? ", " + sc(who).domain_code : ""}`);
  const teams = await rpc(send, real.access_token, "tools/call", { name: "list_my_teams", arguments: {} });
  check("list_my_teams responde com as equipes da conta (nenhuma: conta de teste nova)", teams.status === 200 && !teams.body?.result?.isError && (sc(teams).teams ?? []).length === 0, `HTTP ${teams.status}, ${(sc(teams).teams ?? []).length} equipe(s)`);
  const bad = await rpc(send, tampered, "tools/list");
  check("token real adulterado recebe 401", bad.status === 401 && bad.oauth === "invalid_token", `HTTP ${bad.status} ${bad.oauth}`);
  const none = await rpc(send, undefined, "tools/list");
  check("sem credencial recebe 401", none.status === 401, `HTTP ${none.status}`);
  if (session) {
    const copied = await rpc(send, session, "tools/list");
    check("sessão comum da mesma conta (sem cliente OAuth) recebe 401", copied.status === 401 && copied.oauth === "invalid_token", `HTTP ${copied.status} ${copied.oauth}`);
  }
}

section("Código atual: escopo exigido na camada HTTP, com o token real");
const noScope = await rpc(scoped(["soma:mcp"]), real.access_token, "tools/call", { name: "eco", arguments: {} });
check("exigindo um escopo do MCP que o emissor não concede: 403", noScope.status === 403 && noScope.oauth === "insufficient_scope", `HTTP ${noScope.status} ${noScope.oauth}`);
const idScope = await rpc(scoped(["openid"]), real.access_token, "tools/call", { name: "eco", arguments: {} });
check("exigindo um escopo que o token traz (openid): 200", idScope.status === 200 && !idScope.body?.result?.isError, `HTTP ${idScope.status}`);

section("Código atual: lista de clientes permitidos, com o token real");
try {
  process.env[ALLOWED_CLIENTS_ENV] = "00000000-0000-4000-8000-000000000000";
  const blocked = await rpc(local, real.access_token, "tools/call", { name: "whoami", arguments: {} });
  check("aplicativo fora da lista é recusado", sc(blocked).domain_code === "PERMISSION_DENIED", `HTTP ${blocked.status}, ${sc(blocked).domain_code}`);
  process.env[ALLOWED_CLIENTS_ENV] = real.client_id;
  const allowed = await rpc(local, real.access_token, "tools/call", { name: "whoami", arguments: {} });
  check("aplicativo na lista é aceito", allowed.status === 200 && !allowed.body?.result?.isError);
} finally { delete process.env[ALLOWED_CLIENTS_ENV]; }

section("API de dados direta, com o mesmo token (destinatário do projeto inteiro)");
const direct = await fetch(`${URL_}/rest/v1/profiles?select=id&id=eq.${claims.sub}`, { headers: { apikey: KEY, Authorization: `Bearer ${real.access_token}` } });
const rows = direct.ok ? await direct.json() : [];
check("o token do MCP também é aceito direto pela API de dados (lê o próprio perfil)", direct.status === 200 && rows.length === 1, `HTTP ${direct.status}, ${rows.length} linha`);
const others = await fetch(`${URL_}/rest/v1/teams?select=id&limit=5`, { headers: { apikey: KEY, Authorization: `Bearer ${real.access_token}` } });
const teamRows = others.ok ? await others.json() : null;
check("as políticas por linha valem para esse token: conta sem equipe não lê equipe alguma", others.status === 200 && Array.isArray(teamRows) && teamRows.length === 0, `HTTP ${others.status}, ${teamRows?.length} equipe(s)`);

const report = [`MCP-19 — conferência com token real de conta de teste — ${new Date().toISOString().slice(0, 16)}Z`, ...out, "", `${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} conferências, ${failed} falha(s)`].join("\n").split(real.access_token).join("<token>").split(claims.sub).join("<conta>");
console.log(report);
if (process.argv[4]) writeFileSync(process.argv[4], report + "\n");
process.exit(failed ? 1 : 0);
