/**
 * MCP-30 — canais de comentários, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas e as regras de acesso de demand_interactions copiadas do SoMA+
 * (fixtures/comentarios-apoio.sql), mais um registro de cada gravação na tabela, só de teste, para contar
 * eventos. Os handlers das fontes rodam como no servidor (trava, identidade, permissão, confirmação e
 * contrato), com a sessão de contas fictícias. As linhas "banco" repetem, pela API de dados local e na mesma
 * sessão, o que o banco entrega sozinho. Nada aqui toca o banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql e2e/mcp/fixtures/demandas-apoio.sql \
 *     docs/mcp/sql/MCP-14-isolamento-do-resumo.sql docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql \
 *     docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql e2e/mcp/fixtures/historico-apoio.sql \
 *     docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql e2e/mcp/fixtures/transicoes-apoio.sql \
 *     e2e/mcp/fixtures/subtarefas-apoio.sql e2e/mcp/fixtures/comentarios-apoio.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/comentarios.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp30.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres";
delete process.env.SOMA_MCP_RELEASED_TOOLS; delete process.env.SOMA_MCP_SUSPENDED_TOOLS;
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp30.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp30.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) if (!process.env.MCP30_DEBUG) console[m] = () => {};

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const b64 = (s: string) => Buffer.from(s).toString("base64url");
/** Uma sessão por conta durante o roteiro: o código de confirmação é preso à sessão, então a credencial não pode mudar entre as duas chamadas. */
const sessions = new Map<string, string>();
const jwt = (sub: string) => {
  if (!sessions.has(sub)) {
    const body = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify({ role: "authenticated", sub, exp: Math.floor(Date.now() / 1000) + 3600 }))}`;
    sessions.set(sub, `${body}.${createHmac("sha256", "segredo-local-de-teste-com-mais-de-32-caracteres").update(body).digest("base64url")}`);
  }
  return sessions.get(sub)!;
};
const ctxOf = (id: string) => ({ isAuthenticated: () => true, getUserId: () => id, getToken: () => jwt(id), getClientId: () => "cliente-de-teste", getClaims: () => ({ role: "authenticated", sub: id }) });
const call = async (user: string, name: string, input: Record<string, unknown>) => {
  try { return await (tools.get(name) as any).handler(input, ctxOf(user)); }
  catch (e: any) { return { isError: true, structuredContent: { domain_code: "EXCECAO", detail: String(e?.message ?? e) } }; }
};
const sc = (r: any) => r?.structuredContent ?? {};
const code = (r: any) => (r?.isError ? sc(r).domain_code : "OK");
/** Ação sensível: a primeira chamada devolve o código; a segunda executa com ele. */
const tokenFor = async (user: string, name: string, input: Record<string, unknown>) => sc(await call(user, name, input)).confirmation?.token as string | undefined;
const confirmed = async (user: string, name: string, input: Record<string, unknown>) => {
  const first = await call(user, name, input);
  if (code(first) !== "CONFIRMATION_REQUIRED") return first;
  return call(user, name, { ...input, confirmation_token: sc(first).confirmation.token });
};
const direct = (user: string) => createClient("http://mcp30.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

const ACC = { adminA: U(1), coordA: U(2), agenteA: U(3), solicitanteA: U(4), agente2: U(8), soZ: U(9), adminB: U(10) };
const NAME: Record<string, string> = { [ACC.adminA]: "administradora", [ACC.coordA]: "coordenador", [ACC.agenteA]: "agente", [ACC.solicitanteA]: "solicitante", [ACC.soZ]: "equipe, fora do quadro", [ACC.adminB]: "outra equipe" };
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_Y = U(202), BOARD_Z = U(203);
const ST = { iniciar: U(301), triagem: U(306) };
const D = (n: number) => U(100000 + n);
const DM = { conversa: D(1), publicar: D(2), semAcesso: D(3), lixeira: D(4), excluir: D(5), y: D(7), inexistente: D(99) };
const I = (n: number) => U(300000 + n);

const count = (q: string) => Number(sql(`select count(*) from ${q}`));
const nEvents = (where = "true") => count(`mcp30_eventos where ${where}`);
const ids = (q: string) => sql(q).split("\n").filter(Boolean);
const state = () => sql(`select md5(coalesce(string_agg(i::text, '|' order by id), '')) from demand_interactions i`) + ` · ${count("demand_interactions")} registros · ${nEvents()} gravações`;
const eventsState = () => sql(`select md5(coalesce(string_agg(i::text, '|' order by id), '')) from demand_interactions i where interaction_type <> 'comment'`);

// ───────────────────────────────────────────────────────────────── massa
const TYPE = (n: number) => (n % 5 === 0 ? "status_change" : n % 7 === 0 ? "adjustment_request" : n % 11 === 0 ? "assignment" : "comment");
const N = 61;
sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, board_statuses, demand_statuses, demands, demand_assignees, demand_interactions, demand_attachments, mcp_idempotency_keys, mcp30_eventos cascade;
insert into profiles (id, full_name) select u, 'Pessoa fictícia ' || row_number() over () from unnest(array[${Object.values(ACC).map((u) => `'${u}'`).join(",")}]::uuid[]) u;
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'CODIGO-FICTICIO-A', '${ACC.adminA}'), ('${TEAM_B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B', '${ACC.adminB}');
insert into team_members (team_id, user_id, role) values
  ('${TEAM_A}','${ACC.adminA}','executor'), ('${TEAM_A}','${ACC.coordA}','executor'), ('${TEAM_A}','${ACC.agenteA}','executor'), ('${TEAM_A}','${ACC.solicitanteA}','requester'),
  ('${TEAM_A}','${ACC.agente2}','executor'), ('${TEAM_A}','${ACC.soZ}','executor'), ('${TEAM_B}','${ACC.adminB}','admin');
insert into boards (id, team_id, name, created_by) values ('${BOARD_X}', '${TEAM_A}', 'Quadro X', '${ACC.adminA}'), ('${BOARD_Z}', '${TEAM_A}', 'Quadro Z', '${ACC.adminA}'), ('${BOARD_Y}', '${TEAM_B}', 'Quadro Y', '${ACC.adminB}');
insert into board_members (board_id, user_id, role) values
  ('${BOARD_X}','${ACC.adminA}','admin'), ('${BOARD_X}','${ACC.coordA}','moderator'), ('${BOARD_X}','${ACC.agenteA}','executor'), ('${BOARD_X}','${ACC.agente2}','executor'), ('${BOARD_X}','${ACC.solicitanteA}','requester'),
  ('${BOARD_Z}','${ACC.adminA}','admin'), ('${BOARD_Z}','${ACC.soZ}','executor'), ('${BOARD_Y}','${ACC.adminB}','admin');
insert into demand_statuses (id, name, color) values ('${ST.iniciar}', 'A Iniciar', '#111111'), ('${ST.triagem}', 'Triagem', '#666666');
insert into board_statuses (id, board_id, status_id, position, is_active, visible_to_roles) values
  (gen_random_uuid(), '${BOARD_X}', '${ST.iniciar}', 1, true, null), (gen_random_uuid(), '${BOARD_Z}', '${ST.triagem}', 1, true, null), (gen_random_uuid(), '${BOARD_Y}', '${ST.iniciar}', 1, true, null);
insert into demands (id, title, team_id, board_id, status_id, priority, created_by, created_at, board_sequence_number, is_overdue)
  select id, 'Demanda fictícia ' || n, '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'média', '${ACC.solicitanteA}', '2026-12-01 10:00:00+00', n, false
  from unnest(array[${[DM.conversa, DM.publicar, DM.semAcesso, DM.lixeira, DM.excluir].map((d) => `'${d}'`).join(",")}]::uuid[]) with ordinality as t(id, n);
update demands set created_by = '${ACC.adminA}' where id = '${DM.semAcesso}';
update demands set archived = true, archived_at = '2026-12-10 09:00:00+00', trash_expires_at = '2027-01-09 09:00:00+00' where id = '${DM.lixeira}';
insert into demands (id, title, team_id, board_id, status_id, priority, created_by, created_at, board_sequence_number, is_overdue) values
  ('${DM.y}', 'Demanda da outra equipe', '${TEAM_B}', '${BOARD_Y}', '${ST.iniciar}', 'média', '${ACC.adminB}', '2026-12-01 10:00:00+00', 1, false);
-- conversa: ${N} registros, canais alternados, quatro tipos, e grupos de três com o MESMO horário (empates)
insert into demand_interactions (id, demand_id, user_id, interaction_type, content, channel, metadata, created_at)
  select ('00000000-0000-4000-8000-' || lpad((300000 + n)::text, 12, '0'))::uuid, '${DM.conversa}',
    (array['${ACC.adminA}','${ACC.agenteA}','${ACC.solicitanteA}']::uuid[])[case when n % 2 = 0 then 1 + n % 2 else 1 + n % 3 end],
    case when n % 5 = 0 then 'status_change' when n % 7 = 0 then 'adjustment_request' when n % 11 = 0 then 'assignment' else 'comment' end,
    case when n % 2 = 0 then 'SEGREDO-INTERNO ' else 'geral ' end || n, case when n % 2 = 0 then 'internal' else 'general' end, null,
    timestamptz '2026-12-02 10:00:00+00' + make_interval(mins => n / 3)
  from generate_series(1, ${N}) n;
insert into demand_interactions (id, demand_id, user_id, interaction_type, content, channel, created_at) values
  ('${I(901)}', '${DM.semAcesso}', '${ACC.adminA}', 'comment', 'geral da demanda que o solicitante não pediu', 'general', '2026-12-03 10:00:00+00'),
  ('${I(902)}', '${DM.y}', '${ACC.adminB}', 'comment', 'geral da outra equipe', 'general', '2026-12-03 10:00:00+00'),
  ('${I(911)}', '${DM.excluir}', '${ACC.adminA}', 'comment', 'comentário da administradora', 'general', '2026-12-03 10:00:00+00'),
  ('${I(912)}', '${DM.excluir}', '${ACC.adminA}', 'status_change', 'etapa alterada pela administradora', 'general', '2026-12-03 10:01:00+00'),
  ('${I(913)}', '${DM.excluir}', '${ACC.agenteA}', 'comment', 'SEGREDO-INTERNO do agente, com arquivo', 'internal', '2026-12-03 10:02:00+00'),
  ('${I(914)}', '${DM.excluir}', '${ACC.agenteA}', 'adjustment_request', 'pedido de ajuste do agente', 'internal', '2026-12-03 10:03:00+00'),
  ('${I(915)}', '${DM.excluir}', '${ACC.solicitanteA}', 'comment', 'comentário do solicitante', 'general', '2026-12-03 10:04:00+00'),
  ('${I(916)}', '${DM.excluir}', '${ACC.agenteA}', 'comment', 'segundo comentário do agente', 'general', '2026-12-03 10:05:00+00'),
  ('${I(917)}', '${DM.excluir}', '${ACC.agenteA}', 'comment', 'terceiro comentário do agente', 'general', '2026-12-03 10:06:00+00');
insert into demand_attachments (id, demand_id, file_name, file_path, uploaded_by, created_at, interaction_id) values
  (gen_random_uuid(), '${DM.excluir}', 'arquivo-ficticio.pdf', 'pasta/arquivo-ficticio.pdf', '${ACC.agenteA}', now(), '${I(913)}');
truncate mcp30_eventos;
`);
note(`massa: ${count("demand_interactions")} registros (${count("demand_interactions where interaction_type = 'comment'")} comentários, ${count("demand_interactions where interaction_type <> 'comment'")} eventos); conversa principal com ${N} registros, ${count(`(select created_at from demand_interactions where demand_id = '${DM.conversa}' group by 1 having count(*) > 1) t`)} horários repetidos`);

