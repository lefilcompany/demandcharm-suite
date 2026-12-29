/**
 * MCP-17 — paginação estável, contra um banco local e isolado (e2e/mcp/paginacao-ambiente.sh).
 *
 * Executa os handlers das fontes (src/lib/mcp, com contrato de saída e trava aplicados como no servidor)
 * sobre uma massa fixa e fictícia, e compara a sequência de IDs lida página a página com a consulta de
 * referência feita direto no banco local. Nada aqui lê ou grava no banco do SoMA+.
 *
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/paginacao.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp17.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
process.env.SOMA_MCP_RELEASED_TOOLS = "";
// O cliente fala com <URL>/rest/v1; a API local responde na raiz.
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp17.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp17.local/rest/v1", API), init);
}) as typeof fetch;

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const USER = U(1), TEAM = U(10), TEAM_L = U(11), TEAM_F = U(12), BOARD = U(20), BOARD2 = U(21), DEMAND = U(30);
const FB = [U(41), U(42), U(43)];
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
const jwt = (sub: string) => {
  const body = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify({ role: "authenticated", sub, exp: Math.floor(Date.now() / 1000) + 3600 }))}`;
  return `${body}.${createHmac("sha256", "segredo-local-de-teste-com-mais-de-32-caracteres").update(body).digest("base64url")}`;
};
const ctxOf = (id: string) => ({ isAuthenticated: () => true, getUserId: () => id, getToken: () => jwt(id), getClientId: () => 'cliente-de-teste', getClaims: () => ({ role: 'authenticated' }) });
const ctx = ctxOf(USER);
const call = async (name: string, input: Record<string, unknown>, c = ctx) => (tools.get(name) as any).handler(input, c);
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
const ids = (q: string) => { const out = sql(q); return out ? out.split("\n") : []; };

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };
const sc = (r: any) => r?.structuredContent ?? {};

// ───────── massa fixa ─────────
const uid = (p: string) => `md5('${p}' || i)::uuid`;
const ts = (mod: number) => `timestamptz '2026-01-01 00:00:00+00' + ((i % ${mod}) * interval '1 hour') + ((i % 3) * interval '1 microsecond')`;
const NAMES = `(array['ação','Zebra','abacaxi','Ábaco','zebra','Relatório (v2), "final"','a,b','100%'])[1 + i % 8]`;
sql(`
set session_replication_role = replica;
truncate demands, demand_time_entries, demand_templates, team_members, profiles, team_performances, team_performance_members, demand_subtasks, services,
  demand_requests, recurring_demands, projects, notifications, notes, demand_interactions, demand_attachments, board_services, boards, board_members,
  demand_share_tokens, mcp17_facts, demand_due_date_changes, demand_assignees;
insert into profiles (id, full_name) select ${uid("p")}, 'Pessoa fictícia ' || i from generate_series(1, 130) i;
insert into boards (id, team_id, name, created_at) values ('${BOARD}', '${TEAM}', 'Quadro fictício', now()), ('${BOARD2}', '${TEAM}', 'Quadro fictício 2', now());
insert into boards (id, team_id, name, created_at) select unnest(array['${FB.join("','")}']::uuid[]), '${TEAM_F}', 'Quadro de prazos', now();
insert into boards (id, team_id, name, created_at) select ${uid("b")}, '${TEAM_L}', 'Quadro ' || i, ${ts(9)} from generate_series(1, 130) i;
-- 1.250 demandas no quadro, só 40 horários de criação distintos (empates), textos com vírgula, aspas e parênteses
insert into demands (id, board_id, team_id, title, description, status_id, priority, archived, created_at, updated_at, due_date)
  select ${uid("d")}, '${BOARD}', '${TEAM}', case when i % 50 = 0 then 'Relatório (v2), "final" \\ ok ' || i else 'Demanda fictícia ' || i end, repeat('Texto fictício. ', 30),
    (array['${U(51)}','${U(52)}']::uuid[])[1 + i % 2], (array['baixa','média','alta','urgente'])[1 + i % 4], i % 10 = 0, ${ts(40)}, now(), null
  from generate_series(1, 1250) i;
insert into demands (id, board_id, team_id, title, description, status_id, priority, archived, created_at)
  select ${uid("e")}, '${BOARD2}', '${TEAM}', 'Outra demanda ' || i, 'Relatório (v2), "final"', '${U(51)}', 'média', false, ${ts(11)} from generate_series(1, 300) i;
insert into demands (id, board_id, team_id, title, archived, created_at) values ('${DEMAND}', '${BOARD2}', '${TEAM}', 'Demanda dos anexos', true, now());
insert into demand_time_entries (id, demand_id, user_id, started_at, duration_seconds, created_at) select ${uid("t")}, '${DEMAND}', (array['${USER}','${U(2)}']::uuid[])[1 + i % 2], ${ts(25)}, 60, now() from generate_series(1, 620) i;
insert into demand_templates (id, team_id, board_id, name, description_template, created_at, updated_at) select ${uid("m")}, '${TEAM}', case when i % 2 = 0 then '${BOARD}'::uuid end, ${NAMES}, repeat('Texto. ', 60), now(), now() from generate_series(1, 130) i;
insert into team_members (id, team_id, user_id, role, joined_at) select ${uid("tm")}, '${TEAM}', ${uid("p")}, 'member', ${ts(6)} from generate_series(1, 130) i;
-- MCP-21: quem consulta precisa participar da equipe (a lista confere o próprio vínculo)
insert into team_members (id, team_id, user_id, role, joined_at) values ('${U(9001)}', '${TEAM}', '${USER}', 'member', '2026-01-01T00:00:00+00:00');
insert into team_performances (id, team_id, name, color, created_at) select ${uid("tp")}, '${TEAM}', ${NAMES}, '#000000', now() from generate_series(1, 130) i;
insert into team_performance_members (performance_id, team_member_id) select ${uid("tp")}, ${uid("tm")} from generate_series(1, 130) i;
insert into demand_subtasks (id, demand_id, title, sort_order, completed, created_at, updated_at) select ${uid("s")}, '${DEMAND}', 'Item ' || i, i % 5, false, now(), now() from generate_series(1, 130) i;
insert into services (id, team_id, name, description, parent_id, is_folder, is_active, estimated_hours, price_cents, sort_order, created_at, updated_at) select ${uid("sv")}, '${TEAM}', ${NAMES}, repeat('Texto. ', 40), case when i % 2 = 0 then '${U(60)}'::uuid end, false, true, 1, 100, i, now(), now() from generate_series(1, 180) i;
insert into demand_requests (id, team_id, title, description, status, priority, created_by, created_at, updated_at, subdemands_plan) select ${uid("r")}, '${TEAM}', 'Solicitação ' || i, repeat('Texto. ', 80), (array['pending','approved','rejected','returned'])[1 + i % 4], 'média', '${USER}', ${ts(13)}, now(), '[]' from generate_series(1, 260) i;
insert into recurring_demands (id, team_id, board_id, title, description, frequency, is_active, next_run_date, start_date, status_id, created_by, created_at, updated_at) select ${uid("rc")}, '${TEAM}', '${BOARD}', ${NAMES}, repeat('Texto. ', 40), 'weekly', i % 3 <> 0, '2027-01-01', '2026-01-01', '${U(51)}', '${USER}', now(), now() from generate_series(1, 130) i;
insert into projects (id, team_id, name, status, color, created_by, created_at, updated_at, integration_key, finance_enabled, is_pro_bono) select ${uid("pj")}, '${TEAM}', ${NAMES}, 'active', '#000000', '${USER}', now(), now(), md5('k' || i)::uuid, false, false from generate_series(1, 130) i;
-- 30 notificações sem data: a coluna aceita nulo e os nulos ficam no fim
insert into notifications (id, user_id, title, message, type, read, created_at) select ${uid("n")}, '${USER}', 'Aviso ' || i, repeat('Texto. ', 50), 'info', i % 2 = 0, case when i % 11 = 0 then null else ${ts(17)} end from generate_series(1, 330) i;
insert into notes (id, team_id, title, content, archived, is_public, created_by, created_at, updated_at) select ${uid("nt")}, '${TEAM}', 'Nota ' || i, repeat('Texto. ', 100), i % 7 = 0, false, '${USER}', now(), ${ts(8)} from generate_series(1, 130) i;
insert into demand_interactions (id, demand_id, user_id, content, interaction_type, channel, metadata, created_at) select ${uid("c")}, '${DEMAND}', ${uid("p")}, 'Mensagem fictícia ' || i, 'comment', 'internal', '{"origem":"teste","detalhe":"valor fictício repetido para ocupar espaço"}', ${ts(19)} from generate_series(1, 130) i;
insert into demand_interactions (id, demand_id, user_id, content, interaction_type, channel, created_at) select ${uid("x")}, '${DEMAND}', ${uid("p")}, 'Mensagem ' || i, 'comment', 'internal', ${ts(19)} from generate_series(1, 130) i;
insert into demand_attachments (id, demand_id, file_name, file_path, file_size, file_type, uploaded_by, created_at) select ${uid("a")}, '${DEMAND}', 'arquivo' || i || '.txt', 'pasta/arquivo' || i, 10, 'text/plain', '${USER}', ${ts(7)} from generate_series(1, 130) i;
insert into board_services (id, board_id, service_id, monthly_limit, created_at) select ${uid("bs")}, '${BOARD}', ${uid("sv")}, 0, ${ts(5)} from generate_series(1, 130) i;
insert into board_members (id, board_id, user_id, role, joined_at) select ${uid("bm")}, '${BOARD}', ${uid("p")}, 'executor', ${ts(4)} from generate_series(1, 130) i;
insert into demand_share_tokens (id, demand_id, token, created_by, created_at, is_active, auto_join_board) select ${uid("st")}, '${DEMAND}', 'segredo-ficticio-' || i, '${USER}', ${ts(3)}, i = 1, false from generate_series(1, 130) i;
-- prazos: 450 vencidas e 260 a vencer em três quadros, com muitas datas repetidas; 20 sem demanda visível
insert into mcp17_facts (id, board_id, stage_name, due_on, days_overdue, due_in_days, is_overdue_now, is_delivered)
  select ${uid("f")}, (array['${FB.join("','")}']::uuid[])[case when i <= 300 then 1 when i <= 420 then 2 else 3 end], 'Fazendo', date '2026-11-01' + (i % 9), 30 - (i % 9), null, true, false from generate_series(1, 450) i;
insert into mcp17_facts (id, board_id, stage_name, due_on, days_overdue, due_in_days, is_overdue_now, is_delivered)
  select ${uid("g")}, (array['${FB.join("','")}']::uuid[])[1 + i % 3], 'A iniciar', date '2026-12-28' + (i % 8), null, i % 8, false, false from generate_series(1, 260) i;
insert into demands (id, board_id, team_id, title, archived, created_at) select f.id, f.board_id, '${TEAM_F}', 'Demanda com prazo', false, now() from mcp17_facts f where f.id not in (select ${uid("f")} from generate_series(1, 20) i);
`);

// ───────── percurso ─────────
type Walk = { ids: string[]; pages: number[]; problems: string[]; totals: unknown[] };
async function walk(tool: string, args: Record<string, unknown>, key: string, limit: number | undefined, opts: { reversed?: boolean; between?: (page: number) => void } = {}): Promise<Walk> {
  const w: Walk = { ids: [], pages: [], problems: [], totals: [] };
  let cursor: string | undefined;
  for (let n = 1; n <= 400; n++) {
    const r = await call(tool, { ...args, ...(limit ? { limit } : {}), ...(cursor ? { cursor } : {}) });
    const s = sc(r);
    if (r.isError) { w.problems.push(`página ${n}: ${s.error_code} ${s.detail}`); break; }
    const rows = [...(s[key] as any[])]; if (opts.reversed) rows.reverse();
    w.ids.push(...rows.map((x) => x.id)); w.pages.push(rows.length); w.totals.push(s.total_count);
    if (s.count !== rows.length || s.returned_count !== rows.length) w.problems.push(`página ${n}: count/returned_count ≠ linhas`);
    if (limit && s.limit !== limit) w.problems.push(`página ${n}: limit devolvido ${s.limit}`);
    if (s.has_more !== (s.next_cursor !== null)) w.problems.push(`página ${n}: has_more e next_cursor não combinam`);
    if (s.has_more && rows.length !== s.limit) w.problems.push(`página ${n}: página intermediária incompleta (${rows.length})`);
    if (s.partial !== false) w.problems.push(`página ${n}: partial`);
    if (!s.has_more) break;
    cursor = s.next_cursor; opts.between?.(n);
  }
  return w;
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const summary = (w: Walk) => `${w.ids.length} IDs, ${new Set(w.ids).size} distintos, ${w.pages.length} página(s) [${w.pages.length > 8 ? `${w.pages.slice(0, 3).join(",")},…,${w.pages.slice(-2).join(",")}` : w.pages.join(",")}]`;

const order = (col: string, asc: boolean) => `order by ${col} ${asc ? "asc" : "desc"} nulls last, id ${asc ? "asc" : "desc"}`;
type Case = { tool: string; args: Record<string, unknown>; key: string; ref: string; limits: Array<number | undefined>; reversed?: boolean; label?: string };
const cases: Case[] = [
  { tool: "list_demands", label: "1.125 ativas, 40 horários distintos", args: { board_id: BOARD }, key: "demands", ref: `select id from demands where board_id='${BOARD}' and not archived ${order("created_at", false)}`, limits: [undefined, 45, 200, 7] },
  { tool: "list_demands", label: "1.250 com arquivadas — página final exata (25 × 50)", args: { board_id: BOARD, include_archived: true }, key: "demands", ref: `select id from demands where board_id='${BOARD}' ${order("created_at", false)}`, limits: [50, 125, 200] },
  { tool: "list_demands", label: "filtro de etapa e prioridade", args: { board_id: BOARD, status_id: U(51), priority: "high" }, key: "demands", ref: `select id from demands where board_id='${BOARD}' and not archived and status_id='${U(51)}' and priority='alta' ${order("created_at", false)}`, limits: [30] },
  { tool: "search_demands", label: "busca na equipe (1.425 resultados)", args: { query: "demanda", team_id: TEAM }, key: "demands", ref: `select id from demands where team_id='${TEAM}' and not archived and (title ilike '%demanda%' or description ilike '%demanda%') ${order("created_at", false)}`, limits: [100, 33] },
  { tool: "search_demands", label: "busca com vírgula, aspas e parênteses", args: { query: '(v2), "final"' }, key: "demands", ref: `select id from demands where not archived and (title ilike '%(v2), "final"%' or description ilike '%(v2), "final"%') ${order("created_at", false)}`, limits: [40] },
  { tool: "list_time_entries", args: { demand_id: DEMAND }, key: "entries", ref: `select id from demand_time_entries where demand_id='${DEMAND}' ${order("started_at", false)}`, limits: [undefined, 500, 31] },
  { tool: "list_time_entries", label: "por pessoa e período", args: { user_id: USER, from: "2026-01-01T05:00:00+00:00", to: "2026-01-01T20:00:00+00:00" }, key: "entries", ref: `select id from demand_time_entries where user_id='${USER}' and started_at >= '2026-01-01T05:00:00+00' and started_at <= '2026-01-01T20:00:00+00' ${order("started_at", false)}`, limits: [20] },
  { tool: "list_templates", args: { team_id: TEAM }, key: "templates", ref: `select id from demand_templates where team_id='${TEAM}' ${order("name", true)}`, limits: [undefined, 13, 130] },
  { tool: "list_templates", label: "por quadro", args: { team_id: TEAM, board_id: BOARD }, key: "templates", ref: `select id from demand_templates where team_id='${TEAM}' and board_id='${BOARD}' ${order("name", true)}`, limits: [10] },
  { tool: "list_team_members", args: { team_id: TEAM }, key: "members", ref: `select id from team_members where team_id='${TEAM}' ${order("joined_at", true)}`, limits: [undefined, 26] },
  { tool: "list_team_positions", args: { team_id: TEAM }, key: "performances", ref: `select id from team_performances where team_id='${TEAM}' ${order("name", true)}`, limits: [undefined, 17] },
  { tool: "list_subtasks", args: { demand_id: DEMAND }, key: "subtasks", ref: `select id from demand_subtasks where demand_id='${DEMAND}' ${order("sort_order", true)}`, limits: [undefined, 10] },
  { tool: "list_services", args: { team_id: TEAM }, key: "services", ref: `select id from services where team_id='${TEAM}' ${order("name", true)}`, limits: [undefined, 60, 9] },
  { tool: "list_services", label: "só a raiz", args: { team_id: TEAM, parent_id: null }, key: "services", ref: `select id from services where team_id='${TEAM}' and parent_id is null ${order("name", true)}`, limits: [15] },
  { tool: "list_demand_requests", args: { team_id: TEAM }, key: "requests", ref: `select id from demand_requests where team_id='${TEAM}' ${order("created_at", false)}`, limits: [undefined, 200, 26] },
  { tool: "list_demand_requests", label: "pendentes", args: { team_id: TEAM, status: "pending" }, key: "requests", ref: `select id from demand_requests where team_id='${TEAM}' and status='pending' ${order("created_at", false)}`, limits: [13] },
  { tool: "list_recurring_demands", args: { team_id: TEAM }, key: "recurring", ref: `select id from recurring_demands where team_id='${TEAM}' ${order("title", true)}`, limits: [undefined, 13] },
  { tool: "list_recurring_demands", label: "só ativas", args: { team_id: TEAM, only_active: true }, key: "recurring", ref: `select id from recurring_demands where team_id='${TEAM}' and is_active ${order("title", true)}`, limits: [11] },
  { tool: "list_projects", args: { team_id: TEAM }, key: "projects", ref: `select id from projects where team_id='${TEAM}' ${order("name", true)}`, limits: [undefined, 13] },
  { tool: "list_notifications", label: "30 sem data (nulos no fim)", args: {}, key: "notifications", ref: `select id from notifications where user_id='${USER}' ${order("created_at", false)}`, limits: [undefined, 30, 7] },
  { tool: "list_notifications", label: "não lidas", args: { only_unread: true }, key: "notifications", ref: `select id from notifications where user_id='${USER}' and not read ${order("created_at", false)}`, limits: [15] },
  { tool: "list_notes", args: { team_id: TEAM }, key: "notes", ref: `select id from notes where team_id='${TEAM}' and not archived ${order("updated_at", false)}`, limits: [undefined, 14] },
  { tool: "list_comments", label: "mais recentes primeiro, cada página em ordem cronológica", args: { demand_id: DEMAND }, key: "comments", reversed: true, ref: `select id from demand_interactions where demand_id='${DEMAND}' ${order("created_at", false)}`, limits: [undefined, 26, 200] },
  { tool: "list_attachments", args: { demand_id: DEMAND }, key: "attachments", ref: `select id from demand_attachments where demand_id='${DEMAND}' ${order("created_at", false)}`, limits: [undefined, 13] },
  { tool: "list_board_services", args: { board_id: BOARD }, key: "services", ref: `select id from board_services where board_id='${BOARD}' ${order("created_at", true)}`, limits: [undefined, 13] },
  { tool: "list_boards", args: { team_id: TEAM_L }, key: "boards", ref: `select id from boards where team_id='${TEAM_L}' ${order("created_at", true)}`, limits: [undefined, 13] },
  { tool: "list_board_members", args: { board_id: BOARD }, key: "members", ref: `select id from board_members where board_id='${BOARD}' ${order("joined_at", true)}`, limits: [undefined, 13] },
  { tool: "list_demand_share_tokens", args: { demand_id: DEMAND }, key: "tokens", ref: `select id from demand_share_tokens where demand_id='${DEMAND}' ${order("created_at", true)}`, limits: [undefined, 13] },
];

section("1. Percurso completo: IDs por página × consulta de referência no banco local");
for (const c of cases) {
  const ref = ids(c.ref);
  for (const limit of c.limits) {
    const w = await walk(c.tool, c.args, c.key, limit, { reversed: c.reversed });
    const pass = same(w.ids, ref) && new Set(w.ids).size === w.ids.length && w.problems.length === 0;
    check(`${c.tool}${c.label ? ` (${c.label})` : ""} | limit ${limit ?? "padrão"} | mesma sequência da referência, sem perda nem repetição`, pass,
      `referência ${ref.length} · lido ${summary(w)}${w.problems.length ? " · " + w.problems.slice(0, 2).join("; ") : ""}`);
  }
}

section("2. Listas de prazo: mesma leitura em três quadros, com datas repetidas");
for (const [tool, key, args, ref] of [
  ["overdue_demands", "overdue", { team_id: TEAM_F }, `select id from mcp17_facts where is_overdue_now ${order("due_on", true)}`],
  ["due_soon_demands", "due_soon", { team_id: TEAM_F }, `select id from mcp17_facts where not is_delivered and due_in_days between 0 and 7 ${order("due_on", true)}`],
  ["overdue_demands", "overdue", { board_id: FB[0] }, `select id from mcp17_facts where is_overdue_now and board_id='${FB[0]}' ${order("due_on", true)}`],
] as Array<[string, string, Record<string, unknown>, string]>) {
  const all = ids(ref);
  const visible = new Set(ids(`select id from demands`));
  const expected = all.filter((id) => visible.has(id));
  for (const limit of [undefined, 200, 37]) {
    const w = await walk(tool, args, key, limit);
    // a página pode vir menor quando o detalhe de uma demanda não está visível; o cursor segue a regra, não o detalhe
    const hard = w.problems.filter((p) => !/incompleta|count\/returned/.test(p));
    check(`${tool} ${"team_id" in args ? "equipe" : "quadro"} | limit ${limit ?? "padrão"} | todas as visíveis, uma vez, na ordem; total_count constante`,
      same(w.ids, expected) && hard.length === 0 && w.totals.every((t) => t === all.length),
      `regra ${all.length} · visíveis ${expected.length} · lido ${summary(w)} · total_count ${[...new Set(w.totals)].join(",")}${hard.length ? " · " + hard[0] : ""}`);
  }
}

section("3. Cursor preso à consulta");
{
  const first = await call("list_demands", { board_id: BOARD, limit: 20 });
  const cursor = sc(first).next_cursor as string;
  const refuse = async (label: string, tool: string, args: Record<string, unknown>, c = ctx) => {
    const r = await call(tool, args, c); const s = sc(r);
    check(label, r.isError === true && s.domain_code === "VALIDATION" && s.retryable === false && !(Object.keys(s).includes("demands")), `${s.domain_code} · ${s.detail}`);
  };
  check("mesmos filtros: o cursor é aceito", !(await call("list_demands", { board_id: BOARD, limit: 20, cursor })).isError);
  check("limit diferente com os mesmos filtros: aceito (o tamanho da página não muda o conjunto)", !(await call("list_demands", { board_id: BOARD, limit: 5, cursor })).isError);
  check("view diferente com os mesmos filtros: aceito (a projeção não muda o conjunto)", !(await call("list_demands", { board_id: BOARD, limit: 5, cursor, view: "summary" })).isError);
  await refuse("filtro acrescentado (priority): recusado", "list_demands", { board_id: BOARD, priority: "high", cursor });
  await refuse("filtro trocado (include_archived): recusado", "list_demands", { board_id: BOARD, include_archived: true, cursor });
  await refuse("outro quadro: recusado", "list_demands", { board_id: BOARD2, cursor });
  await refuse("outra ferramenta: recusado", "search_demands", { query: "demanda", cursor });
  await refuse("outra conta: recusado", "list_demands", { board_id: BOARD, cursor }, ctxOf(U(2)));
  await refuse("cursor adulterado: recusado", "list_demands", { board_id: BOARD, cursor: cursor.slice(0, -4) + "AAAA" });
  await refuse("texto qualquer no lugar do cursor: recusado", "list_demands", { board_id: BOARD, cursor: "não-é-cursor" });
  const od = await call("overdue_demands", { team_id: TEAM_F, limit: 10 });
  await refuse("lista de prazo: janela diferente invalida o cursor", "due_soon_demands", { team_id: TEAM_F, cursor: sc(od).next_cursor });
  const ds = await call("due_soon_demands", { team_id: TEAM_F, limit: 10 });
  await refuse("lista de prazo: window_days diferente invalida o cursor", "due_soon_demands", { team_id: TEAM_F, window_days: 3, cursor: sc(ds).next_cursor });
  await refuse("lista de prazo: fuso diferente invalida o cursor", "due_soon_demands", { team_id: TEAM_F, timezone: "America/Sao_Paulo", cursor: sc(ds).next_cursor });
}

section("4. Mudanças no meio da leitura");
{
  const args = { board_id: BOARD, include_archived: true };
  const before = ids(`select id from demands where board_id='${BOARD}' ${order("created_at", false)}`);
  let removedUnread: string[] = [];
  const w = await walk("list_demands", args, "demands", 100, {
    between: (n) => {
      if (n !== 3) return;
      // depois da 3ª página: 5 novas no topo, 4 novas no trecho ainda não lido, 2 já lidas apagadas, 3 não lidas apagadas
      removedUnread = before.slice(700, 703);
      sql(`insert into demands (id, board_id, team_id, title, archived, created_at) select md5('novo' || i)::uuid, '${BOARD}', '${TEAM}', 'Nova ' || i, false, timestamptz '2026-06-01' + i * interval '1 second' from generate_series(1, 5) i;
           insert into demands (id, board_id, team_id, title, archived, created_at) select md5('meio' || i)::uuid, '${BOARD}', '${TEAM}', 'Meio ' || i, false, timestamptz '2026-01-01 03:00:00+00' from generate_series(1, 4) i;
           delete from demands where id in ('${before[10]}', '${before[150]}', '${removedUnread.join("','")}');`);
    },
  });
  const middle = ids(`select id from demands where title like 'Meio %'`);
  const top = ids(`select id from demands where title like 'Nova %'`);
  const survivors = before.filter((id) => !removedUnread.includes(id));
  check("nenhuma demanda repetida", new Set(w.ids).size === w.ids.length, summary(w));
  check("toda demanda que existia do começo ao fim aparece uma vez", survivors.every((id) => w.ids.includes(id)), `${survivors.length} permanentes`);
  check("as apagadas antes de serem lidas não aparecem; as criadas no trecho não lido aparecem", removedUnread.every((id) => !w.ids.includes(id)) && middle.every((id) => w.ids.includes(id)), `${removedUnread.length} apagadas · ${middle.length} criadas no trecho`);
  check("as criadas acima da posição já lida não deslocam as páginas seguintes (aparecem numa nova leitura)", top.every((id) => !w.ids.includes(id)), `${top.length} novas no topo`);
  sql(`delete from demands where title like 'Nova %' or title like 'Meio %'`);
}

section("5. Total só quando confiável");
{
  const n = Number(sql(`select count(*) from demands where board_id='${BOARD}' and not archived`));
  const plain = sc(await call("list_demands", { board_id: BOARD, limit: 10 }));
  const withTotal = sc(await call("list_demands", { board_id: BOARD, limit: 10, include_total: true }));
  const next = sc(await call("list_demands", { board_id: BOARD, limit: 10, include_total: true, cursor: withTotal.next_cursor }));
  check("sem include_total a resposta não traz total_count", !("total_count" in plain));
  check("include_total na primeira página = contagem do banco", withTotal.total_count === n, `${withTotal.total_count} × ${n}`);
  check("na continuação o total não é repetido (a contagem ali cobriria só o restante)", !("total_count" in next) && next.count === 10);
  check("count e returned_count são o tamanho da página, nunca o total", plain.count === 10 && plain.returned_count === 10 && withTotal.count === 10);
}

section("6. Cliente anterior ao cursor (sem cursor, sem view, sem include_total)");
{
  const old = sc(await call("list_demands", { board_id: BOARD }));
  const cols = "id, title, description, status_id, board_id, team_id, due_date, original_due_date, priority, board_sequence_number, service_id, parent_demand_id, is_overdue, archived, delivered_at, created_by, created_at, updated_at".split(", ");
  const ref = ids(`select id from demands where board_id='${BOARD}' and not archived ${order("created_at", false)} limit 50`);
  check("list_demands sem argumentos novos: mesmas 50 linhas do topo, com `demands` e `count`", old.count === 50 && same(old.demands.map((d: any) => d.id), ref));
  // MCP-25: a linha completa ganhou responsible_id; os 18 campos de antes continuam todos lá.
  check("as linhas trazem os mesmos campos de antes (projeção completa por padrão) e, desde a MCP-25, responsible_id", same(Object.keys(old.demands[0]).sort(), [...cols, "responsible_id"].sort()));
  check("a resposta avisa que há mais itens e como continuar", old.has_more === true && typeof old.next_cursor === "string" && old.warnings.some((x: string) => /next_cursor/.test(x)));
  const lim = sc(await call("list_demands", { board_id: BOARD, limit: 200 }));
  check("limit continua valendo como tamanho da página (200)", lim.count === 200 && lim.limit === 200);
  const small = sc(await call("list_projects", { team_id: TEAM }));
  check("lista antes sem limite, com 130 itens: vem inteira, sem aviso", small.count === 130 && small.has_more === false && small.next_cursor === null && small.warnings.length === 0);
  const big = sc(await call("list_services", { team_id: TEAM, limit: 200 }));
  check("lista antes sem limite, com 180 itens: vem inteira no padrão de 200", big.count === 180 && big.has_more === false);
}

section("7. Tamanho da resposta em bytes (primeira página, tamanho padrão)");
{
  const size = (o: unknown) => Buffer.byteLength(JSON.stringify(o));
  const PAGING = ["returned_count", "limit", "has_more", "next_cursor"];
  for (const [tool, args, key] of [
    ["list_demands", { board_id: BOARD }, "demands"], ["search_demands", { query: "demanda", team_id: TEAM }, "demands"],
    ["list_demand_requests", { team_id: TEAM }, "requests"], ["list_notifications", {}, "notifications"],
    ["list_templates", { team_id: TEAM }, "templates"], ["list_recurring_demands", { team_id: TEAM }, "recurring"],
    ["list_projects", { team_id: TEAM }, "projects"], ["list_services", { team_id: TEAM }, "services"], ["list_comments", { demand_id: DEMAND }, "comments"],
  ] as Array<[string, Record<string, unknown>, string]>) {
    // MCP-24: a completa é pedida por nome — list_services passou a ser resumida por padrão.
    const full = sc(await call(tool, { ...args, view: "full" })); const compact = sc(await call(tool, { ...args, view: "summary" }));
    const before = Object.fromEntries(Object.entries(full).filter(([k]) => !PAGING.includes(k)));
    const a = size(before), b = size(full), c = size(compact);
    check(`${tool} | ${full[key].length} linhas | resumida menor que a completa, com os mesmos IDs`,
      c < b && same(full[key].map((x: any) => x.id), compact[key].map((x: any) => x.id)),
      `antes ${a} B · agora completa ${b} B · agora resumida ${c} B (${Math.round((1 - c / a) * 100)}% menor)`);
  }
}

section("8. Segredos e estado fora das listas");
{
  const tokens = await call("list_demand_share_tokens", { demand_id: DEMAND, limit: 130 });
  check("lista de links: nenhuma linha traz o segredo, em nenhuma página", !/segredo-ficticio/.test(JSON.stringify(tokens)) && sc(tokens).count === 130);
}

out.unshift(`MCP-17 — paginação no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const text = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], text);
console.log(text);
process.exit(failed ? 1 : 0);
