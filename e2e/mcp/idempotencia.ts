/**
 * MCP-18 — gravações sem duplicidade, contra um banco local e isolado.
 *
 * Sobe-se o banco local com a estrutura das tabelas gravadas, as funções do aplicativo copiadas sem
 * alteração e as migrações preparadas (MCP-09 e MCP-18). Os handlers das fontes rodam com contrato de
 * saída aplicado, com a sessão de contas fictícias de duas equipes. Nada aqui toca o banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/idempotencia-esquema.sql e2e/mcp/fixtures/idempotencia-apoio.sql \
 *     docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/idempotencia.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp17.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres"; // MCP-30: post_comment é ação confirmada
process.env.SOMA_MCP_RELEASED_TOOLS = "create_demand"; // só neste ambiente local: a função da MCP-09 está instalada aqui
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp17.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp17.local/rest/v1", API), init);
}) as typeof fetch;

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A1 = U(1), A2 = U(2), B1 = U(3), AB = U(4);
const TEAM_A = U(10), TEAM_B = U(11), BOARD_A = U(20), BOARD_B = U(21), ST_IN = U(31), ST_DOING = U(32), ST_DONE = U(33), DEMAND_A = U(40), DEMAND_B = U(41);
const b64 = (s: string) => Buffer.from(s).toString("base64url");
/** Uma sessão por conta: o código de confirmação é preso à sessão. */
const sessions = new Map<string, string>();
const jwt = (sub: string) => {
  if (!sessions.has(sub)) sessions.set(sub, newJwt(sub));
  return sessions.get(sub)!;
};
const newJwt = (sub: string) => {
  const body = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify({ role: "authenticated", sub, exp: Math.floor(Date.now() / 1000) + 3600 }))}`;
  return `${body}.${createHmac("sha256", "segredo-local-de-teste-com-mais-de-32-caracteres").update(body).digest("base64url")}`;
};
const ctxOf = (id: string) => ({ isAuthenticated: () => true, getUserId: () => id, getToken: () => jwt(id), getClientId: () => 'cliente-de-teste', getClaims: () => ({ role: 'authenticated' }) });
/** MCP-30: quando a ferramenta pede confirmação (post_comment), a chamada é repetida com o código, como a pessoa confirmando. */
const call = async (user: string, name: string, input: Record<string, unknown>) => {
  const first = await (tools.get(name) as any).handler(input, ctxOf(user));
  const token = first?.structuredContent?.confirmation?.token;
  if (first?.structuredContent?.domain_code !== "CONFIRMATION_REQUIRED" || !token) return first;
  return (tools.get(name) as any).handler({ ...input, confirmation_token: token }, ctxOf(user));
};
const direct = (user: string) => createClient("http://mcp17.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
const n = (q: string) => Number(sql(`select count(*) from ${q}`));

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };
const sc = (r: any) => r?.structuredContent ?? {};
const code = (r: any) => (r?.isError ? sc(r).domain_code : "OK");
const short = (id: unknown) => (typeof id === "string" ? `…${id.slice(-6)}` : String(id));

sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, board_statuses, demand_statuses, demands, demand_assignees, demand_dependencies,
  demand_requests, demand_interactions, demand_time_entries, demand_subtasks, mcp_idempotency_keys;
insert into profiles (id, full_name) select unnest(array['${A1}','${A2}','${B1}','${AB}']::uuid[]), 'Pessoa fictícia';
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'codigo-ficticio-a', '${A1}'), ('${TEAM_B}', 'MCP TESTE B', 'codigo-ficticio-b', '${B1}');
insert into team_members (team_id, user_id, role) values ('${TEAM_A}','${A1}','admin'), ('${TEAM_A}','${A2}','executor'), ('${TEAM_B}','${B1}','admin'), ('${TEAM_A}','${AB}','executor'), ('${TEAM_B}','${AB}','executor');
insert into boards (id, team_id, name, created_by) values ('${BOARD_A}','${TEAM_A}','Quadro A','${A1}'), ('${BOARD_B}','${TEAM_B}','Quadro B','${B1}');
insert into board_members (board_id, user_id, role) values ('${BOARD_A}','${A1}','admin'), ('${BOARD_A}','${A2}','executor'), ('${BOARD_A}','${AB}','executor'), ('${BOARD_B}','${B1}','admin'), ('${BOARD_B}','${AB}','executor');
insert into demand_statuses (id, name, color) values ('${ST_IN}','A iniciar','#000000'), ('${ST_DOING}','Fazendo','#000000'), ('${ST_DONE}','Entregue','#000000');
insert into board_statuses (board_id, status_id, position, is_active) select b, s, p, true from unnest(array['${BOARD_A}','${BOARD_B}']::uuid[]) b, unnest(array['${ST_IN}','${ST_DOING}','${ST_DONE}']::uuid[], array[1,2,3]) as x(s, p);
insert into demands (id, board_id, team_id, title, status_id, created_by) values ('${DEMAND_A}','${BOARD_A}','${TEAM_A}','Demanda fictícia A','${ST_IN}','${A1}'), ('${DEMAND_B}','${BOARD_B}','${TEAM_B}','Demanda fictícia B','${ST_IN}','${B1}');
`);