/** Lê todas as páginas de list_comments e devolve os IDs em ordem cronológica global. */
const readAll = async (user: string, args: Record<string, unknown>, limit: number) => {
  const pages: string[][] = []; let cursor: string | undefined; let total: number | undefined; let bytes = 0; let first: any;
  for (let guard = 0; guard < 200; guard++) {
    const r = await call(user, "list_comments", { ...args, limit, ...(cursor ? { cursor } : { include_total: true }) });
    if (code(r) !== "OK") return { code: code(r), pages, ids: [] as string[], total, bytes, first: sc(r) };
    const s = sc(r); first ??= s; if (s.total_count !== undefined) total = s.total_count;
    bytes += JSON.stringify(s).length;
    pages.push(s.comments.map((c: any) => c.id));
    if (!s.has_more) break;
    cursor = s.next_cursor;
  }
  // a primeira página é a mais recente: a ordem cronológica global é a das páginas de trás para a frente
  return { code: "OK", pages, ids: [...pages].reverse().flat(), total, bytes, first };
};
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const reference = (demand: string, where: string) => ids(`select id from demand_interactions where demand_id = '${demand}' and ${where} order by created_at asc, id asc`);

// ───────────────────────────────────────────────────────────────── A. matriz
section("A. list_comments — matriz de canais por papel (conversa com 30 registros internos e 31 gerais)");
{
  const INTERNAL = ["admin", "moderator", "executor"];
  const roleOf = (u: string) => sql(`select coalesce((select role::text from board_members where board_id = '${BOARD_X}' and user_id = '${u}'), '')`);
  out.push("papel | pedido | MCP: resposta · registros · total contado | banco (API de dados, mesma sessão): registros | interno no retorno");
  for (const user of [ACC.adminA, ACC.coordA, ACC.agenteA, ACC.solicitanteA, ACC.soZ, ACC.adminB]) {
    const role = roleOf(user); const internalOk = INTERNAL.includes(role);
    for (const asked of [undefined, "general", "internal"] as const) {
      const r = await readAll(user, { demand_id: DM.conversa, ...(asked ? { channel: asked } : {}) }, 200);
      let q = direct(user).from("demand_interactions").select("id, channel").eq("demand_id", DM.conversa).order("created_at").order("id");
      if (asked) q = q.eq("channel", asked);
      const db = await q;
      const dbIds = (db.data ?? []).map((x: any) => x.id);
      const leaked = JSON.stringify(r.first ?? {}).includes("SEGREDO-INTERNO");
      out.push(`${NAME[user]} | ${asked ?? "todos os que alcança"} | ${r.code} · ${r.ids.length} · ${r.total ?? "—"} | ${db.error ? "erro" : dbIds.length} | ${leaked ? "SIM" : "não"}`);
      const visible = role !== "";
      if (!visible) {
        check(`${NAME[user]} · ${asked ?? "todos"}: sem acesso à demanda, nada é lido e nada é contado`, r.code === "NOT_FOUND" && r.total === undefined && dbIds.length === 0 && !leaked);
      } else if (asked === "internal" && !internalOk) {
        check(`${NAME[user]} · interno: recusado sem conteúdo nem contagem; o banco também não entrega linha`, r.code === "PERMISSION_DENIED" && r.total === undefined && !leaked && dbIds.length === 0 && r.first.total_count === undefined);
      } else {
        const where = asked ? `channel = '${asked}'` : internalOk ? "true" : "channel = 'general'";
        const ref = reference(DM.conversa, where);
        check(`${NAME[user]} · ${asked ?? "todos"}: os mesmos registros do banco na mesma sessão, na mesma ordem, e o total contado é o dos canais que a conta lê`,
          r.code === "OK" && same(r.ids, ref) && same(r.ids, dbIds) && r.total === ref.length && leaked === (internalOk && asked !== "general"), `${r.ids.length} de ${ref.length}`);
      }
    }
  }
  const req = sc(await call(ACC.solicitanteA, "list_comments", { demand_id: DM.conversa, include_total: true }));
  check("solicitante: a resposta declara os canais lidos (só Geral) e que não há acesso ao interno",
    req.channels?.internal_access === false && same(req.channels?.included ?? [], ["general"]) && req.comments.every((c: any) => c.channel === "general") && req.total_count === 31, JSON.stringify(req.channels));
  const reqEvents = sc(await call(ACC.solicitanteA, "list_comments", { demand_id: DM.conversa, kind: "events", include_total: true }));
  check("solicitante: nem a contagem de eventos inclui o canal interno",
    reqEvents.total_count === count(`demand_interactions where demand_id = '${DM.conversa}' and channel = 'general' and interaction_type <> 'comment'`) && reqEvents.comments.every((c: any) => c.channel === "general" && c.kind === "event"), `eventos gerais: ${reqEvents.total_count}`);
  const other = await call(ACC.solicitanteA, "list_comments", { demand_id: DM.semAcesso, include_total: true });
  check("solicitante em demanda que não pediu: NOT_FOUND, sem contagem", code(other) === "NOT_FOUND" && sc(other).total_count === undefined);
  const kr = await call(ACC.agenteA, "list_comments", { demand_id: DM.conversa, limit: 200 });
  if (code(kr) !== "OK") { process.stdout.write(out.join("\n") + "\n" + JSON.stringify(sc(kr)).slice(0, 600) + "\n"); process.exit(1); }
  const kinds = sc(kr);
  check("cada registro sai marcado: comentário (tipo comment) ou evento (os outros tipos)",
    kinds.comments.length === N && kinds.comments.every((c: any) => (c.interaction_type === "comment") === (c.kind === "comment")) && kinds.untrusted_content === true,
    `comentários: ${kinds.comments.filter((c: any) => c.kind === "comment").length} · eventos: ${kinds.comments.filter((c: any) => c.kind === "event").length}`);
  for (const [kind, where] of [["comments", "interaction_type = 'comment'"], ["events", "interaction_type <> 'comment'"]] as const) {
    const r = await readAll(ACC.agenteA, { demand_id: DM.conversa, kind }, 200);
    check(`kind: "${kind}" devolve só esse grupo, com o total dele`, same(r.ids, reference(DM.conversa, where)) && r.total === r.ids.length, `${r.ids.length}`);
  }
  const full = JSON.stringify(sc(await call(ACC.agenteA, "list_comments", { demand_id: DM.conversa, limit: 200 }))).length;
  const short = JSON.stringify(sc(await call(ACC.agenteA, "list_comments", { demand_id: DM.conversa, limit: 200, view: "summary" }))).length;
  note(`tamanho com ${N} registros: ${full} caracteres (completo) · ${short} (modo curto)`);
}

