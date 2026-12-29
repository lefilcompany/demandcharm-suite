/**
 * MCP-25 — lista e busca de demandas: filtros combinados aplicados no banco (etapa, prioridade, quadro e
 * responsável), busca literal (acentos, pontuação, títulos iguais), paginação estável, atraso pela regra do
 * resumo e tamanho das respostas, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas, as regras de acesso de demands e demand_assignees copiadas do
 * SoMA+ e as funções de resumo reais (fixtures/demandas-apoio.sql). Os handlers das fontes rodam como no
 * servidor (trava, identidade, permissão e contrato), com a sessão de contas fictícias. Nada aqui toca o
 * banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql e2e/mcp/fixtures/demandas-apoio.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/demandas.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp25.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
const realFetch = globalThis.fetch;
let requests: string[] = [];
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp25.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  requests.push(decodeURIComponent(url.slice("http://mcp25.local/rest/v1".length)));
  return realFetch(url.replace("http://mcp25.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) console[m] = () => {};

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACC = { adminA: U(1), agenteA: U(3), solicitanteA: U(4), foraA: U(5), projetoA: U(6), coordA: U(7), adminB: U(10), agenteB: U(11) };
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_Y = U(202), BOARD_Z = U(203), PROJECT = U(401);
const ST = { iniciar: U(301), fazendo: U(302), entregue: U(303) };
const D = (n: number) => U(100000 + n);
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
const code = (r: any) => (r?.isError ? sc(r).domain_code : "OK");
const direct = (user: string) => createClient("http://mcp25.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
const ids = (q: string) => sql(q).split("\n").filter(Boolean);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const chars = (o: unknown) => JSON.stringify(o).length;
const fmt = (n: number) => n.toLocaleString("pt-BR");
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

/** Percorre todas as páginas e devolve as linhas, na ordem recebida. */
async function walk(user: string, tool: string, args: Record<string, unknown>, limit?: number) {
  const rows: any[] = []; const sizes: number[] = []; let cursor: string | undefined; let last: any = null;
  for (let i = 0; i < 400; i++) {
    const r = await call(user, tool, { ...args, ...(limit ? { limit } : {}), ...(cursor ? { cursor } : {}) });
    if (r?.isError) return { rows, sizes, error: code(r), last: sc(r) };
    last = sc(r); rows.push(...last.demands); sizes.push(last.demands.length);
    if (!last.has_more) break;
    cursor = last.next_cursor;
  }
  return { rows, sizes, last };
}
const idsOf = (rows: any[]) => rows.map((r) => r.id);
const unique = (list: string[]) => new Set(list).size === list.length;

// ───────────────────────────────────────────────────────────────── massa
// Quadro X: 1.210 demandas ativas + 40 na lixeira, com 40 horários de criação (empates), 3 etapas, 4 prioridades,
// 5 situações de pessoas e prazos vencidos, de hoje, futuros e ausentes. A marca gravada is_overdue fica falsa em
// todas (desatualizada de propósito). Quadro Z: 181 demandas (o caso relatado). Quadro Y: outra equipe.
const TEXT = "Texto fictício do briefing, com contexto, entregáveis e notas do pedido. ";
sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, board_statuses, demand_statuses, demands, demand_assignees, projects, project_boards, project_demands, project_members cascade;
insert into profiles (id, full_name) select u, 'Pessoa fictícia ' || row_number() over () from unnest(array[${Object.values(ACC).map((u) => `'${u}'`).join(",")}]::uuid[]) u;
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'CODIGO-FICTICIO-A', '${ACC.adminA}'), ('${TEAM_B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B', '${ACC.adminB}');
insert into team_members (team_id, user_id, role) values
  ('${TEAM_A}','${ACC.adminA}','executor'), ('${TEAM_A}','${ACC.agenteA}','executor'), ('${TEAM_A}','${ACC.solicitanteA}','requester'), ('${TEAM_A}','${ACC.foraA}','executor'),
  ('${TEAM_A}','${ACC.projetoA}','executor'), ('${TEAM_A}','${ACC.coordA}','executor'), ('${TEAM_B}','${ACC.adminB}','admin'), ('${TEAM_B}','${ACC.agenteB}','executor');
insert into boards (id, team_id, name, created_by) values ('${BOARD_X}', '${TEAM_A}', 'Quadro X', '${ACC.adminA}'), ('${BOARD_Z}', '${TEAM_A}', 'Quadro Z', '${ACC.adminA}'), ('${BOARD_Y}', '${TEAM_B}', 'Quadro Y', '${ACC.adminB}');
insert into board_members (board_id, user_id, role) values
  ('${BOARD_X}','${ACC.adminA}','admin'), ('${BOARD_X}','${ACC.coordA}','moderator'), ('${BOARD_X}','${ACC.agenteA}','executor'), ('${BOARD_X}','${ACC.solicitanteA}','requester'),
  ('${BOARD_Z}','${ACC.adminA}','admin'), ('${BOARD_Z}','${ACC.agenteA}','executor'),
  ('${BOARD_Y}','${ACC.adminB}','admin'), ('${BOARD_Y}','${ACC.agenteB}','executor');
insert into demand_statuses (id, name, color) values ('${ST.iniciar}', 'A Iniciar', '#111111'), ('${ST.fazendo}', 'Fazendo', '#222222'), ('${ST.entregue}', 'Entregue', '#333333');
insert into board_statuses (board_id, status_id, position) select b, s, p from unnest(array['${BOARD_X}','${BOARD_Z}','${BOARD_Y}']::uuid[]) b,
  unnest(array['${ST.iniciar}','${ST.fazendo}','${ST.entregue}']::uuid[], array[1,2,3]) as t(s, p);