const ORIGIN = { pillar: "A", source_tool: "marketing-os-teste", recommendation_id: "rec-ficticia-001" };
type Op = { tool: string; table: string; where: string; input: Record<string, unknown>; changed: Record<string, unknown>; ids: (s: any) => string[] };
const OPS: Op[] = [
  { tool: "create_demand", table: "demands", where: `board_id='${BOARD_A}' and title like 'MCP18 simples%'`, input: { board_id: BOARD_A, title: "MCP18 simples", priority: "high", aeiou_origin: ORIGIN }, changed: { title: "MCP18 simples (outro texto)" }, ids: (s) => [s.demand?.id] },
  { tool: "create_demand_with_subdemands", table: "demands", where: `board_id='${BOARD_A}' and title like 'MCP18 composta%'`, input: { parent: { board_id: BOARD_A, title: "MCP18 composta", priority: "urgent" }, subdemands: [{ title: "MCP18 composta sub 1" }, { title: "MCP18 composta sub 2", priority: "low" }], dependencies: [{ demand_index: 2, depends_on_index: 1 }], aeiou_origin: ORIGIN }, changed: { subdemands: [{ title: "MCP18 composta sub 1" }, { title: "MCP18 composta sub 2 alterada", priority: "low" }] } /* MCP-28: o conteúdo alterado precisa ser um pedido válido; tirar a 2ª subdemanda deixava a dependência 2→1 fora do intervalo e a recusa passou a ser de validação, antes da chave */, ids: (s) => [s.result?.parent_id, ...(s.result?.subdemand_ids ?? [])] },
  { tool: "create_demand_request", table: "demand_requests", where: `team_id='${TEAM_A}'`, input: { team_id: TEAM_A, title: "MCP18 solicitação", board_id: BOARD_A }, changed: { title: "MCP18 solicitação (outra)" }, ids: (s) => [s.request?.id] },
  { tool: "post_comment", table: "demand_interactions", where: `demand_id='${DEMAND_A}'`, input: { demand_id: DEMAND_A, content: "MCP18 comentário" }, changed: { internal: true }, ids: (s) => [s.comment?.id] },
  { tool: "log_time_entry", table: "demand_time_entries", where: `demand_id='${DEMAND_A}'`, input: { demand_id: DEMAND_A, started_at: "2026-12-01T10:00:00+00:00", ended_at: "2026-12-01T11:00:00+00:00" }, changed: { ended_at: "2026-12-01T12:00:00+00:00" }, ids: (s) => [s.entry?.id] },
  { tool: "create_subtask", table: "demand_subtasks", where: `demand_id='${DEMAND_A}'`, input: { demand_id: DEMAND_A, title: "MCP18 item" }, changed: { title: "MCP18 item (outro)" }, ids: (s) => [s.subtask?.id] },
];
const rowsPer = (op: Op) => (op.tool === "create_demand_with_subdemands" ? 3 : 1);