// ───────────────────────────────────────────────────────────────── B. páginas
section("B. list_comments — ordem cronológica entre páginas, com horários repetidos");
{
  const cases: Array<[string, string, Record<string, unknown>, string, number]> = [
    ["agente, todos os canais, páginas de 7", ACC.agenteA, {}, "true", 7],
    ["agente, todos os canais, páginas de 2 (menores que um grupo de mesmo horário)", ACC.agenteA, {}, "true", 2],
    ["solicitante (só Geral), páginas de 4", ACC.solicitanteA, {}, "channel = 'general'", 4],
    ["coordenador, canal interno, páginas de 5", ACC.coordA, { channel: "internal" }, "channel = 'internal'", 5],
    ["administradora, só comentários, páginas de 3", ACC.adminA, { kind: "comments" }, "interaction_type = 'comment'", 3],
    ["agente, só eventos do canal Geral, páginas de 1", ACC.agenteA, { kind: "events", channel: "general" }, "interaction_type <> 'comment' and channel = 'general'", 1],
  ];
  for (const [label, user, args, where, limit] of cases) {
    const r = await readAll(user, { demand_id: DM.conversa, ...args }, limit);
    const ref = reference(DM.conversa, where);
    const pos = new Map(ref.map((id, i) => [id, i]));
    const eachPageAscending = r.pages.every((p) => p.every((id, i) => i === 0 || pos.get(p[i - 1])! < pos.get(id)!));
    const newerFirst = r.pages.every((p, i) => i === 0 || p.length === 0 || pos.get(p[p.length - 1])! < pos.get(r.pages[i - 1][0])!);
    check(`${label}: a união das páginas é a conversa inteira, sem repetir nem pular, em ordem cronológica`,
      r.code === "OK" && same(r.ids, ref) && new Set(r.ids).size === ref.length && eachPageAscending && newerFirst && r.total === ref.length, `${r.pages.length} páginas · ${r.ids.length} de ${ref.length}`);
  }
  // mensagem nova entre as páginas: as antigas continuam saindo uma vez só
  const p1 = sc(await call(ACC.agenteA, "list_comments", { demand_id: DM.conversa, limit: 10 }));
  sql(`insert into demand_interactions (id, demand_id, user_id, interaction_type, content, channel, created_at) values ('${I(800)}', '${DM.conversa}', '${ACC.adminA}', 'comment', 'geral chegou entre as páginas', 'general', now())`);
  const rest: string[] = []; let cursor = p1.next_cursor as string | null;
  while (cursor) { const s = sc(await call(ACC.agenteA, "list_comments", { demand_id: DM.conversa, limit: 10, cursor })); rest.unshift(...s.comments.map((c: any) => c.id)); cursor = s.next_cursor; }
  const seen = [...rest, ...p1.comments.map((c: any) => c.id)];
  check("mensagem publicada entre duas páginas: as anteriores saem uma vez só, na ordem; a nova aparece em uma nova leitura",
    same(seen, reference(DM.conversa, `id <> '${I(800)}'`)) && sc(await call(ACC.agenteA, "list_comments", { demand_id: DM.conversa, limit: 1 })).comments[0].id === I(800));
  const stolen = await call(ACC.solicitanteA, "list_comments", { demand_id: DM.conversa, limit: 10, cursor: p1.next_cursor });
  check("o cursor de uma conta com canal interno não serve para o solicitante continuar a leitura", code(stolen) === "VALIDATION" && !JSON.stringify(sc(stolen)).includes("SEGREDO-INTERNO"));
  sql(`delete from demand_interactions where id = '${I(800)}'; truncate mcp30_eventos;`);
}