insert into demands (id, title, description, team_id, board_id, status_id, priority, due_date, delivered_at, created_by, created_at, archived, is_overdue, board_sequence_number)
  select ('00000000-0000-4000-8000-' || lpad((100000 + i)::text, 12, '0'))::uuid,
    case when i % 9 = 0 then 'Relatório mensal' else 'Demanda fictícia ' || lpad(i::text, 4, '0') end,
    repeat('${TEXT}', 6), '${TEAM_A}', '${BOARD_X}',
    (array['${ST.iniciar}','${ST.fazendo}','${ST.entregue}']::uuid[])[1 + i % 3],
    (array['baixa','média','alta','urgente'])[1 + i % 4],
    case i % 7 when 0 then null when 1 then now() - interval '9 days' when 2 then now() - interval '1 day' when 3 then now() when 4 then now() + interval '3 days' when 5 then now() - interval '30 days' else now() + interval '20 days' end,
    case when i % 3 = 2 and i % 2 = 0 then now() - interval '2 days' end,
    case when i % 50 = 0 then '${ACC.solicitanteA}'::uuid else '${ACC.adminA}'::uuid end,
    timestamptz '2026-11-01 12:00:00+00' + (i % 40) * interval '1 hour', i > 1210, false, i
  from generate_series(1, 1250) i;
insert into demand_assignees (demand_id, user_id, is_primary)
  select ('00000000-0000-4000-8000-' || lpad((100000 + i)::text, 12, '0'))::uuid, u, p from generate_series(1, 1250) i,
  lateral (values (0, '${ACC.agenteA}'::uuid, true), (1, '${ACC.coordA}'::uuid, true), (1, '${ACC.agenteA}'::uuid, false), (2, '${ACC.agenteA}'::uuid, false), (4, '${ACC.adminA}'::uuid, true)) as v(k, u, p) where i % 5 = v.k;
insert into demands (id, title, description, team_id, board_id, status_id, priority, due_date, created_by, created_at, board_sequence_number)
  select ('00000000-0000-4000-8000-' || lpad((300000 + i)::text, 12, '0'))::uuid, 'Demanda do quadro Z ' || i, repeat('${TEXT}', 6), '${TEAM_A}', '${BOARD_Z}', '${ST.iniciar}', 'média',
    now() + interval '5 days', '${ACC.adminA}', timestamptz '2026-10-01 12:00:00+00' + i * interval '1 minute', i from generate_series(1, 180) i;
insert into demands (id, title, description, team_id, board_id, status_id, priority, due_date, created_by, created_at, board_sequence_number) values
  ('${D(9001)}', 'Ação de e-mail (v2), "final"', 'Peça com vírgula, aspas e parênteses.', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'alta', now() - interval '3 days', '${ACC.adminA}', '2026-12-01 10:00:00+00', 9001),
  ('${D(9002)}', 'AÇÃO 100% garantida', 'Texto com percentual.', '${TEAM_A}', '${BOARD_X}', '${ST.fazendo}', 'alta', now() + interval '2 days', '${ACC.adminA}', '2026-12-01 10:00:00+00', 9002),
  ('${D(9003)}', 'Acao sem acento 1000', 'Mesma palavra sem acento.', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'média', null, '${ACC.adminA}', '2026-12-01 10:00:00+00', 9003),
  ('${D(9004)}', 'Arquivo relatorio_2026 a*b', 'Sublinhado e asterisco.', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'baixa', null, '${ACC.adminA}', '2026-12-01 11:00:00+00', 9004),
  ('${D(9005)}', 'Arquivo relatorioX2026 axb', 'Parecido, sem sublinhado nem asterisco.', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'baixa', null, '${ACC.adminA}', '2026-12-01 11:00:00+00', 9005),
  ('${D(9006)}', 'Campanha: C++ [urgente]? R$ 1.500,00', 'Pontuação variada; ponto e vírgula.', '${TEAM_A}', '${BOARD_X}', '${ST.fazendo}', 'urgente', now() - interval '1 day', '${ACC.adminA}', '2026-12-01 12:00:00+00', 9006),
  ('${D(9007)}', 'Caixa d''água & cia.', 'Apóstrofo, "e" comercial e barra invertida C:\\pasta\\arquivo.', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'média', null, '${ACC.adminA}', '2026-12-01 12:00:00+00', 9007),
  ('${D(9008)}', 'Título repetido', 'Primeira.', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'alta', null, '${ACC.adminA}', '2026-12-02 09:00:00+00', 9008),
  ('${D(9009)}', 'Título repetido', 'Segunda.', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'alta', null, '${ACC.adminA}', '2026-12-02 09:00:00+00', 9009),
  ('${D(9010)}', 'Título repetido', 'Terceira, em outro quadro.', '${TEAM_A}', '${BOARD_Z}', '${ST.iniciar}', 'alta', null, '${ACC.adminA}', '2026-12-02 09:00:00+00', 9010),
  ('${D(9011)}', 'Título repetido', 'Da outra equipe: Ação de e-mail.', '${TEAM_B}', '${BOARD_Y}', '${ST.iniciar}', 'alta', null, '${ACC.adminB}', '2026-12-02 09:00:00+00', 9011),
  ('${D(9012)}', 'Pedido do solicitante: ação urgente', 'Criada pelo solicitante.', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'urgente', now() - interval '2 days', '${ACC.solicitanteA}', '2026-12-02 10:00:00+00', 9012);