section("1. Repetição após resposta perdida: um efeito, os mesmos IDs");
for (const op of OPS) {
  const key = `rep-${op.tool}-0001`;
  const before = n(`${op.table} where ${op.where}`);
  const first = await call(A1, op.tool, { ...op.input, idempotency_key: key });
  const again = await call(A1, op.tool, { ...op.input, idempotency_key: key });
  const third = await call(A1, op.tool, { idempotency_key: key, ...Object.fromEntries(Object.entries(op.input).reverse()) });
  const a = op.ids(sc(first)), b = op.ids(sc(again)), c = op.ids(sc(third));
  const after = n(`${op.table} where ${op.where}`);
  check(`${op.tool} | 3 chamadas com a mesma chave: ${rowsPer(op)} linha(s) criada(s), mesmos IDs`,
    code(first) === "OK" && code(again) === "OK" && a.every(Boolean) && JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(a) === JSON.stringify(c) && after - before === rowsPer(op),
    `${code(first)}/${code(again)}/${code(third)} · IDs ${a.map(short).join(",")} · linhas +${after - before}`);
  check(`${op.tool} | a 1ª resposta diz gravado agora; as repetições dizem recuperado`,
    sc(first).idempotency?.replayed === false && sc(again).idempotency?.replayed === true && sc(third).idempotency?.replayed === true && sc(first).idempotency?.protected === true && sc(again).idempotency?.key === key,
    `replayed ${sc(first).idempotency?.replayed}/${sc(again).idempotency?.replayed}/${sc(third).idempotency?.replayed}${op.tool === "create_demand" ? ` · effect ${sc(first).effect}/${sc(again).effect}` : ""}`);
}

section("2. Mesma chave, outro conteúdo: conflito, nada gravado");
for (const op of OPS) {
  const key = `rep-${op.tool}-0001`;
  const before = n(`${op.table} where ${op.where}`);
  const r = await call(A1, op.tool, { ...op.input, ...op.changed, idempotency_key: key });
  const still = await call(A1, op.tool, { ...op.input, idempotency_key: key });
  check(`${op.tool} | conteúdo alterado com a chave já usada é recusado; o original continua recuperável`,
    code(r) === "CONFLICT" && sc(r).retryable === false && n(`${op.table} where ${op.where}`) === before && sc(still).idempotency?.replayed === true,
    `${code(r)} · ${sc(r).detail}`);
}

section("3. Chamadas simultâneas com a mesma chave");
for (const op of OPS) {
  const key = `sim-${op.tool}-0001`;
  const before = n(`${op.table} where ${op.where}`);
  const results = await Promise.all(Array.from({ length: 12 }, () => call(A1, op.tool, { ...op.input, idempotency_key: key })));
  const sets = new Set(results.map((r) => JSON.stringify(op.ids(sc(r)))));
  const fresh = results.filter((r) => sc(r).idempotency?.replayed === false).length;
  check(`${op.tool} | 12 chamadas ao mesmo tempo: um efeito, um único conjunto de IDs, uma só resposta "gravado agora"`,
    results.every((r) => code(r) === "OK") && sets.size === 1 && fresh === 1 && n(`${op.table} where ${op.where}`) - before === rowsPer(op),
    `respostas OK ${results.filter((r) => code(r) === "OK").length}/12 · conjuntos de IDs ${sets.size} · gravado agora ${fresh} · linhas +${n(`${op.table} where ${op.where}`) - before}`);
}
{
  const before = n(`demand_interactions where demand_id='${DEMAND_A}'`);
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => call(A1, "post_comment", { demand_id: DEMAND_A, content: "MCP18 simultâneo distinto", idempotency_key: `sim-distintas-${String(i).padStart(4, "0")}` })));
  check("10 chamadas ao mesmo tempo com chaves diferentes: 10 efeitos (a trava é por chave, não por demanda)",
    results.every((r) => code(r) === "OK") && new Set(results.map((r) => sc(r).comment?.id)).size === 10 && n(`demand_interactions where demand_id='${DEMAND_A}'`) - before === 10);
}