// ───────────────────────────────────────────────────────────────── C. publicar
section("C. post_comment — destino, audiência e texto na confirmação; uma intenção, um comentário");
{
  const app = direct(ACC.agenteA);
  const twice = [await app.from("demand_interactions").insert({ demand_id: DM.publicar, user_id: ACC.agenteA, interaction_type: "comment", content: "direto repetido", channel: "general" }).select("id"),
    await app.from("demand_interactions").insert({ demand_id: DM.publicar, user_id: ACC.agenteA, interaction_type: "comment", content: "direto repetido", channel: "general" }).select("id")];
  out.push(`banco | a mesma publicação enviada duas vezes pela API de dados: ${count(`demand_interactions where content = 'direto repetido'`)} comentários`);
  check("o risco de referência existe no banco: repetir a gravação duplica a mensagem", twice.every((t) => !t.error) && count(`demand_interactions where content = 'direto repetido'`) === 2);
  sql(`delete from demand_interactions where content = 'direto repetido'; truncate mcp30_eventos;`);

  const args = { demand_id: DM.publicar, content: "  Orçamento fictício aprovado  ", channel: "internal" };
  const before = state();
  const first = await call(ACC.agenteA, "post_comment", args);
  const c = sc(first).confirmation;
  check("a primeira chamada não grava e mostra o destino (demanda e quadro), o canal, quem lê e o texto exato",
    code(first) === "CONFIRMATION_REQUIRED" && state() === before && c?.target?.id === DM.publicar && c?.target?.label === "Demanda fictícia 2"
    && c?.details?.destination?.board_id === BOARD_X && c?.details?.channel === "internal" && c?.details?.content === "Orçamento fictício aprovado"
    && /Só administradores, coordenadores e agentes/.test(c?.details?.audience ?? "") && /canal Interno/.test(c?.reach ?? "") && (c?.reach ?? "").includes("Orçamento fictício aprovado"));
  out.push("evidência | pedido de confirmação (post_comment), sem o código:", JSON.stringify({ ...c, token: "(oculto)" }, null, 1));

  const done = await call(ACC.agenteA, "post_comment", { ...args, confirmation_token: c.token });
  const made = sc(done).comment;
  const stored = JSON.parse(sql(`select coalesce((select row_to_json(i) from demand_interactions i where id = '${made?.id}'), 'null'::json)`));
  check("confirmada, cria um comentário: tipo comment, canal pedido, autoria da conta, texto sem espaços nas pontas",
    code(done) === "OK" && stored?.interaction_type === "comment" && stored?.channel === "internal" && stored?.user_id === ACC.agenteA && stored?.content === "Orçamento fictício aprovado"
    && stored?.demand_id === DM.publicar && sc(done).channel === "internal" && sc(done).intent === "confirmation" && sc(done).idempotency.replayed === false);
  const again = await call(ACC.agenteA, "post_comment", { ...args, confirmation_token: c.token });
  const burst = await Promise.all(Array.from({ length: 8 }, () => call(ACC.agenteA, "post_comment", { ...args, confirmation_token: c.token })));
  check("repetir a intenção confirmada (1 vez + 8 simultâneas) devolve o mesmo comentário: um registro, uma gravação",
    [again, ...burst].every((r) => code(r) === "OK" && sc(r).comment.id === made.id && sc(r).idempotency.replayed === true)
    && count(`demand_interactions where demand_id = '${DM.publicar}'`) === 1 && nEvents() === 1, `comentários: ${count(`demand_interactions where demand_id = '${DM.publicar}'`)} · gravações: ${nEvents()}`);
  out.push("evidência | resposta da repetição (post_comment):", JSON.stringify({ success: sc(again).success, comment_id: sc(again).comment.id, channel: sc(again).channel, audience: sc(again).audience, intent: sc(again).intent, idempotency: { ...sc(again).idempotency, key: "(oculta)" } }, null, 1));

  const t2 = sc(await call(ACC.agente2, "post_comment", { demand_id: DM.publicar, content: "Primeiras simultâneas" })).confirmation.token;
  const fresh = await Promise.all(Array.from({ length: 8 }, () => call(ACC.agente2, "post_comment", { demand_id: DM.publicar, content: "Primeiras simultâneas", confirmation_token: t2 })));
  check("8 primeiras chamadas simultâneas com a mesma confirmação: um comentário só, todas com o mesmo ID, no canal Geral declarado como padrão",
    fresh.every((r) => code(r) === "OK") && new Set(fresh.map((r) => sc(r).comment.id)).size === 1 && count(`demand_interactions where content = 'Primeiras simultâneas'`) === 1 && sc(fresh[0]).channel === "general",
    `novas: ${fresh.filter((r) => !sc(r).idempotency.replayed).length} · repetições: ${fresh.filter((r) => sc(r).idempotency.replayed).length}`);

  const s1 = state();
  const changes: Array<[string, string, Record<string, unknown>]> = [
    ["outro texto", ACC.agenteA, { ...args, content: "Outro texto" }],
    ["outro canal", ACC.agenteA, { ...args, channel: "general" }],
    ["outra demanda", ACC.agenteA, { ...args, demand_id: DM.conversa }],
    ["outra conta", ACC.agente2, args],
  ];
  for (const [label, user, a] of changes) {
    const r = await call(user, "post_comment", { ...a, confirmation_token: c.token });
    check(`a confirmação não vale para ${label}: novo pedido de confirmação, nada publicado`, code(r) === "CONFIRMATION_REQUIRED" && state() === s1);
  }

  const keyed = { demand_id: DM.publicar, content: "Com chave", idempotency_key: "mcp30-publicar-0001" };
  const k1 = await confirmed(ACC.agenteA, "post_comment", keyed);
  const k2 = await confirmed(ACC.agenteA, "post_comment", keyed);
  const k3 = await confirmed(ACC.agenteA, "post_comment", { ...keyed, content: "Com chave, outro texto" });
  check("com idempotency_key, uma segunda confirmação do mesmo pedido não duplica; a mesma chave com outro texto é recusada (CONFLICT)",
    code(k1) === "OK" && code(k2) === "OK" && sc(k2).comment.id === sc(k1).comment.id && sc(k2).idempotency.replayed === true && code(k3) === "CONFLICT" && count(`demand_interactions where content like 'Com chave%'`) === 1);
  const n1 = await confirmed(ACC.agenteA, "post_comment", { demand_id: DM.publicar, content: "Duas intenções" });
  await new Promise((r) => setTimeout(r, 1100));
  const n2 = await confirmed(ACC.agenteA, "post_comment", { demand_id: DM.publicar, content: "Duas intenções" });
  check("sem chave, duas confirmações distintas são duas intenções (dois comentários) e a resposta avisa",
    code(n1) === "OK" && code(n2) === "OK" && sc(n1).comment.id !== sc(n2).comment.id && JSON.stringify(sc(n1).warnings).includes("mesma confirmação"));

  const s2 = state();
  const refusals: Array<[string, string, Record<string, unknown>, string]> = [
    ["solicitante no canal interno", ACC.solicitanteA, { demand_id: DM.publicar, content: "Texto", channel: "internal" }, "PERMISSION_DENIED"],
    ["solicitante no canal interno pelo alias", ACC.solicitanteA, { demand_id: DM.publicar, content: "Texto", internal: true, idempotency_key: "mcp30-recusa-0001" }, "PERMISSION_DENIED"],
    ["pessoa da equipe fora do quadro", ACC.soZ, { demand_id: DM.publicar, content: "Texto", channel: "internal" }, "NOT_FOUND"],
    ["texto só com espaços", ACC.agenteA, { demand_id: DM.publicar, content: " \n\t ", idempotency_key: "mcp30-recusa-0002" }, "VALIDATION"],
    ["canal e alias contraditórios", ACC.agenteA, { demand_id: DM.publicar, content: "Texto", channel: "general", internal: true }, "VALIDATION"],
    ["demanda na lixeira", ACC.agenteA, { demand_id: DM.lixeira, content: "Texto" }, "VALIDATION"],
    ["demanda de outra equipe", ACC.agenteA, { demand_id: DM.y, content: "Texto" }, "NOT_FOUND"],
    ["demanda inexistente", ACC.agenteA, { demand_id: DM.inexistente, content: "Texto" }, "NOT_FOUND"],
    ["solicitante em demanda que não pediu", ACC.solicitanteA, { demand_id: DM.semAcesso, content: "Texto" }, "NOT_FOUND"],
  ];
  for (const [label, user, a, expected] of refusals) {
    const r = await call(user, "post_comment", a);
    check(`${label}: recusado sem pedir confirmação e sem gravar`, code(r) === expected && !sc(r).confirmation && state() === s2, `${code(r)}${sc(r).detail ? " · " + String(sc(r).detail).slice(0, 110) : ""}`);
  }
  check("as chaves dos pedidos recusados não ficaram registradas", count(`mcp_idempotency_keys where idempotency_key like 'mcp30-recusa-%'`) === 0);
  const rq = await confirmed(ACC.solicitanteA, "post_comment", { demand_id: DM.publicar, content: "Mensagem do solicitante" });
  check("solicitante publica no canal Geral da demanda que pediu, depois de confirmar", code(rq) === "OK" && sc(rq).channel === "general" && count(`demand_interactions where content = 'Mensagem do solicitante' and channel = 'general' and user_id = '${ACC.solicitanteA}'`) === 1);
  const dbInternal = await direct(ACC.solicitanteA).from("demand_interactions").insert({ demand_id: DM.publicar, user_id: ACC.solicitanteA, interaction_type: "comment", content: "direto interno", channel: "internal" }).select("id");
  out.push(`banco | solicitante gravando no canal interno pela API de dados: ${dbInternal.error ? "recusado" : "aceito"}`);
  check("o banco também recusa o solicitante no canal interno (a recusa do MCP não é a única barreira)", !!dbInternal.error && count(`demand_interactions where content = 'direto interno'`) === 0);
  check("nenhuma publicação criou registro de outro tipo: tudo o que foi gravado nesta seção é comentário", nEvents(`tipo <> 'comment'`) === 0, `gravações: ${nEvents()}`);
}

