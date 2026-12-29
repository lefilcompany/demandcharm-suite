/**
 * MCP-26 — detalhe da demanda, reagendamento e histórico de prazo, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas, as regras de acesso de demands, demand_assignees e
 * demand_due_date_changes, as funções de resumo reais (com a correção da MCP-14), os gatilhos de prazo e a
 * função reschedule_demand copiados do SoMA+, e a migração preparada da MCP-26. Os handlers das fontes rodam
 * como no servidor (trava, identidade, permissão e contrato), com a sessão de contas fictícias. As falhas de
 * leitura auxiliar são provocadas de dois jeitos: recusa real do banco e resposta 500 da API local.
 * Nada aqui toca o banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql e2e/mcp/fixtures/demandas-apoio.sql \
 *     docs/mcp/sql/MCP-14-isolamento-do-resumo.sql docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql \
 *     docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql e2e/mcp/fixtures/historico-apoio.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/historico.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp26.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
const realFetch = globalThis.fetch;
/** Falha provocada: a próxima leitura cujo caminho casa com o padrão recebe 500 da API local. */
let broken: RegExp | null = null;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp26.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  if (broken?.test(url)) return Promise.resolve(new Response(JSON.stringify({ code: "XX000", message: "falha provocada no teste" }), { status: 500, headers: { "content-type": "application/json" } }));
  return realFetch(url.replace("http://mcp26.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) if (!process.env.MCP26_DEBUG) console[m] = () => {};

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACC = { adminA: U(1), agenteA: U(3), solicitanteA: U(4), projetoA: U(6), coordA: U(7), adminB: U(10) };
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_Y = U(202), PROJECT = U(401);
const ST = { iniciar: U(301), entregue: U(303) };
const D = (n: number) => U(100000 + n);
const DM = { tres: D(1), ninguem: D(2), soSeguidor: D(3), atrasada: D(4), semChave: D(5), disputaChave: D(6), disputaSemChave: D(7), distintas: D(8), empates: D(9), tela: D(10), intacta: D(11), outraEquipe: D(12), inexistente: D(99) };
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
const direct = (user: string) => createClient("http://mcp26.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
/** Eventos de uma demanda lidos direto no banco, na ordem de referência (data e ID). */
const events = (d: string): any[] => JSON.parse(sql(`select coalesce(json_agg(c order by c.created_at, c.id), '[]') from demand_due_date_changes c where c.demand_id = '${d}'`));
const demandRow = (d: string) => JSON.parse(sql(`select row_to_json(x) from (select due_date, original_due_date, assigned_to from demands where id = '${d}') x`));
const day = (v: string | null) => (v ? new Date(v).toISOString().substring(0, 10) : null);
const keysCount = () => Number(sql("select count(*) from mcp_idempotency_keys"));

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

// ───────────────────────────────────────────────────────────────── massa
const due = "2099-03-10 23:59:59+00";
sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, board_statuses, demand_statuses, demands, demand_assignees, demand_due_date_changes, mcp_idempotency_keys, projects, project_boards, project_demands, project_members cascade;
insert into profiles (id, full_name) select u, 'Pessoa fictícia ' || row_number() over () from unnest(array[${Object.values(ACC).map((u) => `'${u}'`).join(",")}]::uuid[]) u;
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'CODIGO-FICTICIO-A', '${ACC.adminA}'), ('${TEAM_B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B', '${ACC.adminB}');
insert into team_members (team_id, user_id, role) values
  ('${TEAM_A}','${ACC.adminA}','executor'), ('${TEAM_A}','${ACC.agenteA}','executor'), ('${TEAM_A}','${ACC.solicitanteA}','requester'),
  ('${TEAM_A}','${ACC.projetoA}','executor'), ('${TEAM_A}','${ACC.coordA}','executor'), ('${TEAM_B}','${ACC.adminB}','admin');
insert into boards (id, team_id, name, created_by) values ('${BOARD_X}', '${TEAM_A}', 'Quadro X', '${ACC.adminA}'), ('${BOARD_Y}', '${TEAM_B}', 'Quadro Y', '${ACC.adminB}');
insert into board_members (board_id, user_id, role) values
  ('${BOARD_X}','${ACC.adminA}','admin'), ('${BOARD_X}','${ACC.coordA}','moderator'), ('${BOARD_X}','${ACC.agenteA}','executor'), ('${BOARD_X}','${ACC.solicitanteA}','requester'),
  ('${BOARD_Y}','${ACC.adminB}','admin');
insert into demand_statuses (id, name, color) values ('${ST.iniciar}', 'A Iniciar', '#111111'), ('${ST.entregue}', 'Entregue', '#333333');
insert into board_statuses (board_id, status_id, position) select b, s, p from unnest(array['${BOARD_X}','${BOARD_Y}']::uuid[]) b, unnest(array['${ST.iniciar}','${ST.entregue}']::uuid[], array[1,2]) as t(s, p);
insert into demands (id, title, team_id, board_id, status_id, priority, due_date, original_due_date, created_by, created_at, board_sequence_number, is_overdue)
  select id, 'Demanda fictícia ' || n, '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'média', '${due}', '${due}', '${ACC.adminA}', '2026-12-01 10:00:00+00', n, false
  from unnest(array[${[DM.tres, DM.ninguem, DM.soSeguidor, DM.semChave, DM.disputaChave, DM.disputaSemChave, DM.distintas, DM.empates, DM.tela, DM.intacta].map((d) => `'${d}'`).join(",")}]::uuid[]) with ordinality as t(id, n);
insert into demands (id, title, team_id, board_id, status_id, priority, due_date, original_due_date, created_by, created_at, board_sequence_number, is_overdue) values
  ('${DM.atrasada}', 'Demanda fictícia vencida', '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'alta', date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' - interval '3 days' + interval '23:59:59', date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' - interval '3 days' + interval '23:59:59', '${ACC.adminA}', '2026-12-01 10:00:00+00', 50, false),
  ('${DM.outraEquipe}', 'Demanda da outra equipe', '${TEAM_B}', '${BOARD_Y}', '${ST.iniciar}', 'média', '${due}', '${due}', '${ACC.adminB}', '2026-12-01 10:00:00+00', 1, false);
insert into demand_assignees (demand_id, user_id, is_primary) values
  ('${DM.tres}', '${ACC.agenteA}', true), ('${DM.tres}', '${ACC.coordA}', false), ('${DM.soSeguidor}', '${ACC.coordA}', false), ('${DM.atrasada}', '${ACC.agenteA}', true);
insert into projects (id, name, team_id, created_by, status) values ('${PROJECT}', 'Projeto fictício', '${TEAM_A}', '${ACC.adminA}', 'active');
insert into project_boards (project_id, board_id) values ('${PROJECT}', '${BOARD_X}');
insert into project_members (project_id, user_id) values ('${PROJECT}', '${ACC.projetoA}');
insert into project_demands (project_id, demand_id) select '${PROJECT}', id from demands where board_id = '${BOARD_X}';
`);

// ───────────────────────────────────────────────────────────────── A. detalhe
section("A. get_demand — ausência, erro parcial e demanda indisponível");
{
  const full = sc(await call(ACC.adminA, "get_demand", { demand_id: DM.tres }));
  const ref = await direct(ACC.adminA).from("demand_assignees").select("user_id, is_primary").eq("demand_id", DM.tres);
  check("com responsável: situação ok, o responsável é o vínculo principal e a lista confere com a leitura direta",
    full.assignees_status === "ok" && full.responsible?.user_id === ACC.agenteA && full.partial === false && full.warnings.length === 0
    && JSON.stringify(full.assignees.map((a: any) => a.user_id).sort()) === JSON.stringify((ref.data ?? []).map((a) => a.user_id).sort()), `${full.assignees?.length} pessoas`);
  const none = sc(await call(ACC.adminA, "get_demand", { demand_id: DM.ninguem }));
  check("ninguém vinculado: lista vazia confirmada (none), sem aviso e sem parcial", none.assignees_status === "none" && Array.isArray(none.assignees) && none.assignees.length === 0 && none.responsible === null && none.partial === false && none.warnings.length === 0);
  const follower = sc(await call(ACC.adminA, "get_demand", { demand_id: DM.soSeguidor }));
  check("só seguidor: no_responsible, com aviso, lista preservada", follower.assignees_status === "no_responsible" && follower.assignees.length === 1 && follower.responsible === null && follower.warnings.length === 1 && follower.partial === false);

  // falha real do banco: a conta perde a permissão de leitura da tabela auxiliar
  sql("revoke select on demand_assignees from authenticated");
  const denied = await call(ACC.adminA, "get_demand", { demand_id: DM.tres });
  const deniedNone = await call(ACC.adminA, "get_demand", { demand_id: DM.ninguem });
  sql("grant select on demand_assignees to authenticated");
  const d = sc(denied);
  check("leitura auxiliar recusada pelo banco: a resposta não é erro, traz a demanda e declara indisponibilidade",
    code(denied) === "OK" && d.demand?.id === DM.tres && d.assignees === null && d.responsible === null && d.assignees_status === "unavailable" && d.partial === true && d.warnings.length === 1, d.warnings?.[0]?.slice(0, 70));
  check("a mesma falha em demanda sem ninguém também responde indisponível — a ausência não é afirmada", sc(deniedNone).assignees_status === "unavailable" && sc(deniedNone).assignees === null);
  out.push("evidência | resposta de falha auxiliar (get_demand):", "  " + JSON.stringify({ assignees: d.assignees, responsible: d.responsible, assignees_status: d.assignees_status, partial: d.partial, warnings: d.warnings, demand: { id: d.demand?.id, title: d.demand?.title, due_date: d.demand?.due_date } }));

  broken = /\/demand_assignees/;
  const failed500 = await call(ACC.adminA, "get_demand", { demand_id: DM.tres });
  broken = null;
  check("leitura auxiliar com falha da API (500): mesma resposta de indisponibilidade", code(failed500) === "OK" && sc(failed500).assignees === null && sc(failed500).assignees_status === "unavailable" && sc(failed500).partial === true);
  const back = sc(await call(ACC.adminA, "get_demand", { demand_id: DM.tres }));
  check("passada a falha, a mesma chamada volta a trazer as pessoas", back.assignees_status === "ok" && back.assignees.length === 2);

  sql(`update demands set assigned_to = '${ACC.agenteA}' where id = '${DM.ninguem}'`);
  const pointed = sc(await call(ACC.adminA, "get_demand", { demand_id: DM.ninguem }));
  sql(`update demands set assigned_to = null where id = '${DM.ninguem}'`);
  check("vínculos vazios com responsável apontado na própria demanda: indisponível, não 'nenhum'", pointed.assignees_status === "unavailable" && pointed.assignees === null && pointed.partial === true);

  const hidden = await call(ACC.adminA, "get_demand", { demand_id: DM.outraEquipe });
  const absent = await call(ACC.adminA, "get_demand", { demand_id: DM.inexistente });
  const strip = (r: any) => { const { generated_at: _g, meta: _m, request_id: _r, ...rest } = sc(r); return JSON.stringify(rest); };
  check("demanda de outra equipe e demanda inexistente: NOT_FOUND idêntico, sem dados", code(hidden) === "NOT_FOUND" && code(absent) === "NOT_FOUND" && strip(hidden) === strip(absent) && !("demand" in sc(hidden)));
  broken = /\/demands\?/;
  const main = await call(ACC.adminA, "get_demand", { demand_id: DM.tres });
  broken = null;
  check("falha da leitura principal: erro (DB_ERROR), diferente de 'não encontrada' e de 'sem responsável'", code(main) === "DB_ERROR" && !("assignees" in sc(main)));

  const late = sc(await call(ACC.adminA, "get_demand", { demand_id: DM.atrasada }));
  const fact = sql(`select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${ACC.adminA}"}', false); select is_overdue_now from board_demand_facts('${BOARD_X}') where id = '${DM.atrasada}'`).split("\n").pop();
  check("atraso do detalhe coincide com o resumo na mesma data (a marca gravada está falsa)", late.demand.is_overdue === true && fact === "t" && typeof late.reference?.today === "string", `hoje ${late.reference?.today}`);
  const reader = sc(await call(ACC.projetoA, "get_demand", { demand_id: DM.atrasada }));
  check("leitor de projeto (fora do quadro): vê a demanda, atraso desconhecido (null) e parcial — nunca falso", reader.demand?.id === DM.atrasada && reader.demand.is_overdue === null && reader.partial === true && reader.assignees_status === "ok");
}

// ───────────────────────────────────────────────────────────────── B. reagendamento
section("B. reschedule_demand — data de calendário, motivo e intenção sem repetição");
const K1 = "mcp26-chave-ficticia-0001", K2 = "mcp26-chave-ficticia-0002";
const first = { demand_id: DM.tres, new_due_date: "2099-03-20", reason: "Cliente pediu mais dez dias", idempotency_key: K1 };
const second = { demand_id: DM.tres, new_due_date: "2099-04-05", reason: "Aprovação atrasou na diretoria", idempotency_key: K2 };
{
  const schema = z.object((tools.get("reschedule_demand") as any).inputSchema);
  const base = { demand_id: DM.tres, new_due_date: "2099-03-20", reason: "Motivo fictício" };
  const bad = ["2099-02-30", "2099-13-01", "2099-04-31", "2099-02-29", "1999-01-01", "2099-3-5", "2099-03-20T00:00:00Z"].filter((v) => schema.safeParse({ ...base, new_due_date: v }).success);
  check("datas que não existem no calendário são recusadas na entrada (30/02, mês 13, 31/04, 29/02 de ano comum…)", bad.length === 0 && schema.safeParse({ ...base, new_due_date: "2096-02-29" }).success, bad.join(","));
  const badReason = ["", "  ", "ab", "...", "?!?!"].filter((v) => schema.safeParse({ ...base, reason: v }).success);
  check("motivo vazio, curto ou só com pontuação é recusado na entrada", badReason.length === 0, badReason.join("|"));
  const raw = await direct(ACC.adminA).rpc("mcp_idempotent_write", { p_team_id: TEAM_A, p_operation: "reschedule_demand", p_args: { demand_id: DM.intacta, new_due_date: "2099-02-30", reason: "Motivo fictício" } });
  const rawReason = await direct(ACC.adminA).rpc("mcp_idempotent_write", { p_team_id: TEAM_A, p_operation: "reschedule_demand", p_args: { demand_id: DM.intacta, new_due_date: "2099-03-20", reason: " a " } });
  check("a função do banco repete as duas recusas para quem a chamar direto, e nada muda", /^VALIDATION/.test(raw.error?.message ?? "") && /^VALIDATION/.test(rawReason.error?.message ?? "") && events(DM.intacta).length === 0 && day(demandRow(DM.intacta).due_date) === "2099-03-10");

  // três chamadas: duas mudanças distintas e a repetição tardia da primeira
  const r1 = await call(ACC.agenteA, "reschedule_demand", first);
  const r2 = await call(ACC.agenteA, "reschedule_demand", second);
  const r3 = await call(ACC.agenteA, "reschedule_demand", first);
  const ev = events(DM.tres);
  if (process.env.MCP26_DEBUG) console.log(JSON.stringify([r1, r2, r3].map(sc), null, 1));
  check("três chamadas (mudança 1, mudança 2, repetição da 1): confirmada, confirmada, já aplicada", [r1, r2, r3].every((r) => code(r) === "OK") && sc(r1).effect === "confirmed" && sc(r2).effect === "confirmed" && sc(r3).effect === "already_applied", [r1, r2, r3].map(code).join("/"));
  check("o banco guarda exatamente dois eventos, cada um com a própria justificativa e o autor", ev.length === 2 && ev[0].reason === first.reason && ev[1].reason === second.reason && ev.every((e) => e.changed_by === ACC.agenteA));
  check("os eventos encadeiam: 10/03 → 20/03 → 05/04", day(ev[0].previous_due_date) === "2099-03-10" && day(ev[0].new_due_date) === "2099-03-20" && day(ev[1].previous_due_date) === "2099-03-20" && day(ev[1].new_due_date) === "2099-04-05");
  check("a repetição devolve o resultado da primeira chamada e não desfaz o prazo atual", JSON.stringify(sc(r3).result) === JSON.stringify(sc(r1).result) && sc(r3).idempotency?.replayed === true && day(demandRow(DM.tres).due_date) === "2099-04-05");
  check("o prazo original continua congelado e o resultado aponta o evento criado", day(demandRow(DM.tres).original_due_date) === "2099-03-10" && sc(r1).result.change_id === ev[0].id && sc(r2).result.change_id === ev[1].id);
  const conflict = await call(ACC.agenteA, "reschedule_demand", { ...first, new_due_date: "2099-05-01" });
  check("a mesma chave com outra data: CONFLICT, sem evento novo", code(conflict) === "CONFLICT" && events(DM.tres).length === 2);

  // sem chave: a repetição imediata é reconhecida pelo estado
  const n1 = await call(ACC.agenteA, "reschedule_demand", { demand_id: DM.semChave, new_due_date: "2099-03-20", reason: "Primeira mudança" });
  const n2 = await call(ACC.agenteA, "reschedule_demand", { demand_id: DM.semChave, new_due_date: "2099-03-20", reason: "Primeira mudança" });
  const n3 = await call(ACC.agenteA, "reschedule_demand", { demand_id: DM.semChave, new_due_date: "2099-04-05", reason: "Segunda mudança" });
  check("sem chave: mudança, repetição imediata e outra mudança geram dois eventos", sc(n1).effect === "confirmed" && sc(n2).effect === "already_applied" && sc(n3).effect === "confirmed" && events(DM.semChave).length === 2);
  check("sem chave a resposta avisa que não há proteção contra repetição tardia", sc(n1).idempotency?.protected === false && sc(n1).warnings.some((w: string) => /idempotency_key/.test(w)));

  // concorrência
  const sameKey = await Promise.all(Array.from({ length: 8 }, () => call(ACC.agenteA, "reschedule_demand", { demand_id: DM.disputaChave, new_due_date: "2099-03-25", reason: "Disputa com chave", idempotency_key: "mcp26-disputa-0001" })));
  check("8 chamadas simultâneas iguais com a mesma chave: um evento, uma confirmada e sete repetições", sameKey.every((r) => code(r) === "OK") && sameKey.filter((r) => sc(r).effect === "confirmed").length === 1 && events(DM.disputaChave).length === 1, sameKey.map((r) => sc(r).effect?.[0] ?? code(r)).join(""));
  const noKey = await Promise.all(Array.from({ length: 8 }, () => call(ACC.agenteA, "reschedule_demand", { demand_id: DM.disputaSemChave, new_due_date: "2099-03-25", reason: "Disputa sem chave" })));
  check("8 chamadas simultâneas iguais sem chave: um evento só (o banco não registra mudança para o mesmo dia)", noKey.every((r) => code(r) === "OK") && events(DM.disputaSemChave).length === 1);
  const days = ["2099-05-01", "2099-05-02", "2099-05-03", "2099-05-04", "2099-05-05", "2099-05-06"];
  const distinct = await Promise.all(days.map((d, i) => call(ACC.agenteA, "reschedule_demand", { demand_id: DM.distintas, new_due_date: d, reason: `Mudança simultânea ${i + 1}`, idempotency_key: `mcp26-distinta-000${i}` })));
  const chain = events(DM.distintas);
  // Reconstrói a sequência real seguindo "prazo anterior → prazo novo" a partir do prazo original.
  const byPrev = new Map(chain.map((e) => [day(e.previous_due_date), e]));
  const path: any[] = []; let at: string | null = "2099-03-10";
  while (at && byPrev.has(at) && path.length < 10) { const e = byPrev.get(at)!; path.push(e); at = day(e.new_due_date); }
  check("6 mudanças distintas simultâneas: seis eventos, encadeados sem buraco nem evento perdido, e o prazo atual é o fim da cadeia",
    distinct.every((r) => sc(r).effect === "confirmed") && chain.length === 6 && path.length === 6
    && JSON.stringify(chain.map((e) => day(e.new_due_date)).sort()) === JSON.stringify(days) && day(demandRow(DM.distintas).due_date) === at);
  const inOrder = chain.every((e, i) => e.id === path[i]?.id);
  note(`nessa disputa, a ordem por data de registro ${inOrder ? "coincidiu" : "NÃO coincidiu"} com a ordem real das mudanças: o banco data o evento pelo início da transação, não pelo momento em que a mudança entrou na fila.`);
  const hd = sc(await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.distintas }));
  check("o histórico dessa disputa traz os seis eventos e, se a ordem de registro não é a real, avisa em vez de calar", hd.reschedule_count === 6 && hd.checks.events_chain_consistent === inOrder && (inOrder || hd.warnings.some((w: string) => /não se encadeiam/.test(w))), `encadeamento: ${hd.checks.events_chain_consistent}`);

  // escopo
  const keysBefore = keysCount();
  const other = await call(ACC.adminB, "reschedule_demand", { demand_id: DM.intacta, new_due_date: "2099-06-01", reason: "Conta de outra equipe", idempotency_key: "mcp26-outra-equipe-01" });
  const requester = await call(ACC.solicitanteA, "reschedule_demand", { demand_id: DM.intacta, new_due_date: "2099-06-01", reason: "Solicitante sem acesso", idempotency_key: "mcp26-solicitante-001" });
  const reader = await call(ACC.projetoA, "reschedule_demand", { demand_id: DM.intacta, new_due_date: "2099-06-01", reason: "Leitor de projeto" });
  check("outra equipe, solicitante que não pediu a demanda e leitor de projeto: recusados, sem evento e sem chave registrada",
    [other, requester, reader].every((r) => r.isError) && events(DM.intacta).length === 0 && day(demandRow(DM.intacta).due_date) === "2099-03-10" && keysCount() === keysBefore, [other, requester, reader].map(code).join("/"));
  const rawOther = await direct(ACC.adminB).rpc("mcp_idempotent_write", { p_team_id: TEAM_B, p_operation: "reschedule_demand", p_args: { demand_id: DM.intacta, new_due_date: "2099-06-01", reason: "Chamada direta" } });
  const rawReader = await direct(ACC.projetoA).rpc("mcp_idempotent_write", { p_team_id: TEAM_A, p_operation: "reschedule_demand", p_args: { demand_id: DM.intacta, new_due_date: "2099-06-01", reason: "Chamada direta" } });
  check("chamando a função do banco direto: outra equipe recebe 'não encontrada' e o leitor de projeto é recusado pela função do aplicativo", /^NOT_FOUND/.test(rawOther.error?.message ?? "") && /permiss/i.test(rawReader.error?.message ?? "") && events(DM.intacta).length === 0, `${rawOther.error?.message?.slice(0, 20)} / ${rawReader.error?.message?.slice(0, 20)}`);
}