section("4. Duas intenções da mesma recomendação AEIOU");
{
  const before = n(`demands where aeiou_origin->>'recommendation_id' = 'rec-ficticia-002'`);
  const origin = { ...ORIGIN, recommendation_id: "rec-ficticia-002" };
  const one = await call(A1, "create_demand", { board_id: BOARD_A, title: "MCP18 ação 1 da recomendação", aeiou_origin: origin, idempotency_key: "rec-ficticia-002:acao-1" });
  const two = await call(A1, "create_demand", { board_id: BOARD_A, title: "MCP18 ação 2 da recomendação", aeiou_origin: origin, idempotency_key: "rec-ficticia-002:acao-2" });
  const sameText = await call(A1, "create_demand", { board_id: BOARD_A, title: "MCP18 ação 1 da recomendação", aeiou_origin: origin, idempotency_key: "rec-ficticia-002:acao-3" });
  const ids = [sc(one).demand?.id, sc(two).demand?.id, sc(sameText).demand?.id];
  check("mesma recomendação, chaves diferentes: cada chave gera a própria demanda, todas com a origem gravada",
    new Set(ids).size === 3 && ids.every(Boolean) && n(`demands where aeiou_origin->>'recommendation_id' = 'rec-ficticia-002'`) - before === 3, `IDs ${ids.map(short).join(",")}`);
  check("conteúdo idêntico com outra chave é outra intenção (a origem não é usada como chave)", sc(sameText).idempotency?.replayed === false && sc(sameText).demand?.id !== sc(one).demand?.id);
  const comp = sc(await call(A1, "create_demand_with_subdemands", { parent: { board_id: BOARD_A, title: "MCP18 origem composta" }, subdemands: [{ title: "MCP18 origem sub 1" }, { title: "MCP18 origem sub 2" }], aeiou_origin: { ...ORIGIN, recommendation_id: "rec-ficticia-003" }, idempotency_key: "rec-ficticia-003:plano" }));
  const all = [comp.result?.parent_id, ...(comp.result?.subdemand_ids ?? [])];
  check("criação composta: a origem fica na demanda principal e em cada subdemanda",
    all.length === 3 && n(`demands where id in ('${all.join("','")}') and aeiou_origin->>'recommendation_id' = 'rec-ficticia-003' and aeiou_origin->>'pillar' = 'A'`) === 3);
  const noKey = sc(await call(A1, "create_demand_with_subdemands", { parent: { board_id: BOARD_A, title: "MCP18 origem sem chave" }, subdemands: [{ title: "MCP18 origem sem chave sub" }], aeiou_origin: { ...ORIGIN, recommendation_id: "rec-ficticia-004" } }));
  check("criação composta sem chave também grava a origem, na mesma transação",
    n(`demands where aeiou_origin->>'recommendation_id' = 'rec-ficticia-004'`) === 2 && noKey.idempotency?.protected === false);
  check("criação composta: equipe do quadro, etapa de entrada e prioridade no valor do banco em todas as linhas",
    n(`demands where title like 'MCP18 composta%' and team_id = '${TEAM_A}' and status_id = '${ST_IN}'`) === n(`demands where title like 'MCP18 composta%'`)
    && n(`demands where title = 'MCP18 composta' and priority = 'urgente'`) === 2 && n(`demands where title = 'MCP18 composta sub 2' and priority = 'baixa'`) === 2);
}