insert into demand_assignees (demand_id, user_id, is_primary) values
  ('${D(9001)}','${ACC.agenteA}',true), ('${D(9002)}','${ACC.coordA}',true), ('${D(9002)}','${ACC.agenteA}',false), ('${D(9006)}','${ACC.agenteA}',true),
  ('${D(9008)}','${ACC.agenteA}',true), ('${D(9009)}','${ACC.coordA}',true), ('${D(9010)}','${ACC.agenteA}',true), ('${D(9011)}','${ACC.agenteB}',true), ('${D(9012)}','${ACC.agenteA}',true);
insert into projects (id, name, team_id, created_by, status) values ('${PROJECT}', 'Projeto fictício', '${TEAM_A}', '${ACC.adminA}', 'active');
insert into project_boards (project_id, board_id) values ('${PROJECT}', '${BOARD_X}');
insert into project_members (project_id, user_id) values ('${PROJECT}', '${ACC.projetoA}');
`);
const ORDER = "order by d.created_at desc, d.id desc";
const refIds = (where: string) => ids(`select d.id from demands d where ${where} ${ORDER}`);
const RESP = (u: string) => `exists (select 1 from demand_assignees a where a.demand_id = d.id and a.user_id = '${u}' and a.is_primary)`;
const ANY = (u: string) => `exists (select 1 from demand_assignees a where a.demand_id = d.id and a.user_id = '${u}')`;
const HAS = (q: string) => `(position(lower(${lit(q)}) in lower(d.title)) > 0 or position(lower(${lit(q)}) in lower(coalesce(d.description, ''))) > 0)`;
const ACTIVE_X = `d.board_id = '${BOARD_X}' and not d.archived`;
note(`quadro X: ${sql(`select count(*) from demands d where ${ACTIVE_X}`)} ativas e ${sql(`select count(*) from demands d where d.board_id='${BOARD_X}' and d.archived`)} na lixeira, em ${sql(`select count(distinct created_at) from demands d where ${ACTIVE_X}`)} horários de criação; quadro Z: ${sql(`select count(*) from demands d where d.board_id='${BOARD_Z}'`)}; quadro Y (outra equipe): 1.`);
note(`pessoas no quadro X: ${sql(`select count(*) from demands d where ${ACTIVE_X} and exists (select 1 from demand_assignees a where a.demand_id=d.id and a.is_primary)`)} com responsável marcado, ${sql(`select count(*) from demands d where ${ACTIVE_X} and exists (select 1 from demand_assignees a where a.demand_id=d.id) and not exists (select 1 from demand_assignees a where a.demand_id=d.id and a.is_primary)`)} só com participante (sem responsável marcado), ${sql(`select count(*) from demands d where ${ACTIVE_X} and not exists (select 1 from demand_assignees a where a.demand_id=d.id)`)} sem ninguém.`);

// ───────────────────────────────────────────────────────────────── 1. filtros combinados
section("1. Filtros combinados em list_demands (união das páginas × consulta de referência no banco)");
{
  out.push("filtros | páginas (limite 37) | linhas | referência | mesmos IDs na mesma ordem | sem repetição");
  const cases: Array<{ label: string; args: Record<string, unknown>; where: string }> = [
    { label: "responsável = agente", args: { assignee_id: ACC.agenteA }, where: RESP(ACC.agenteA) },
    { label: "qualquer vínculo = agente", args: { assignee_id: ACC.agenteA, assignee_role: "any" }, where: ANY(ACC.agenteA) },
    { label: "responsável = coordenação", args: { assignee_id: ACC.coordA }, where: RESP(ACC.coordA) },
    { label: "etapa Fazendo + prioridade alta", args: { status_id: ST.fazendo, priority: "high" }, where: `d.status_id='${ST.fazendo}' and d.priority='alta'` },
    { label: "etapa A Iniciar + responsável = agente", args: { status_id: ST.iniciar, assignee_id: ACC.agenteA }, where: `d.status_id='${ST.iniciar}' and ${RESP(ACC.agenteA)}` },
    { label: "prioridade urgente + responsável = administração", args: { priority: "urgent", assignee_id: ACC.adminA }, where: `d.priority='urgente' and ${RESP(ACC.adminA)}` },
    { label: "etapa Entregue + prioridade baixa + qualquer vínculo = agente", args: { status_id: ST.entregue, priority: "low", assignee_id: ACC.agenteA, assignee_role: "any" }, where: `d.status_id='${ST.entregue}' and d.priority='baixa' and ${ANY(ACC.agenteA)}` },
    { label: "etapa Fazendo + prioridade média + responsável = coordenação", args: { status_id: ST.fazendo, priority: "medium", assignee_id: ACC.coordA }, where: `d.status_id='${ST.fazendo}' and d.priority='média' and ${RESP(ACC.coordA)}` },
    { label: "responsável = pessoa sem demandas (fora do quadro)", args: { assignee_id: ACC.foraA }, where: RESP(ACC.foraA) },
  ];
  let allOk = true;
  for (const c of cases) {
    const w = await walk(ACC.adminA, "list_demands", { board_id: BOARD_X, ...c.args }, 37);
    const ref = refIds(`${ACTIVE_X} and ${c.where}`);
    const okIds = same(idsOf(w.rows), ref), okUnique = unique(idsOf(w.rows));
    if (!okIds || !okUnique || w.error) allOk = false;
    out.push(`${c.label} | ${w.sizes.length} | ${w.rows.length} | ${ref.length} | ${okIds ? "sim" : "NÃO"} | ${okUnique ? "sim" : "NÃO"}`);
  }
  check("os nove filtros combinados devolvem exatamente os IDs da referência, na mesma ordem, sem repetição", allOk);

  // o filtro é aplicado no banco: está na consulta enviada, não na resposta
  requests = [];
  const one = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_X, status_id: ST.fazendo, priority: "high", assignee_id: ACC.agenteA, limit: 5 }));
  const sent = requests.find((r) => r.startsWith("/demands?")) ?? "";
  check("etapa, prioridade, quadro e responsável vão na consulta enviada ao banco", ["board_id=eq.", "status_id=eq.", "priority=eq.alta", "responsible.user_id=eq.", "responsible.is_primary=eq.true", "responsible=not.is.null", "limit=6"].every((p) => sent.includes(p)));
  check("cada linha traz responsible_id igual ao vínculo principal", one.demands.length > 0 && one.demands.every((d: any) => d.responsible_id === ACC.agenteA));
  check("os vínculos lidos para o filtro não saem na resposta", one.demands.every((d: any) => !("responsible" in d) && !("participant" in d)));

  const full = await walk(ACC.adminA, "list_demands", { board_id: BOARD_X }, 200);
  const primary = new Map(sql(`select demand_id || ' ' || user_id from demand_assignees where is_primary`).split("\n").map((l) => l.split(" ") as [string, string]));
  check("sem filtro de pessoa: responsible_id de todas as linhas confere com o banco (nulo quando não há responsável marcado)", full.rows.length === refIds(ACTIVE_X).length && full.rows.every((d: any) => d.responsible_id === (primary.get(d.id) ?? null)));
  const total = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_X, assignee_id: ACC.agenteA, include_total: true, limit: 10 }));
  check("total_count com filtro de pessoa é o número da referência", total.total_count === refIds(`${ACTIVE_X} and ${RESP(ACC.agenteA)}`).length, `${total.total_count}`);
  const arch = await walk(ACC.adminA, "list_demands", { board_id: BOARD_X, include_archived: true, assignee_id: ACC.adminA }, 100);
  check("include_archived combina com o responsável", same(idsOf(arch.rows), refIds(`d.board_id='${BOARD_X}' and ${RESP(ACC.adminA)}`)), `${arch.rows.length}`);

  const first = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_X, assignee_id: ACC.agenteA, limit: 10 }));
  const swapped = await call(ACC.adminA, "list_demands", { board_id: BOARD_X, assignee_id: ACC.coordA, limit: 10, cursor: first.next_cursor });
  const swappedRole = await call(ACC.adminA, "list_demands", { board_id: BOARD_X, assignee_id: ACC.agenteA, assignee_role: "any", limit: 10, cursor: first.next_cursor });
  check("trocar o responsável ou o tipo de vínculo entre páginas invalida o cursor", code(swapped) === "VALIDATION" && code(swappedRole) === "VALIDATION");
  check("assignee_role sem assignee_id é recusado sem ler", code(await call(ACC.adminA, "list_demands", { board_id: BOARD_X, assignee_role: "any" })) === "VALIDATION");
  check("fuso inexistente é recusado", code(await call(ACC.adminA, "list_demands", { board_id: BOARD_X, timezone: "Marte/Olimpo" })) === "VALIDATION");
}

// ───────────────────────────────────────────────────────────────── 2. busca
section("2. Busca: acentos, pontuação e títulos iguais (search_demands × referência no banco)");
{
  const SCOPE_A = `d.team_id = '${TEAM_A}' and not d.archived`;
  out.push("texto buscado | linhas | referência (contém, sem diferenciar maiúsculas) | mesmos IDs e ordem");
  const texts = ["ação", "AÇÃO", "Acao", "e-mail (v2), \"final\"", "100%", "%", "_", "relatorio_2026", "a*b", "*", "C++", "[urgente]?", "R$ 1.500,00", "d'água & cia.", "C:\\pasta\\arquivo", "ponto e vírgula.", "Título repetido", "Relatório mensal", "(", ".", "texto que não existe em nenhuma demanda"];
  let allOk = true;
  for (const t of texts) {
    const w = await walk(ACC.adminA, "search_demands", { query: t, team_id: TEAM_A }, 100);
    const ref = refIds(`${SCOPE_A} and ${HAS(t)}`);
    const okIds = same(idsOf(w.rows), ref) && unique(idsOf(w.rows)) && !w.error;
    if (!okIds) allOk = false;
    out.push(`${JSON.stringify(t)} | ${w.rows.length} | ${ref.length} | ${okIds ? "sim" : "NÃO"}${w.error ? " (" + w.error + ")" : ""}`);
  }
  check(`as ${texts.length} buscas devolvem exatamente a referência, na mesma ordem`, allOk);
  const titles = async (q: string) => (await walk(ACC.adminA, "search_demands", { query: q, team_id: TEAM_A }, 100)).rows.map((d: any) => d.title);
  const found = await titles("ação");
  check("acento é respeitado: \"ação\" acha \"Ação\" e \"AÇÃO\", não acha \"Acao\"", ["Ação de e-mail (v2), \"final\"", "AÇÃO 100% garantida"].every((t) => found.includes(t)) && !found.includes("Acao sem acento 1000") && same(await titles("Acao"), ["Acao sem acento 1000"]));
  check("% digitado é texto, não curinga: só a demanda com \"100%\"", same(await titles("100%"), ["AÇÃO 100% garantida"]));
  check("_ digitado é texto: \"relatorio_2026\" não acha \"relatorioX2026\"", same(await titles("relatorio_2026"), ["Arquivo relatorio_2026 a*b"]));
  check("* digitado é texto: \"a*b\" não acha \"axb\"", same(await titles("a*b"), ["Arquivo relatorio_2026 a*b"]));
  const before = await direct(ACC.adminA).from("demands").select("id", { count: "exact", head: true }).eq("team_id", TEAM_A).eq("archived", false).or(`title.ilike."%a*b%",description.ilike."%a*b%"`);
  const beforeAxb = await direct(ACC.adminA).from("demands").select("title").eq("id", D(9005)).or(`title.ilike."%a*b%",description.ilike."%a*b%"`);
  note(`consulta anterior (ilike) para "a*b": ${before.count} linhas, incluindo "${beforeAxb.data?.[0]?.title}" — o asterisco virava curinga; agora: 1.`);
  const beforePct = await direct(ACC.adminA).from("demands").select("id", { count: "exact", head: true }).eq("team_id", TEAM_A).eq("archived", false).or(`title.ilike."%%%",description.ilike."%%%"`);
  note(`consulta anterior (ilike) para "%": ${beforePct.count} linhas (todas); agora: ${(await titles("%")).length}.`);

  const equal = await walk(ACC.adminA, "search_demands", { query: "Título repetido" }, 2);
  check("títulos iguais com o mesmo horário: três demandas distintas, em páginas de 2, sem repetir nem perder", same(idsOf(equal.rows), refIds(`${SCOPE_A} and d.title = 'Título repetido'`)) && equal.sizes.join(",") === "2,1");
  const monthly = await walk(ACC.adminA, "search_demands", { query: "Relatório mensal", board_id: BOARD_X }, 25);
  check("134 títulos iguais percorridos em páginas de 25", same(idsOf(monthly.rows), refIds(`${ACTIVE_X} and d.title = 'Relatório mensal'`)) && monthly.rows.length === 134, monthly.sizes.join(","));

  out.push("", "busca + filtros | linhas | referência | mesmos IDs e ordem");
  const combos: Array<{ label: string; args: Record<string, unknown>; where: string }> = [
    { label: "\"demanda\" + quadro X + etapa Fazendo + prioridade alta + responsável = agente", args: { query: "demanda", board_id: BOARD_X, status_id: ST.fazendo, priority: "high", assignee_id: ACC.agenteA }, where: `${ACTIVE_X} and ${HAS("demanda")} and d.status_id='${ST.fazendo}' and d.priority='alta' and ${RESP(ACC.agenteA)}` },
    { label: "\"Relatório\" + equipe A + prioridade urgente + qualquer vínculo = agente", args: { query: "Relatório", team_id: TEAM_A, priority: "urgent", assignee_id: ACC.agenteA, assignee_role: "any" }, where: `${SCOPE_A} and ${HAS("Relatório")} and d.priority='urgente' and ${ANY(ACC.agenteA)}` },
    { label: "\"Título repetido\" + quadro Z + responsável = agente", args: { query: "Título repetido", board_id: BOARD_Z, assignee_id: ACC.agenteA }, where: `d.board_id='${BOARD_Z}' and d.title='Título repetido' and ${RESP(ACC.agenteA)}` },
    { label: "\"ação\" + etapa A Iniciar + responsável = agente (sem quadro)", args: { query: "ação", status_id: ST.iniciar, assignee_id: ACC.agenteA }, where: `${SCOPE_A} and ${HAS("ação")} and d.status_id='${ST.iniciar}' and ${RESP(ACC.agenteA)}` },
    { label: "\"briefing\" + quadro X + etapa Entregue + prioridade baixa + responsável = coordenação", args: { query: "briefing", board_id: BOARD_X, status_id: ST.entregue, priority: "low", assignee_id: ACC.coordA }, where: `${ACTIVE_X} and ${HAS("briefing")} and d.status_id='${ST.entregue}' and d.priority='baixa' and ${RESP(ACC.coordA)}` },
  ];
  let combosOk = true;
  for (const c of combos) {
    const w = await walk(ACC.adminA, "search_demands", c.args, 40);
    const ref = refIds(c.where);
    const okIds = same(idsOf(w.rows), ref) && unique(idsOf(w.rows)) && ref.length > 0;
    if (!okIds) combosOk = false;
    out.push(`${c.label} | ${w.rows.length} | ${ref.length} | ${okIds ? "sim" : "NÃO"}`);
  }
  check("as cinco buscas com filtros combinados devolvem a referência", combosOk);
  const big = await walk(ACC.adminA, "search_demands", { query: "briefing", team_id: TEAM_A }, 100);
  check("busca com mais de mil resultados percorrida até o fim, igual à referência", same(idsOf(big.rows), refIds(`${SCOPE_A} and ${HAS("briefing")}`)) && big.rows.length > 1000, `${big.rows.length} em ${big.sizes.length} páginas`);
  const p1 = sc(await call(ACC.adminA, "search_demands", { query: "briefing", team_id: TEAM_A, limit: 10 }));
  check("trocar o texto ou um filtro entre páginas invalida o cursor",
    code(await call(ACC.adminA, "search_demands", { query: "briefing", team_id: TEAM_A, limit: 10, cursor: p1.next_cursor })) === "OK"
    && code(await call(ACC.adminA, "search_demands", { query: "briefin", team_id: TEAM_A, limit: 10, cursor: p1.next_cursor })) === "VALIDATION"
    && code(await call(ACC.adminA, "search_demands", { query: "briefing", team_id: TEAM_A, priority: "high", limit: 10, cursor: p1.next_cursor })) === "VALIDATION");
}

// ───────────────────────────────────────────────────────────────── 3. escopo
section("3. A busca e a lista mantêm o escopo autorizado");
{
  const q = "Título repetido";
  const admin = await walk(ACC.adminA, "search_demands", { query: q }, 100);
  check("administração da equipe A: três resultados, nenhum da equipe B", same(idsOf(admin.rows).sort(), [D(9008), D(9009), D(9010)]) && admin.rows.every((d: any) => d.team_id === TEAM_A));
  const b = await walk(ACC.agenteB, "search_demands", { query: q }, 100);
  check("agente da equipe B: só a demanda da própria equipe", same(idsOf(b.rows), [D(9011)]));
  check("agente da equipe B pedindo a equipe A ou o quadro X: lista vazia, sem erro que confirme a existência",
    (await walk(ACC.agenteB, "search_demands", { query: q, team_id: TEAM_A })).rows.length === 0 && (await walk(ACC.agenteB, "search_demands", { query: "demanda", board_id: BOARD_X })).rows.length === 0
    && (await walk(ACC.agenteB, "list_demands", { board_id: BOARD_X })).rows.length === 0);
  check("agente da equipe B filtrando por pessoa da equipe A: nada", (await walk(ACC.agenteB, "search_demands", { query: "a", assignee_id: ACC.agenteA, assignee_role: "any" }, 100)).rows.length === 0);
  const fora = await walk(ACC.foraA, "search_demands", { query: "a" }, 100);
  check("integrante da equipe A fora dos quadros: nada", fora.rows.length === 0);
  const sol = await walk(ACC.solicitanteA, "search_demands", { query: "a" }, 100);
  const solRef = refIds(`${ACTIVE_X} and d.created_by='${ACC.solicitanteA}' and ${HAS("a")}`);
  check("solicitante: só as demandas que pediu", same(idsOf(sol.rows), solRef) && sol.rows.every((d: any) => d.created_by === ACC.solicitanteA), `${sol.rows.length}`);
  const solList = await walk(ACC.solicitanteA, "list_demands", { board_id: BOARD_X, assignee_id: ACC.agenteA, assignee_role: "any" }, 100);
  check("solicitante filtrando por pessoa: só as próprias demandas em que a pessoa participa", same(idsOf(solList.rows), refIds(`${ACTIVE_X} and d.created_by='${ACC.solicitanteA}' and ${ANY(ACC.agenteA)}`)) && solList.rows.length > 0, `${solList.rows.length}`);
  const viaApi = await direct(ACC.solicitanteA).from("demands").select("id").eq("board_id", BOARD_X).eq("archived", false);
  const solAll = await walk(ACC.solicitanteA, "list_demands", { board_id: BOARD_X }, 200);
  check("solicitante: a lista é o mesmo conjunto que a API de dados entrega à mesma sessão", same(idsOf(solAll.rows).sort(), (viaApi.data ?? []).map((d: any) => d.id).sort()), `${solAll.rows.length}`);
  const agent = await walk(ACC.agenteA, "search_demands", { query: "Demanda do quadro Z", assignee_id: ACC.agenteA }, 100);
  check("filtro de pessoa sem resultado devolve lista vazia, não erro", agent.rows.length === 0 && !agent.error);
}

// ───────────────────────────────────────────────────────────────── 4. paginação
section("4. Paginação estável: união das páginas × consulta de referência");
{
  const ref = refIds(ACTIVE_X);
  out.push("consulta | limite | páginas | linhas | referência | mesmos IDs e ordem | sem repetição");
  let allOk = true;
  for (const limit of [undefined, 7, 200]) {
    const w = await walk(ACC.adminA, "list_demands", { board_id: BOARD_X }, limit);
    const good = same(idsOf(w.rows), ref) && unique(idsOf(w.rows));
    if (!good) allOk = false;
    out.push(`list_demands quadro X | ${limit ?? "padrão (50)"} | ${w.sizes.length} | ${w.rows.length} | ${ref.length} | ${same(idsOf(w.rows), ref) ? "sim" : "NÃO"} | ${unique(idsOf(w.rows)) ? "sim" : "NÃO"}`);
  }
  const refAgent = refIds(`${ACTIVE_X} and ${ANY(ACC.agenteA)}`);
  const wa = await walk(ACC.adminA, "list_demands", { board_id: BOARD_X, assignee_id: ACC.agenteA, assignee_role: "any" }, 13);
  out.push(`list_demands quadro X, qualquer vínculo = agente | 13 | ${wa.sizes.length} | ${wa.rows.length} | ${refAgent.length} | ${same(idsOf(wa.rows), refAgent) ? "sim" : "NÃO"} | ${unique(idsOf(wa.rows)) ? "sim" : "NÃO"}`);
  check(`${ref.length} demandas com empates percorridas em três tamanhos de página, e ${refAgent.length} com filtro de pessoa, sem perda nem repetição`, allOk && same(idsOf(wa.rows), refAgent) && unique(idsOf(wa.rows)));

  // mudança no meio da leitura: uma demanda nova e uma retirada do filtro não deslocam as demais
  const p1 = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_X, assignee_id: ACC.coordA, limit: 30 }));
  const refBefore = refIds(`${ACTIVE_X} and ${RESP(ACC.coordA)}`);
  sql(`set session_replication_role = replica;
    insert into demands (id, title, team_id, board_id, status_id, created_by, created_at) values ('${D(9900)}', 'Criada no meio da leitura', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', '${ACC.adminA}', now());
    insert into demand_assignees (demand_id, user_id, is_primary) values ('${D(9900)}', '${ACC.coordA}', true);
    delete from demand_assignees where demand_id = '${p1.demands[3].id}' and is_primary;`);
  const rest: string[] = []; let cursor = p1.next_cursor;
  while (cursor) { const r = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_X, assignee_id: ACC.coordA, limit: 30, cursor })); rest.push(...idsOf(r.demands)); cursor = r.has_more ? r.next_cursor : null; }
  check("inclusão e troca de responsável no meio da leitura: o restante das páginas é exatamente o restante da referência", same(rest, refBefore.slice(30)), `${rest.length}`);
  sql(`set session_replication_role = replica; delete from demand_assignees where demand_id = '${D(9900)}'; delete from demands where id = '${D(9900)}'; insert into demand_assignees (demand_id, user_id, is_primary) values ('${p1.demands[3].id}', '${ACC.coordA}', true);`);
}

// ───────────────────────────────────────────────────────────────── 5. atraso
section("5. Atraso: a lista coincide com o resumo na mesma data");
{
  const TZ = "America/Fortaleza";
  const stale = sql(`select count(*) from demands d where ${ACTIVE_X} and d.is_overdue`);
  const summary = sc(await call(ACC.adminA, "board_summary_stats", { board_id: BOARD_X, timezone: TZ }));
  const overdueTool = sc(await call(ACC.adminA, "overdue_demands", { board_id: BOARD_X, timezone: TZ, limit: 1 }));
  const w = await walk(ACC.adminA, "list_demands", { board_id: BOARD_X, timezone: TZ }, 200);
  const listed = w.rows.filter((d: any) => d.is_overdue === true);
  // a referência roda a função real com a identidade da administração do quadro
  const asAdmin = `select set_config('request.jwt.claims', '{"sub":"${ACC.adminA}","role":"authenticated"}', false)`;
  const uuids = (q: string) => ids(`${asAdmin}; ${q}`).filter((l) => /^[0-9a-f-]{36}$/.test(l));
  const refOverdue = uuids(`select id from board_demand_facts('${BOARD_X}', '${TZ}') where is_overdue_now`);
  out.push("fonte | data de referência | fuso | atrasadas");
  out.push(`resumo do quadro (board_summary_stats · current.overdue) | ${summary.today} | ${summary.timezone} | ${summary.current?.overdue}`);
  out.push(`overdue_demands (total_count) | ${overdueTool.reference?.today} | ${overdueTool.reference?.timezone} | ${overdueTool.total_count}`);
  out.push(`list_demands (linhas com is_overdue: true, todas as páginas) | ${w.last.reference?.today} | ${w.last.reference?.timezone} | ${listed.length}`);
  out.push(`marca gravada demands.is_overdue (desatualizada de propósito) | — | — | ${stale}`);
  check("o número de atrasadas da lista é o do resumo e o de overdue_demands, na mesma data e fuso", listed.length === summary.current?.overdue && listed.length === overdueTool.total_count && listed.length > 0 && w.last.reference?.today === summary.today && w.last.reference?.timezone === summary.timezone);
  check("são as mesmas demandas, uma a uma", same(idsOf(listed).sort(), [...refOverdue].sort()));
  check("a marca gravada não é usada: ela diz zero e a lista diz o número do resumo", stale === "0" && listed.length > 0);
  check("toda linha ativa tem is_overdue verdadeiro ou falso (nenhuma desconhecida) e a resposta não é parcial", w.rows.every((d: any) => typeof d.is_overdue === "boolean") && w.last.partial === false);
  const byStage = (summary.current?.by_stage ?? []) as Array<{ name: string; overdue: number }>;
  const stageOk = [["A Iniciar", ST.iniciar], ["Fazendo", ST.fazendo], ["Entregue", ST.entregue]].every(([name, id]) => (byStage.find((s) => s.name === name)?.overdue ?? -1) === listed.filter((d: any) => d.status_id === id).length);
  check("por etapa, as atrasadas da lista batem com o resumo (entregue com prazo vencido não é atraso)", stageOk, byStage.map((s) => `${s.name}=${s.overdue}`).join(", "));
  const s = await walk(ACC.adminA, "search_demands", { query: "demanda", board_id: BOARD_X, assignee_id: ACC.agenteA, timezone: TZ }, 100);
  const refS = uuids(`select f.id from board_demand_facts('${BOARD_X}', '${TZ}') f join demands d on d.id = f.id where f.is_overdue_now and ${HAS("demanda")} and ${RESP(ACC.agenteA)}`);
  check("na busca com filtro de pessoa, as atrasadas também são as da regra do resumo", same(idsOf(s.rows.filter((d: any) => d.is_overdue)).sort(), [...refS].sort()) && refS.length > 0, `${refS.length}`);
  const arch = await walk(ACC.adminA, "list_demands", { board_id: BOARD_X, include_archived: true }, 200);
  check("demanda na lixeira nunca sai como atrasada", arch.rows.filter((d: any) => d.archived).length === 40 && arch.rows.filter((d: any) => d.archived).every((d: any) => d.is_overdue === false));
  const sol = await walk(ACC.solicitanteA, "list_demands", { board_id: BOARD_X }, 200);
  check("solicitante: atraso das próprias demandas pela mesma regra", sol.rows.length > 0 && sol.rows.every((d: any) => d.is_overdue === refOverdue.includes(d.id)));

  // leitor de projeto: lê as demandas pelo projeto, sem participar do quadro
  const viewer = sc(await call(ACC.projetoA, "list_demands", { board_id: BOARD_X, limit: 20 }));
  note(`leitor de projeto fora do quadro, com a função de resumo como está hoje no SoMA+: ${viewer.demands?.length} demandas lidas, is_overdue = ${JSON.stringify([...new Set((viewer.demands ?? []).map((d: any) => d.is_overdue))])}, partial = ${viewer.partial}. A função responde a qualquer conta (achado da MCP-14); a lista só pergunta por demandas que a conta já leu.`);
  check("leitor de projeto, função de hoje: atraso das demandas que ele lê, pela mesma regra", viewer.demands?.length === 20 && viewer.demands.every((d: any) => d.is_overdue === refOverdue.includes(d.id)));
  // com a correção da MCP-14 (pronta, não instalada no SoMA+), a função passa a recusar quem não participa do quadro
  execFileSync("psql", ["-q", "-v", "ON_ERROR_STOP=1", PG, "-f", "docs/mcp/sql/MCP-14-isolamento-do-resumo.sql"], { env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } });
  sql("notify pgrst, 'reload schema'");
  const after = sc(await call(ACC.projetoA, "list_demands", { board_id: BOARD_X, limit: 20 }));
  note(`o mesmo leitor, com a correção da MCP-14 aplicada só neste banco local: is_overdue = ${JSON.stringify([...new Set((after.demands ?? []).map((d: any) => d.is_overdue))])}, partial = ${after.partial}, aviso: ${JSON.stringify((after.warnings ?? []).find((w: string) => /atraso/.test(w)) ?? null)}`);
  check("quando o resumo não responde para a conta, o atraso sai como desconhecido (null), com aviso e partial — nunca como \"em dia\"",
    after.demands?.length === 20 && after.demands.every((d: any) => d.is_overdue === null) && after.partial === true && /indisponível/.test(after.warnings?.join(" ") ?? ""));
  const again = await walk(ACC.adminA, "list_demands", { board_id: BOARD_X, timezone: TZ }, 200);
  check("com a correção da MCP-14, quem participa do quadro continua com o mesmo número do resumo", again.rows.filter((d: any) => d.is_overdue === true).length === listed.length && again.last.partial === false);
}

// ───────────────────────────────────────────────────────────────── 6. tamanho
section("6. Tamanho das respostas com 181 demandas (caracteres do JSON)");
{
  const before = await direct(ACC.adminA).from("demands").select("id, title, description, status_id, board_id, team_id, due_date, original_due_date, priority, board_sequence_number, service_id, parent_demand_id, is_overdue, archived, delivered_at, created_by, created_at, updated_at").eq("board_id", BOARD_Z).eq("archived", false).order("created_at", { ascending: false }).limit(200);
  const beforeChars = chars({ demands: before.data, count: before.data?.length });
  const full = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_Z, limit: 200 }));
  const short = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_Z, limit: 200, view: "summary" }));
  const def = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_Z }));
  const defShort = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_Z, view: "summary" }));
  const filtered = sc(await call(ACC.adminA, "list_demands", { board_id: BOARD_Z, assignee_id: ACC.agenteA, view: "summary" }));
  const pct = (n: number) => { const p = Math.round((1 - n / beforeChars) * 100); return p >= 0 ? `${p}% menor` : `${-p}% maior`; };
  out.push("chamada | demandas | caracteres | em relação à referência");
  out.push(`referência (lista de 181 demandas, colunas da lista completa) | ${before.data?.length} | ${fmt(beforeChars)} | —`);
  out.push(`list_demands limit: 200 (completa) | ${full.count} | ${fmt(chars(full))} | ${pct(chars(full))}`);
  out.push(`list_demands limit: 200, view: "summary" | ${short.count} | ${fmt(chars(short))} | ${pct(chars(short))}`);
  out.push(`list_demands (página padrão de 50, completa) | ${def.count} | ${fmt(chars(def))} | ${pct(chars(def))}`);
  out.push(`list_demands view: "summary" (página padrão de 50) | ${defShort.count} | ${fmt(chars(defShort))} | ${pct(chars(defShort))}`);
  out.push(`list_demands view: "summary" + responsável = agente | ${filtered.count} | ${fmt(chars(filtered))} | ${pct(chars(filtered))}`);
  check("a referência reproduz o caso relatado (181 demandas, entre 170 e 200 mil caracteres)", before.data?.length === 181 && beforeChars > 170_000 && beforeChars < 200_000, fmt(beforeChars));
  check("o modo curto traz as mesmas 181 demandas, na mesma ordem, com menos da metade do tamanho", short.count === 181 && same(idsOf(short.demands), idsOf(before.data ?? [])) && chars(short) < beforeChars * 0.5, `${fmt(beforeChars)} → ${fmt(chars(short))}`);
  check("o modo curto tem só os doze campos de escolha, incluindo responsible_id e is_overdue", same(Object.keys(short.demands[0]).sort(), ["archived", "board_id", "board_sequence_number", "created_at", "delivered_at", "due_date", "id", "is_overdue", "priority", "responsible_id", "status_id", "title"]));
  check("a lista completa mantém os 18 campos de antes e acrescenta responsible_id", Object.keys(full.demands[0]).length === 19 && Object.keys(before.data![0]).every((k) => k in full.demands[0]));
  const detail = await call(ACC.adminA, "get_demand", { demand_id: short.demands[0].id });
  check("o detalhe continua acessível a partir da linha curta (get_demand)", code(detail) === "OK" && sc(detail).demand?.id === short.demands[0].id && typeof sc(detail).demand?.description === "string");
  const s = sc(await call(ACC.adminA, "search_demands", { query: "quadro Z", limit: 100 }));
  const sShort = sc(await call(ACC.adminA, "search_demands", { query: "quadro Z", limit: 100, view: "summary" }));
  out.push(`search_demands limit: 100 (completa) | ${s.count} | ${fmt(chars(s))} | —`);
  out.push(`search_demands limit: 100, view: "summary" | ${sShort.count} | ${fmt(chars(sShort))} | ${Math.round((1 - chars(sShort) / chars(s)) * 100)}% menor que a completa`);
  check("na busca, o modo curto traz os mesmos IDs com menos da metade do tamanho", same(idsOf(s.demands), idsOf(sShort.demands)) && chars(sShort) < chars(s) * 0.5);
}

out.unshift(`MCP-25 — lista e busca de demandas no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
process.stdout.write(report);
process.exit(failed ? 1 : 0);