// ───────────────────────────────────────────────────────────────── C. histórico
section("C. demand_deadline_history — ordem, situações e conferências");
{
  const h = sc(await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.tres }));
  const ref = events(DM.tres);
  check("histórico das três chamadas: dois eventos, na ordem do banco (data e ID), com as justificativas",
    h.history_status === "ok" && h.reschedule_count === 2 && h.event_count === 2 && h.unjustified_count === 0
    && JSON.stringify(h.changes.map((c: any) => c.id)) === JSON.stringify(ref.map((e) => e.id)) && h.changes[0].reason === first.reason && h.changes[1].reason === second.reason);
  check("prazo original, prazo atual e conferências batem com o banco", day(h.original_due_date) === "2099-03-10" && day(h.current_due_date) === "2099-04-05" && h.checks.events_chain_consistent === true && h.checks.original_matches_first_event === true && h.checks.current_matches_last_event === true && h.partial === false && h.warnings.length === 0);
  out.push("evidência | histórico sintético com três chamadas (mudança 1, mudança 2, repetição da 1):");
  out.push("  " + JSON.stringify({ original_due_date: h.original_due_date, current_due_date: h.current_due_date, reschedule_count: h.reschedule_count, history_status: h.history_status, checks: h.checks, is_overdue: h.is_overdue }));
  for (const c of h.changes) out.push("  " + JSON.stringify({ previous_due_date: c.previous_due_date, new_due_date: c.new_due_date, reason: c.reason, kind: c.kind }));

  const late = sc(await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.atrasada }));
  const future = sc(await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.tres }));
  const overdueIds = sc(await call(ACC.adminA, "overdue_demands", { board_id: BOARD_X }));
  const listed = (overdueIds.overdue ?? []).map((x: any) => x.id);
  check("situação de atraso confere com o resumo: vencida = atrasada, reagendada para o futuro = em dia", late.is_overdue === true && late.demand.is_overdue === true && future.is_overdue === false && listed.includes(DM.atrasada) && !listed.includes(DM.tres), `overdue_demands: ${listed.length}`);

  const none = sc(await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.intacta }));
  check("demanda sem mudança, para quem participa do quadro: none confirmado e zero reagendamentos", none.history_status === "none" && none.reschedule_count === 0 && Array.isArray(none.changes) && none.changes.length === 0 && none.partial === false);
  const reader = sc(await call(ACC.projetoA, "demand_deadline_history", { demand_id: DM.tres }));
  check("leitor de projeto (o banco não mostra os eventos a quem está fora do quadro): não visível, sem afirmar zero — o banco tem 2",
    reader.history_status === "not_visible" && reader.changes === null && reader.reschedule_count === null && reader.partial === true && reader.warnings.length >= 1 && day(reader.current_due_date) === "2099-04-05" && ref.length === 2);

  broken = /\/demand_due_date_changes/;
  const failedRead = await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.tres });
  broken = null;
  check("falha na leitura dos eventos: erro, nunca histórico vazio", code(failedRead) === "DB_ERROR" && !("changes" in sc(failedRead)));
  broken = /\/rpc\/is_board_member/;
  const unknown = sc(await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.intacta }));
  broken = null;
  check("sem eventos e sem conseguir conferir a participação: indisponível, não 'nenhum'", unknown.history_status === "unavailable" && unknown.changes === null && unknown.reschedule_count === null && unknown.partial === true);
  const hidden = await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.outraEquipe });
  const absent = await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.inexistente });
  check("demanda de outra equipe ou inexistente: NOT_FOUND nos dois casos", code(hidden) === "NOT_FOUND" && code(absent) === "NOT_FOUND");

  // empates de horário: cinco eventos gravados no mesmo instante
  sql(`set session_replication_role = replica;
    insert into demand_due_date_changes (id, demand_id, previous_due_date, new_due_date, reason, changed_by, created_at)
    select gen_random_uuid(), '${DM.empates}', timestamptz '2099-03-10 23:59:59+00' + (i - 1) * interval '1 day', timestamptz '2099-03-10 23:59:59+00' + i * interval '1 day', 'Empate ' || i, '${ACC.adminA}', '2026-12-10 10:00:00+00' from generate_series(1, 5) i;
    update demands set due_date = '2099-03-15 23:59:59+00' where id = '${DM.empates}';`);
  const refTies = events(DM.empates).map((e) => e.id);
  const runs = await Promise.all(Array.from({ length: 4 }, () => call(ACC.adminA, "demand_deadline_history", { demand_id: DM.empates })));
  check("cinco eventos com o mesmo horário: a ordem é a do ID, igual à referência, em todas as leituras", runs.every((r) => JSON.stringify(sc(r).changes.map((c: any) => c.id)) === JSON.stringify(refTies)) && refTies.length === 5);
  note("com horários iguais a ordem do ID não é a ordem em que as mudanças aconteceram; por isso a conferência de encadeamento pode acusar divergência nesse caso artificial.");

  // mudança feita fora da função (como uma edição direta), sem justificativa
  sql(`select set_config('request.jwt.claims', '{"role":"authenticated","sub":"${ACC.coordA}"}', false); update demands set due_date = '2099-07-01' where id = '${DM.tela}'`);
  const screen = sc(await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.tela }));
  check("mudança gravada direto na demanda aparece como reagendamento sem justificativa, com o autor", screen.reschedule_count === 1 && screen.unjustified_count === 1 && screen.changes[0].justified === false && screen.changes[0].reason === null && screen.changes[0].changed_by === ACC.coordA && screen.checks.current_matches_last_event === true);
  sql(`set session_replication_role = replica; update demands set due_date = '2099-08-01 23:59:59+00' where id = '${DM.tela}'`);
  const drift = sc(await call(ACC.adminA, "demand_deadline_history", { demand_id: DM.tela }));
  check("prazo alterado sem evento (gatilho desligado no teste): a conferência acusa e a resposta avisa", drift.checks.current_matches_last_event === false && drift.warnings.some((w: string) => /último evento/.test(w)));
}

out.unshift(`MCP-26 — detalhe, reagendamento e histórico de prazo no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
process.stdout.write(report);
process.exit(failed ? 1 : 0);