section("5. Isolamento por equipe e por conta");
{
  const KEY = "isolamento-chave-0001";
  const a = await call(A1, "create_subtask", { demand_id: DEMAND_A, title: "MCP18 isolamento", idempotency_key: KEY });
  const b = await call(B1, "create_subtask", { demand_id: DEMAND_B, title: "MCP18 isolamento", idempotency_key: KEY });
  const a2 = await call(A2, "create_subtask", { demand_id: DEMAND_A, title: "MCP18 isolamento", idempotency_key: KEY });
  check("a mesma chave em outra equipe gera o próprio efeito e nunca devolve o resultado da primeira",
    code(b) === "OK" && sc(b).idempotency?.replayed === false && sc(b).subtask?.id !== sc(a).subtask?.id && sc(b).subtask?.demand_id === DEMAND_B);
  check("a mesma chave com outra conta da mesma equipe é outra intenção", code(a2) === "OK" && sc(a2).idempotency?.replayed === false && sc(a2).subtask?.id !== sc(a).subtask?.id);
  const ab1 = await call(AB, "post_comment", { demand_id: DEMAND_A, content: "MCP18 duas equipes", idempotency_key: KEY });
  const ab2 = await call(AB, "post_comment", { demand_id: DEMAND_B, content: "MCP18 duas equipes", idempotency_key: KEY });
  check("conta que participa das duas equipes: a mesma chave vale separadamente em cada uma", sc(ab1).comment?.demand_id === DEMAND_A && sc(ab2).comment?.demand_id === DEMAND_B && sc(ab2).idempotency?.replayed === false);
  const seenB = await direct(B1).from("mcp_idempotency_keys").select("team_id, user_id");
  check("leitura direta da tabela de chaves: cada conta vê só as próprias linhas", !seenB.error && seenB.data!.length > 0 && seenB.data!.every((r: any) => r.user_id === B1 && r.team_id === TEAM_B), `${seenB.data?.length} linha(s) de ${n("mcp_idempotency_keys")}`);
  const steal = await direct(B1).rpc("mcp_idempotent_write", { p_team_id: TEAM_A, p_operation: "create_subtask", p_args: { row: { demand_id: DEMAND_A, title: "MCP18 isolamento" } }, p_idempotency_key: KEY, p_request_hash: "qualquer" });
  check("chamada direta à função com a equipe de outra conta: recusada igual a equipe inexistente", steal.error?.code === "P0002" && /equipe não encontrada/.test(steal.error.message), steal.error?.message);
  const ghost = await direct(B1).rpc("mcp_idempotent_write", { p_team_id: U(999), p_operation: "create_subtask", p_args: { row: { demand_id: DEMAND_A, title: "x" } } });
  check("equipe inexistente: mesma recusa", ghost.error?.code === steal.error?.code && ghost.error?.message === steal.error?.message);
  const cross = await direct(AB).rpc("mcp_idempotent_write", { p_team_id: TEAM_B, p_operation: "create_subtask", p_args: { row: { demand_id: DEMAND_A, title: "MCP18 equipe trocada" } }, p_idempotency_key: "equipe-trocada-0001", p_request_hash: "h" });
  check("chave registrada em uma equipe para gravar em demanda de outra: recusada, nada gravado", cross.error?.code === "P0002" && n(`demand_subtasks where title = 'MCP18 equipe trocada'`) === 0 && n(`mcp_idempotency_keys where idempotency_key = 'equipe-trocada-0001'`) === 0, cross.error?.message);
  const crossBoard = await direct(AB).rpc("mcp_idempotent_write", { p_team_id: TEAM_B, p_operation: "create_demand", p_args: { demand: { board_id: BOARD_A, status_id: ST_IN, title: "MCP18 quadro trocado" }, responsible_user_id: AB } });
  check("quadro de uma equipe com a chave de outra: recusado", crossBoard.error?.code === "P0002" && n(`demands where title = 'MCP18 quadro trocado'`) === 0);
  const forged = await direct(A2).rpc("mcp_idempotent_write", { p_team_id: TEAM_A, p_operation: "post_comment", p_args: { row: { demand_id: DEMAND_A, content: "MCP18 identidade forjada", interaction_type: "comment", channel: "public", user_id: A1 } } });
  check("identidade na entrada é ignorada: o autor é sempre a conta da sessão", !forged.error && n(`demand_interactions where content = 'MCP18 identidade forjada' and user_id = '${A2}'`) === 1 && n(`demand_interactions where content = 'MCP18 identidade forjada' and user_id = '${A1}'`) === 0);
  const forgedTeam = await direct(A1).rpc("mcp_idempotent_write", { p_team_id: TEAM_A, p_operation: "create_demand_request", p_args: { row: { title: "MCP18 equipe forjada", team_id: TEAM_B, created_by: B1, status: "approved" } } });
  check("equipe, autor e situação da solicitação são impostos pela função", !forgedTeam.error && n(`demand_requests where title = 'MCP18 equipe forjada' and team_id = '${TEAM_A}' and created_by = '${A1}' and status = 'pending'`) === 1);
  const other = await direct(A1).rpc("mcp_idempotent_write", { p_team_id: TEAM_A, p_operation: "delete_demand", p_args: { row: { id: DEMAND_A } } });
  const unknownCol = await direct(A1).rpc("mcp_idempotent_write", { p_team_id: TEAM_A, p_operation: "create_subtask", p_args: { row: { demand_id: DEMAND_A, title: "x", coluna_que_nao_existe: 1 } } });
  check("operação fora da lista protegida e campo desconhecido: recusados pela função", other.error?.code === "22023" && unknownCol.error?.code === "22023" && n(`demands where id = '${DEMAND_A}'`) === 1);
  const outsider = await call(B1, "post_comment", { demand_id: U(12345), content: "MCP18 demanda inexistente", idempotency_key: "demanda-inexistente-01" });
  check("demanda inexistente ou invisível com chave: recusa sem registrar a chave", code(outsider) === "NOT_FOUND" && n(`mcp_idempotency_keys where idempotency_key = 'demanda-inexistente-01'`) === 0);
}