// ───────────────────────────────────────────────────────────────── D. excluir
section("D. delete_comment — só comentário, só do autor, sem tocar em eventos");
{
  sql("truncate mcp30_eventos");
  const frozen = eventsState();
  const s0 = state();
  const refusals: Array<[string, string, string, string]> = [
    ["evento (mudança de etapa) da própria administradora", ACC.adminA, I(912), "VALIDATION"],
    ["evento (pedido de ajuste) do próprio agente", ACC.agenteA, I(914), "VALIDATION"],
    ["comentário de outra pessoa, pela administradora do quadro", ACC.adminA, I(916), "PERMISSION_DENIED"],
    ["comentário de outra pessoa, pelo coordenador", ACC.coordA, I(915), "PERMISSION_DENIED"],
    ["comentário interno, pelo solicitante (não enxerga)", ACC.solicitanteA, I(913), "NOT_FOUND"],
    ["comentário de outra equipe", ACC.adminA, I(902), "NOT_FOUND"],
    ["registro inexistente", ACC.adminA, I(999), "NOT_FOUND"],
  ];
  for (const [label, user, id, expected] of refusals) {
    const r = await call(user, "delete_comment", { comment_id: id });
    check(`${label}: recusado sem pedir confirmação; nenhum registro alterado`, code(r) === expected && !sc(r).confirmation && state() === s0, `${code(r)}${sc(r).detail ? " · " + String(sc(r).detail).slice(0, 110) : ""}`);
  }
  const dbEvent = await direct(ACC.adminA).from("demand_interactions").delete().eq("id", I(912)).select("id");
  out.push(`banco | autora excluindo o próprio evento pela API de dados: ${dbEvent.error ? "erro" : `${dbEvent.data?.length ?? 0} linha(s) afetada(s), sem erro`}`);
  check("o banco também não apaga evento (0 linhas, sem erro): só a linha devolvida comprova uma exclusão", !dbEvent.error && (dbEvent.data?.length ?? 0) === 0 && state() === s0);

  const first = await call(ACC.agenteA, "delete_comment", { comment_id: I(913) });
  const c = sc(first).confirmation;
  check("a confirmação identifica o comentário pelo texto e pelo canal e diz que eventos e outras mensagens não mudam",
    code(first) === "CONFIRMATION_REQUIRED" && c?.target?.id === I(913) && /canal Interno/.test(c?.target?.label ?? "") && /eventos do histórico e as outras mensagens não mudam/.test(c?.reach ?? "") && state() === s0);
  const wrong = await call(ACC.agenteA, "delete_comment", { comment_id: I(916), confirmation_token: c.token });
  check("a confirmação de um comentário não exclui outro", code(wrong) === "CONFIRMATION_REQUIRED" && state() === s0);
  const total = count("demand_interactions");
  const done = await call(ACC.agenteA, "delete_comment", { comment_id: I(913), confirmation_token: c.token });
  check("a exclusão confirmada informa só o item afetado e apaga exatamente um registro, do tipo comentário",
    code(done) === "OK" && sc(done).deleted_id === I(913) && sc(done).deleted_count === 1 && sc(done).comment?.id === I(913) && sc(done).comment?.interaction_type === "comment"
    && sc(done).demand_id === DM.excluir && count("demand_interactions") === total - 1 && count(`demand_interactions where id = '${I(913)}'`) === 0
    && sql("select string_agg(op || ':' || tipo, ',' order by n) from mcp30_eventos") === "DELETE:comment" && !JSON.stringify(sc(done)).includes("SEGREDO-INTERNO"));
  out.push("evidência | resposta da exclusão (delete_comment):", JSON.stringify({ success: sc(done).success, operation: sc(done).operation, deleted_id: sc(done).deleted_id, effect: sc(done).effect, comment: sc(done).comment, deleted_count: sc(done).deleted_count, attachments_kept: sc(done).attachments_kept, warnings: sc(done).warnings }, null, 1));
  check("os eventos de outro tipo ficaram idênticos (mesmo conteúdo, mesmas datas) e as outras mensagens da demanda continuam",
    eventsState() === frozen && same(ids(`select id from demand_interactions where demand_id = '${DM.excluir}' order by created_at`), [I(911), I(912), I(914), I(915), I(916), I(917)]));
  check("o arquivo enviado com o comentário continua na demanda, sem a ligação com a mensagem, e a resposta avisa",
    sc(done).attachments_kept === 1 && count(`demand_attachments where demand_id = '${DM.excluir}' and interaction_id is null`) === 1 && JSON.stringify(sc(done).warnings).includes("continuam na demanda"));

  const s1 = state();
  const again = await call(ACC.agenteA, "delete_comment", { comment_id: I(913), confirmation_token: c.token });
  const again2 = await confirmed(ACC.agenteA, "delete_comment", { comment_id: I(913) });
  check("repetir (com o mesmo código ou do começo) não declara outra exclusão e não grava", code(again) === "NOT_FOUND" && code(again2) === "NOT_FOUND" && sc(again).effect === "none" && state() === s1);
  out.push("evidência | resposta da repetição (delete_comment):", JSON.stringify({ success: sc(again).success, domain_code: sc(again).domain_code, effect: sc(again).effect, detail: sc(again).detail }, null, 1));

  const t = sc(await call(ACC.agenteA, "delete_comment", { comment_id: I(916) })).confirmation.token;
  const burst = await Promise.all(Array.from({ length: 6 }, () => call(ACC.agenteA, "delete_comment", { comment_id: I(916), confirmation_token: t })));
  check("6 exclusões simultâneas do mesmo comentário: uma confirma, as outras respondem que nada foi alterado; uma gravação",
    burst.filter((r) => code(r) === "OK").length === 1 && burst.filter((r) => code(r) === "NOT_FOUND").length === 5 && nEvents(`interaction_id = '${I(916)}'`) === 1,
    `confirmadas: ${burst.filter((r) => code(r) === "OK").length} · sem efeito: ${burst.filter((r) => code(r) === "NOT_FOUND").length}`);
  const rq = await confirmed(ACC.solicitanteA, "delete_comment", { comment_id: I(915) });
  check("solicitante exclui o próprio comentário do canal Geral", code(rq) === "OK" && count(`demand_interactions where id = '${I(915)}'`) === 0);
  // quem perdeu o acesso ao canal interno deixa de alcançar o próprio comentário interno
  const mine = await confirmed(ACC.agente2, "post_comment", { demand_id: DM.excluir, content: "SEGREDO-INTERNO do segundo agente", channel: "internal" });
  sql(`update board_members set role = 'requester' where board_id = '${BOARD_X}' and user_id = '${ACC.agente2}'`);
  const lost = await call(ACC.agente2, "delete_comment", { comment_id: sc(mine).comment.id });
  check("quem deixou de participar do canal interno não alcança mais o comentário interno que escreveu (não é lido nem confirmado)",
    code(mine) === "OK" && code(lost) === "NOT_FOUND" && !JSON.stringify(sc(lost)).includes("SEGREDO-INTERNO") && count(`demand_interactions where id = '${sc(mine).comment.id}'`) === 1);
  check("no fim da seção, os eventos de outro tipo seguem idênticos e nenhuma gravação tocou um evento", eventsState() === frozen && nEvents(`tipo <> 'comment'`) === 0, `gravações: ${sql("select coalesce(string_agg(distinct op || ':' || tipo, ', '), '') from mcp30_eventos")}`);
}

const header = `MCP-30 — canais de comentários no banco local isolado · ${new Date().toISOString()}\nconferências: ${out.filter((l) => /^(ok  |FAIL) \|/.test(l)).length} · falhas: ${failed}`;
const text = [header, ...out].join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], text);
console.log = console.log; process.stdout.write(text);
process.exit(failed ? 1 : 0);
