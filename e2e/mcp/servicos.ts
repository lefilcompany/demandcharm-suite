/**
 * MCP-24 — catálogo de serviços (projeção curta, paginação, raiz e pasta) e limite mensal do vínculo com o
 * quadro, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas e, para services e board_services, as restrições, os padrões e as
 * regras de acesso por linha copiados do SoMA+ (fixtures/servicos-apoio.sql). Os handlers das fontes rodam como
 * no servidor (trava, identidade, permissão e contrato), com a sessão de contas fictícias. Nada aqui toca o
 * banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql e2e/mcp/fixtures/servicos-apoio.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/servicos.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp24.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp24.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp24.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) console[m] = () => {};

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACC = { adminA: U(1), moderadorEquipeA: U(2), agenteA: U(3), solicitanteA: U(4), foraA: U(5), coordA: U(7), admin2A: U(8), adminB: U(10), agenteB: U(11) };
const NAME: Record<string, string> = Object.fromEntries(Object.entries(ACC).map(([k, v]) => [v, k]));
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_Y = U(202), MISSING = U(999);
const SV = (n: number) => U(10000 + n), SVB = (n: number) => U(20000 + n);
const FOLDERS = 12, PER_FOLDER = 14; // 12 pastas na raiz + 168 serviços = 180, como no caso relatado
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const jwt = (sub: string) => {
  const body = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify({ role: "authenticated", sub, exp: Math.floor(Date.now() / 1000) + 3600 }))}`;
  return `${body}.${createHmac("sha256", "segredo-local-de-teste-com-mais-de-32-caracteres").update(body).digest("base64url")}`;
};
const ctxOf = (id: string) => ({ isAuthenticated: () => true, getUserId: () => id, getToken: () => jwt(id), getClientId: () => "cliente-de-teste", getClaims: () => ({ role: "authenticated", sub: id }) });
const call = async (user: string, name: string, input: Record<string, unknown>) => {
  try { return await (tools.get(name) as any).handler(input, ctxOf(user)); }
  catch (e: any) { return { isError: true, structuredContent: { domain_code: "EXCECAO", detail: String(e?.message ?? e) } }; }
};
const sc = (r: any) => r?.structuredContent ?? {};
const code = (r: any) => (r?.isError ? sc(r).domain_code : sc(r).effect === "already_applied" ? "JA_APLICADO" : "OK");
const direct = (user: string) => createClient("http://mcp24.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
const ids = (q: string) => sql(q).split("\n").filter(Boolean);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameSet = (a: string[], b: string[]) => same([...a].sort(), [...b].sort());
const chars = (o: unknown) => JSON.stringify(o).length;
const fmt = (n: number) => n.toLocaleString("pt-BR");

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, services, board_services cascade;
insert into profiles (id, full_name) select u, 'Pessoa fictícia ' || row_number() over () from unnest(array[${Object.values(ACC).map((u) => `'${u}'`).join(",")}]::uuid[]) u;
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'CODIGO-FICTICIO-A', '${ACC.adminA}'), ('${TEAM_B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B', '${ACC.adminB}');
insert into team_members (team_id, user_id, role) values
  ('${TEAM_A}','${ACC.adminA}','executor'), ('${TEAM_A}','${ACC.moderadorEquipeA}','moderator'), ('${TEAM_A}','${ACC.agenteA}','executor'), ('${TEAM_A}','${ACC.solicitanteA}','requester'),
  ('${TEAM_A}','${ACC.foraA}','executor'), ('${TEAM_A}','${ACC.coordA}','executor'), ('${TEAM_A}','${ACC.admin2A}','executor'),
  ('${TEAM_B}','${ACC.adminB}','admin'), ('${TEAM_B}','${ACC.agenteB}','executor');
insert into boards (id, team_id, name, created_by) values ('${BOARD_X}', '${TEAM_A}', 'Quadro X', '${ACC.adminA}'), ('${BOARD_Y}', '${TEAM_B}', 'Quadro Y', '${ACC.adminB}');
insert into board_members (board_id, user_id, role) values
  ('${BOARD_X}','${ACC.adminA}','admin'), ('${BOARD_X}','${ACC.admin2A}','admin'), ('${BOARD_X}','${ACC.coordA}','moderator'), ('${BOARD_X}','${ACC.agenteA}','executor'), ('${BOARD_X}','${ACC.solicitanteA}','requester'),
  ('${BOARD_Y}','${ACC.adminB}','admin'), ('${BOARD_Y}','${ACC.agenteB}','executor');
-- Equipe A: ${FOLDERS} pastas na raiz e ${PER_FOLDER} serviços em cada uma. Nomes repetidos entre pastas (empates) e texto do tamanho médio real.
insert into services (id, team_id, name, description, parent_id, is_folder, is_catalog, catalog_key, hours_min, hours_max, hours_unit, sort_order, created_by)
  select ('00000000-0000-4000-8000-' || lpad((10000 + f)::text, 12, '0'))::uuid, '${TEAM_A}', 'Pasta fictícia ' || lpad(f::text, 2, '0'), repeat('Descrição fictícia da pasta. ', 10), null, true, true, 'pasta_' || f, null, null, null, f, '${ACC.adminA}'
  from generate_series(1, ${FOLDERS}) f;
insert into services (id, team_id, name, description, parent_id, is_folder, is_catalog, catalog_key, hours_min, hours_max, hours_unit, sort_order, created_by)
  select ('00000000-0000-4000-8000-' || lpad((10000 + ${FOLDERS} + (f - 1) * ${PER_FOLDER} + i)::text, 12, '0'))::uuid, '${TEAM_A}', 'Serviço fictício ' || lpad(i::text, 2, '0'),
    repeat('Descrição fictícia do serviço, com escopo e entregáveis. ', 6), ('00000000-0000-4000-8000-' || lpad((10000 + f)::text, 12, '0'))::uuid, false, true, 'servico_' || f || '_' || i, 1.5, 12, 'horas', i, '${ACC.adminA}'
  from generate_series(1, ${FOLDERS}) f, generate_series(1, ${PER_FOLDER}) i;
insert into services (id, team_id, name, description, parent_id, created_by)
  select ('00000000-0000-4000-8000-' || lpad((20000 + i)::text, 12, '0'))::uuid, '${TEAM_B}', 'Serviço da equipe B ' || i, 'Texto fictício.', null, '${ACC.adminB}' from generate_series(1, 20) i;
`);
const ALL_A = `select id from services where team_id='${TEAM_A}' order by name, id`;
const total = ids(ALL_A).length;
note(`equipe A: ${total} serviços (${FOLDERS} pastas na raiz + ${FOLDERS * PER_FOLDER} em pastas); equipe B: 20. Tamanho médio da linha no banco local: ${sql(`select round(avg(length(to_jsonb(s)::text))) from services s where team_id='${TEAM_A}'`)} caracteres (no SoMA+: 678).`);

// ───────────────────────────────────────────────────────────────── 1. tamanho
section("1. Tamanho do retorno com 180 serviços (caracteres do JSON da resposta)");
{
  const before = await direct(ACC.agenteA).from("services").select("*").eq("team_id", TEAM_A).order("name");
  const beforeChars = chars({ services: before.data, count: before.data?.length });
  const full = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, view: "full" }));
  const def = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A }));
  const page = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, limit: 50 }));
  const root = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, parent_id: null }));
  const folder = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, parent_id: SV(1) }));
  const pct = (n: number) => `${Math.round((1 - n / beforeChars) * 100)}% menor`;
  out.push("chamada | serviços | caracteres | em relação à referência");
  out.push(`referência (consulta antiga: todas as colunas, sem página) | ${before.data?.length} | ${fmt(beforeChars)} | —`);
  out.push(`list_services view: "full" | ${full.count} | ${fmt(chars(full))} | ${pct(chars(full))}`);
  out.push(`list_services (padrão agora) | ${def.count} | ${fmt(chars(def))} | ${pct(chars(def))}`);
  out.push(`list_services limit: 50 (uma página) | ${page.count} | ${fmt(chars(page))} | ${pct(chars(page))}`);
  out.push(`list_services parent_id: null (raiz) | ${root.count} | ${fmt(chars(root))} | ${pct(chars(root))}`);
  out.push(`list_services parent_id: <pasta> | ${folder.count} | ${fmt(chars(folder))} | ${pct(chars(folder))}`);
  check("a consulta de referência passa de 100 mil caracteres (o caso relatado)", beforeChars > 100_000, fmt(beforeChars));
  check("o retorno padrão traz os 180 serviços com menos de 30% do tamanho", def.count === total && chars(def) < beforeChars * 0.3, `${fmt(beforeChars)} → ${fmt(chars(def))}`);
  check("o padrão declara a projeção e só traz os oito campos curtos", def.view === "summary" && same(Object.keys(def.services[0]).sort(), ["estimated_hours", "id", "is_active", "is_folder", "name", "parent_id", "price_cents", "sort_order"]));
  check("view: full continua disponível, com todas as colunas", full.view === "full" && Object.keys(full.services[0]).length === 20 && sameSet(Object.keys(full.services[0]), Object.keys(before.data![0])));
  check("os IDs do padrão são os mesmos da referência, na mesma ordem de nome", same(def.services.map((s: any) => s.id), ids(ALL_A)));
}

// ───────────────────────────────────────────────────────────────── 2. escopos
section("2. Todos, raiz e pasta");
{
  const all = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A }));
  const root = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, parent_id: null }));
  const rootRef = ids(`select id from services where team_id='${TEAM_A}' and parent_id is null order by name, id`);
  check("sem parent_id: todos os serviços da equipe", all.scope === "all" && same(all.services.map((s: any) => s.id), ids(ALL_A)), `${all.count}`);
  check("parent_id: null: só a raiz (as 12 pastas), nenhum filho", root.scope === "root" && same(root.services.map((s: any) => s.id), rootRef) && root.services.every((s: any) => s.parent_id === null), `${root.count}`);
  const union: string[] = [...root.services.map((s: any) => s.id)];
  let foldersOk = true;
  for (let f = 1; f <= FOLDERS; f++) {
    const r = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, parent_id: SV(f) }));
    const ref = ids(`select id from services where team_id='${TEAM_A}' and parent_id='${SV(f)}' order by name, id`);
    if (!(r.scope === "children" && same(r.services.map((s: any) => s.id), ref) && r.services.every((s: any) => s.parent_id === SV(f)))) foldersOk = false;
    union.push(...r.services.map((s: any) => s.id));
  }
  check(`cada uma das ${FOLDERS} pastas devolve exatamente os seus ${PER_FOLDER} filhos`, foldersOk);
  check("raiz + filhos de todas as pastas = todos os serviços, cada um uma vez", union.length === total && sameSet(union, ids(ALL_A)));
  const old = await (direct(ACC.agenteA).from("services").select("id").eq("team_id", TEAM_A) as any).is("parent_id", SV(1));
  note(`comparação — o filtro da revisão de referência para pasta (IS com um ID): ${old.error ? `erro do banco (${old.error.code})` : `${old.data?.length} linhas`}. O filtro atual usa igualdade.`);
  check("comparação: o filtro antigo de pasta falhava", !!old.error);
  const leaf = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, parent_id: SV(FOLDERS + 1) }));
  const foreign = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, parent_id: SVB(1) }));
  const missing = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, parent_id: MISSING }));
  check("serviço sem filhos, pasta de outra equipe e pasta inexistente: lista vazia, respostas iguais", [leaf, foreign, missing].every((r) => r.count === 0 && r.has_more === false) && chars({ ...foreign, generated_at: 0 }) === chars({ ...missing, generated_at: 0 }));
}

// ───────────────────────────────────────────────────────────────── 3. páginas
section("3. União das páginas = mesmos IDs autorizados");
{
  const walk = async (user: string, args: Record<string, unknown>, limit: number) => {
    const got: string[] = []; let cursor: string | undefined; let pages = 0; let bytes = 0;
    for (;;) {
      const r = sc(await call(user, "list_services", { ...args, limit, ...(cursor ? { cursor } : {}) }));
      if (!Array.isArray(r.services)) return { got, pages: -1, bytes };
      got.push(...r.services.map((s: any) => s.id)); pages++; bytes = Math.max(bytes, chars(r));
      if (!r.has_more) break; cursor = r.next_cursor;
      if (pages > 500) break;
    }
    return { got, pages, bytes };
  };
  out.push("conta | escopo | tamanho da página | páginas | IDs | maior página (caracteres)");
  for (const [user, args, ref, label] of [
    [ACC.agenteA, { team_id: TEAM_A }, ALL_A, "todos"],
    [ACC.agenteA, { team_id: TEAM_A, parent_id: null }, `select id from services where team_id='${TEAM_A}' and parent_id is null order by name, id`, "raiz"],
    [ACC.agenteA, { team_id: TEAM_A, parent_id: SV(3) }, `select id from services where team_id='${TEAM_A}' and parent_id='${SV(3)}' order by name, id`, "pasta 03"],
  ] as const) {
    for (const limit of [7, 25, 50]) {
      const w = await walk(user, args, limit);
      out.push(`${NAME[user]} | ${label} | ${limit} | ${w.pages} | ${w.got.length} | ${fmt(w.bytes)}`);
      check(`${label}, páginas de ${limit}: mesmos IDs, mesma ordem, nenhum repetido`, same(w.got, ids(ref)) && new Set(w.got).size === w.got.length);
    }
  }
  out.push("conta | papel | serviços da equipe A (união das páginas de 25) | serviços da equipe B");
  for (const [user, label, a, b] of [
    [ACC.adminA, "administrador do quadro", total, 0], [ACC.solicitanteA, "solicitante", total, 0], [ACC.foraA, "da equipe, fora do quadro", total, 0],
    [ACC.moderadorEquipeA, "moderador da equipe", total, 0], [ACC.adminB, "administrador de outra equipe", 0, 20], [ACC.agenteB, "agente de outra equipe", 0, 20],
  ] as const) {
    const wa = await walk(user, { team_id: TEAM_A }, 25), wb = await walk(user, { team_id: TEAM_B }, 25);
    const appA = await direct(user).from("services").select("id").eq("team_id", TEAM_A);
    out.push(`${NAME[user]} | ${label} | ${wa.got.length} | ${wb.got.length}`);
    check(`${NAME[user]}: a união das páginas é exatamente o que as políticas da conta autorizam`, wa.got.length === a && wb.got.length === b && sameSet(wa.got, (appA.data ?? []).map((r: any) => r.id)));
  }
  const p1 = sc(await call(ACC.agenteA, "list_services", { team_id: TEAM_A, parent_id: null, limit: 5 }));
  const mixed = await call(ACC.agenteA, "list_services", { team_id: TEAM_A, limit: 5, cursor: p1.next_cursor });
  check("cursor da raiz usado na lista completa é recusado", code(mixed) === "VALIDATION");
}

// ───────────────────────────────────────────────────────────────── 4. limite mensal
section("4. attach_service_to_board: omissão, alteração e remoção explícita do limite");
{
  const S1 = SV(FOLDERS + 1), S2 = SV(FOLDERS + 2), S3 = SV(FOLDERS + 3);
  const X = { board_id: BOARD_X };
  const links = () => sql(`select service_id || '=' || monthly_limit from board_services where board_id='${BOARD_X}' order by service_id`).split("\n").filter(Boolean).map((l) => l.replace(/^.*(\d{2})=/, "S$1="));
  const limitOf = (s: string) => sql(`select monthly_limit from board_services where board_id='${BOARD_X}' and service_id='${s}'`);
  const reset = (rows: Array<[string, number]>) => sql(`delete from board_services; ${rows.map(([s, l]) => `insert into board_services (board_id, service_id, monthly_limit) values ('${BOARD_X}','${s}',${l});`).join(" ")}`);

  reset([[S1, 12]]);
  note(`estado inicial: ${links().join(", ")} (S13 com limite de 12 por mês)`);
  // O que a revisão de referência enviava ao reassociar sem o campo: incluir-ou-atualizar com limite nulo.
  const old = await direct(ACC.adminA).from("board_services").upsert({ board_id: BOARD_X, service_id: S1, monthly_limit: null } as any, { onConflict: "board_id,service_id" }).select("monthly_limit").maybeSingle();
  note(`comparação — gravação antiga ao reassociar sem monthly_limit (limite nulo): ${old.error ? `o banco recusa (${old.error.code}): a chamada falhava` : `limite passou a ${old.data?.monthly_limit}`}. Limite depois: ${limitOf(S1)}.`);
  const oldZero = await direct(ACC.adminA).from("board_services").upsert({ board_id: BOARD_X, service_id: S1, monthly_limit: 0 }, { onConflict: "board_id,service_id" }).select("monthly_limit").maybeSingle();
  note(`comparação — a mesma gravação com o valor "vazio" que o banco aceita (0): limite passou a ${oldZero.data?.monthly_limit ?? oldZero.error?.code} — é assim que um campo omitido zera o limite.`);
  check("comparação: incluir-ou-atualizar com valor vazio apaga o limite em silêncio", limitOf(S1) === "0");

  reset([[S1, 12]]);
  let before = links();
  const t1 = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S1 });
  check("teste 1 — reassociar SEM monthly_limit preserva o valor anterior", code(t1) === "JA_APLICADO" && sc(t1).limit_change === "kept" && sc(t1).previous_monthly_limit === 12 && sc(t1).attachment?.monthly_limit === 12 && limitOf(S1) === "12", `${before.join(", ")} → ${links().join(", ")}`);
  const t2 = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: 20 });
  check("teste 2 — um valor informado altera o limite", code(t2) === "OK" && sc(t2).limit_change === "changed" && sc(t2).previous_monthly_limit === 12 && limitOf(S1) === "20", `→ ${links().join(", ")}`);
  const zero = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: 0 });
  check("0 não apaga um limite existente: recusa com orientação", code(zero) === "VALIDATION" && limitOf(S1) === "20");
  const t3 = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: null });
  check("teste 3 — só a remoção explícita (null) limpa o limite", code(t3) === "OK" && sc(t3).limit_change === "removed" && sc(t3).previous_monthly_limit === 20 && sc(t3).unlimited === true && limitOf(S1) === "0", `→ ${links().join(", ")}`);
  const t3b = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: null });
  check("repetir a remoção: estado já aplicado, sem gravação", code(t3b) === "JA_APLICADO" && sc(t3b).limit_change === "kept");

  before = links();
  const n1 = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S2 });
  check("vínculo novo sem monthly_limit: criado sem limite (padrão do banco); os outros vínculos não mudam", code(n1) === "OK" && sc(n1).limit_change === "created" && sc(n1).previous_monthly_limit === null && limitOf(S2) === "0" && limitOf(S1) === "0", `${before.join(", ")} → ${links().join(", ")}`);
  const n2 = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S3, monthly_limit: 5 });
  check("vínculo novo com valor: criado com o valor; a resposta nomeia quadro e serviço", code(n2) === "OK" && limitOf(S3) === "5" && sc(n2).board?.name === "Quadro X" && sc(n2).service?.id === S3);
  reset([]);
  const firstLink = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: 3 });
  check("primeiro vínculo de um quadro avisa a restrição que passa a valer", code(firstLink) === "OK" && (sc(firstLink).warnings ?? []).some((w: string) => /primeiro serviço/.test(w)));

  out.push("conta que pede | papel no quadro X | remover o limite (null) | alterar (20) | limite depois");
  for (const [user, label, expected] of [
    [ACC.adminA, "administrador do quadro", "OK"], [ACC.coordA, "coordenador do quadro", "OK"], [ACC.agenteA, "agente", "PERMISSION_DENIED"], [ACC.solicitanteA, "solicitante", "PERMISSION_DENIED"],
    [ACC.moderadorEquipeA, "fora do quadro; moderador da equipe", "NOT_FOUND"], [ACC.foraA, "da equipe, fora do quadro", "NOT_FOUND"], [ACC.adminB, "administrador de outra equipe", "NOT_FOUND"],
  ] as const) {
    reset([[S1, 12]]); const rm = await call(user, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: null }); const afterRm = limitOf(S1);
    reset([[S1, 12]]); const ch = await call(user, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: 20 }); const afterCh = limitOf(S1);
    out.push(`${NAME[user]} | ${label} | ${code(rm)} | ${code(ch)} | ${afterRm} / ${afterCh}`);
    check(`${NAME[user]}: ${expected}`, code(rm) === expected && code(ch) === expected && afterRm === (expected === "OK" ? "0" : "12") && afterCh === (expected === "OK" ? "20" : "12"));
  }
  note("O moderador da equipe passa pela regra do MCP, mas as políticas de board_services só deixam gravar administrador ou coordenador do quadro: nenhuma linha é afetada e a resposta é a mesma de vínculo inexistente.");

  reset([[S1, 12]]); before = links();
  const foreign = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: SVB(1) });
  const missing = await call(ACC.adminA, "attach_service_to_board", { ...X, service_id: MISSING });
  check("serviço de outra equipe não é vinculado; mesma recusa de serviço inexistente", code(foreign) === "NOT_FOUND" && sc(foreign).detail === sc(missing).detail && same(before, links()));

  let okRounds = 0;
  for (let i = 0; i < 20; i++) {
    reset([]);
    const [a, b] = await Promise.all([call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: 4 }), call(ACC.admin2A, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: 9 })]);
    const rows = sql(`select monthly_limit from board_services where board_id='${BOARD_X}' and service_id='${S1}'`).split("\n").filter(Boolean);
    const created = [a, b].filter((r) => sc(r).limit_change === "created");
    if (rows.length === 1 && created.length <= 1 && [a, b].some((r) => code(r) === "OK" && String(sc(r).attachment.monthly_limit) === rows[0])) okRounds++;
  }
  check("20 vínculos simultâneos do mesmo serviço: sempre um vínculo só, com o valor da resposta que confirmou por último", okRounds === 20, `${okRounds}/20`);
  let clean = 0; const seen: Record<string, number> = {};
  for (let i = 0; i < 20; i++) {
    reset([[S1, 12]]);
    const [a, b] = await Promise.all([call(ACC.adminA, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: 20 }), call(ACC.admin2A, "attach_service_to_board", { ...X, service_id: S1, monthly_limit: null })]);
    const final = limitOf(S1); const wins = [a, b].filter((r) => code(r) === "OK");
    const key = [code(a), code(b)].sort().join("+"); seen[key] = (seen[key] ?? 0) + 1;
    if (wins.length === 1 && String(sc(wins[0]).attachment.monthly_limit) === final && sc(wins[0]).previous_monthly_limit === 12) clean++;
  }
  check("20 disputas alterar × remover a partir do mesmo valor: uma grava, a outra recebe conflito sem sobrescrever", clean === 20, JSON.stringify(seen));
}

out.unshift(`MCP-24 — serviços e limite do vínculo no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
process.stdout.write(report);
process.exit(failed ? 1 : 0);