section("6. Efeito e registro na mesma transação");
{
  const key = "falha-induzida-0001";
  const r = await call(A1, "post_comment", { demand_id: DEMAND_A, content: "FALHA INDUZIDA", idempotency_key: key });
  check("falha depois de gravar a linha: nada fica, nem o comentário nem a chave", code(r) !== "OK" && n(`demand_interactions where content = 'FALHA INDUZIDA'`) === 0 && n(`mcp_idempotency_keys where idempotency_key = '${key}'`) === 0, `${code(r)} · retryable ${sc(r).retryable}`);
  check("a mensagem da falha não traz texto do banco", !/falha_induzida|constraint|duplicate key/i.test(JSON.stringify(sc(r))));
  const ok = await call(A1, "post_comment", { demand_id: DEMAND_A, content: "MCP18 depois da falha", idempotency_key: key });
  check("a chave de uma tentativa que falhou continua livre para a intenção corrigida", code(ok) === "OK" && sc(ok).idempotency?.replayed === false);
  const before = n("demands");
  const bad = await call(A1, "create_demand_with_subdemands", { parent: { board_id: BOARD_A, title: "MCP18 composta com falha" }, subdemands: [{ title: "MCP18 composta com falha sub" }], dependencies: [{ demand_index: 5, depends_on_index: 1 }], aeiou_origin: ORIGIN, idempotency_key: "falha-composta-0001" });
  check("criação composta que falha no vínculo: nenhuma demanda, nenhuma chave", code(bad) !== "OK" && n("demands") === before && n(`mcp_idempotency_keys where idempotency_key = 'falha-composta-0001'`) === 0, code(bad));
  check("registro guardado = resultado devolvido", (() => {
    const stored = JSON.parse(sql(`select result from mcp_idempotency_keys where idempotency_key = 'rep-create_demand_with_subdemands-0001'`));
    return n(`demands where id = '${stored.parent_id}'`) === 1 && stored.subdemand_ids.length === 2;
  })());
}

section("7. Clientes sem chave");
for (const op of OPS) {
  const before = n(`${op.table} where ${op.where}`);
  if (op.tool === "post_comment") {
    // MCP-30: sem chave, a publicação é identificada pela confirmação — duas confirmações distintas são duas intenções.
    const one = await call(A1, op.tool, op.input);
    await new Promise((r) => setTimeout(r, 1100)); // o código de confirmação muda a cada segundo
    const two = await call(A1, op.tool, op.input);
    check("post_comment | sem chave: cada confirmação é uma intenção (2 confirmações = 2 comentários), protegida contra a repetição dela mesma, e a resposta avisa",
      code(one) === "OK" && code(two) === "OK" && sc(one).comment.id !== sc(two).comment.id && n(`${op.table} where ${op.where}`) - before === 2
      && sc(one).intent === "confirmation" && sc(one).idempotency?.protected === true && sc(one).warnings.some((w: string) => /idempotency_key/.test(w)));
    continue;
  }
  const one = await call(A1, op.tool, op.input); const two = await call(A1, op.tool, op.input);
  const s = sc(one);
  check(`${op.tool} | sem chave grava como antes (2 chamadas = 2 efeitos) e a resposta avisa que não há proteção`,
    code(one) === "OK" && code(two) === "OK" && JSON.stringify(op.ids(s)) !== JSON.stringify(op.ids(sc(two))) && n(`${op.table} where ${op.where}`) - before === 2 * rowsPer(op)
    && s.idempotency?.protected === false && s.idempotency?.key === null && s.warnings.some((w: string) => /idempotency_key/.test(w)));
}
check("sem chave nenhum registro de idempotência é criado", n(`mcp_idempotency_keys where idempotency_key is null`) === 0);

section("8. Retenção");
{
  const key = "retencao-chave-0001";
  const first = await call(A1, "create_subtask", { demand_id: DEMAND_A, title: "MCP18 retenção", idempotency_key: key });
  const days = Number(sql(`select round(extract(epoch from (expires_at - created_at)) / 86400) from mcp_idempotency_keys where idempotency_key = '${key}'`));
  check("a chave é guardada por 7 dias e a resposta informa o vencimento", days === 7 && typeof sc(first).idempotency?.expires_at === "string", `${days} dias · expires_at ${sc(first).idempotency?.expires_at}`);
  sql(`update mcp_idempotency_keys set expires_at = now() - interval '1 minute' where user_id = '${A1}' and idempotency_key in ('${key}', 'rep-create_subtask-0001')`);
  const total = n(`mcp_idempotency_keys where user_id = '${A1}'`);
  const again = await call(A1, "create_subtask", { demand_id: DEMAND_A, title: "MCP18 retenção", idempotency_key: key });
  check("depois do vencimento a mesma chave é uma nova intenção (novo efeito, novo registro)", code(again) === "OK" && sc(again).idempotency?.replayed === false && sc(again).subtask?.id !== sc(first).subtask?.id);
  check("as chaves vencidas da conta saem na chamada seguinte, sem tarefa agendada", n(`mcp_idempotency_keys where user_id = '${A1}'`) === total - 1 && n(`mcp_idempotency_keys where expires_at <= now()`) === 0);
}

section("9. Banco sem a migração instalada");
{
  const migration = readFileSync("docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql", "utf8");
  const fn = migration.slice(migration.indexOf("CREATE FUNCTION public.mcp_idempotent_write"));
  sql(`drop function public.mcp_idempotent_write(uuid, text, jsonb, text, text); notify pgrst, 'reload schema';`);
  await new Promise((r) => setTimeout(r, 1500));
  const before = n(`demand_interactions where demand_id='${DEMAND_A}'`);
  const withKey = await call(A1, "post_comment", { demand_id: DEMAND_A, content: "MCP18 sem migração", idempotency_key: "sem-migracao-0001" });
  check("com chave: UNSUPPORTED e nada gravado (nunca grava sem a proteção pedida)", code(withKey) === "UNSUPPORTED" && sc(withKey).retryable === false && n(`demand_interactions where demand_id='${DEMAND_A}'`) === before, sc(withKey).detail);
  const noKey = await call(A1, "post_comment", { demand_id: DEMAND_A, content: "MCP18 sem migração" });
  check("post_comment sem chave (MCP-30: a confirmação identifica a publicação, pela mesma função): UNSUPPORTED e nada gravado", code(noKey) === "UNSUPPORTED" && n(`demand_interactions where demand_id='${DEMAND_A}'`) === before);
  const itemsBefore = n(`demand_subtasks where demand_id='${DEMAND_A}'`);
  const subNoKey = await call(A1, "create_subtask", { demand_id: DEMAND_A, title: "MCP18 sem migração item" });
  check("sem chave, os comandos sem confirmação continuam funcionando como hoje (create_subtask)", code(subNoKey) === "OK" && n(`demand_subtasks where demand_id='${DEMAND_A}'`) === itemsBefore + 1);
  const comp = await call(A1, "create_demand_with_subdemands", { parent: { board_id: BOARD_A, title: "MCP18 sem migração composta" }, subdemands: [{ title: "MCP18 sem migração sub" }] });
  check("criação composta sem chave e sem origem: funciona pela função do aplicativo, com equipe e etapa do quadro", code(comp) === "OK" && n(`demands where title like 'MCP18 sem migração%' and team_id = '${TEAM_A}' and status_id = '${ST_IN}'`) === 2);
  const compOrigin = await call(A1, "create_demand_with_subdemands", { parent: { board_id: BOARD_A, title: "MCP18 sem migração origem" }, aeiou_origin: ORIGIN });
  check("criação composta com origem AEIOU: UNSUPPORTED e nada criado (a origem não é descartada em silêncio)", code(compOrigin) === "UNSUPPORTED" && n(`demands where title = 'MCP18 sem migração origem'`) === 0);
  sql(fn + `; notify pgrst, 'reload schema';`);
}

out.unshift(`MCP-18 — idempotência no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const text = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], text);
console.log(text);
process.exit(failed ? 1 : 0);
