/**
 * MCP-29 — gravações de subtarefas, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas, as regras de acesso de demand_subtasks e o gatilho de data de
 * alteração copiados do SoMA+ (fixtures/subtarefas-apoio.sql), mais um registro de cada gravação na tabela, só
 * de teste, para contar eventos. Os handlers das fontes rodam como no servidor (trava, identidade, permissão,
 * confirmação e contrato), com a sessão de contas fictícias. As linhas "antes" repetem, pela API de dados local,
 * o que o banco aceita sozinho. Nada aqui toca o banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql e2e/mcp/fixtures/demandas-apoio.sql \
 *     docs/mcp/sql/MCP-14-isolamento-do-resumo.sql docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql \
 *     docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql e2e/mcp/fixtures/historico-apoio.sql \
 *     docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql e2e/mcp/fixtures/transicoes-apoio.sql \
 *     e2e/mcp/fixtures/subtarefas-apoio.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/subtarefas.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp29.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres";
delete process.env.SOMA_MCP_RELEASED_TOOLS; delete process.env.SOMA_MCP_SUSPENDED_TOOLS;
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp29.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp29.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) if (!process.env.MCP29_DEBUG) console[m] = () => {};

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
const direct = (user: string) => createClient("http://mcp29.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

const ACC = { adminA: U(1), agenteA: U(3), solicitanteA: U(4), agente2: U(8), soZ: U(9), adminB: U(10) };
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_Y = U(202), BOARD_Z = U(203);
const ST = { iniciar: U(301), fazendo: U(302), entregue: U(303), triagem: U(306) };
const D = (n: number) => U(100000 + n);
const DM = { x: D(1), ciclo: D(2), doSolicitante: D(3), lixeira: D(4), entregue: D(5), z: D(6), y: D(7), posicao: D(8), inexistente: D(99) };
const S = (n: number) => U(200000 + n);
const SB = { a: S(1), b: S(2), c: S(3), y: S(4), papel: S(5), inexistente: S(99) };

const count = (q: string) => Number(sql(`select count(*) from ${q}`));
const events = (where = "true") => sql(`select coalesce(string_agg(op, ',' order by n), '') from mcp29_eventos where ${where}`);
const nEvents = () => count("mcp29_eventos");
const sub = (id: string) => JSON.parse(sql(`select coalesce((select row_to_json(s) from demand_subtasks s where id = '${id}'), 'null'::json)`));
const state = () => sql(`select md5(coalesce(string_agg(s::text, '|' order by id), '')) from demand_subtasks s`) + ` · ${count("demand_subtasks")} itens · ${nEvents()} eventos`;

// ───────────────────────────────────────────────────────────────── massa
const old = "2026-12-01 10:00:00+00";
sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, board_statuses, demand_statuses, demands, demand_assignees, demand_subtasks, mcp_idempotency_keys, mcp29_eventos cascade;
insert into profiles (id, full_name) select u, 'Pessoa fictícia ' || row_number() over () from unnest(array[${Object.values(ACC).map((u) => `'${u}'`).join(",")}]::uuid[]) u;
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'CODIGO-FICTICIO-A', '${ACC.adminA}'), ('${TEAM_B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B', '${ACC.adminB}');
insert into team_members (team_id, user_id, role) values
  ('${TEAM_A}','${ACC.adminA}','executor'), ('${TEAM_A}','${ACC.agenteA}','executor'), ('${TEAM_A}','${ACC.solicitanteA}','requester'),
  ('${TEAM_A}','${ACC.agente2}','executor'), ('${TEAM_A}','${ACC.soZ}','executor'), ('${TEAM_B}','${ACC.adminB}','admin');
insert into boards (id, team_id, name, created_by) values ('${BOARD_X}', '${TEAM_A}', 'Quadro X', '${ACC.adminA}'), ('${BOARD_Z}', '${TEAM_A}', 'Quadro Z', '${ACC.adminA}'), ('${BOARD_Y}', '${TEAM_B}', 'Quadro Y', '${ACC.adminB}');
insert into board_members (board_id, user_id, role) values
  ('${BOARD_X}','${ACC.adminA}','admin'), ('${BOARD_X}','${ACC.agenteA}','executor'), ('${BOARD_X}','${ACC.agente2}','executor'), ('${BOARD_X}','${ACC.solicitanteA}','requester'),
  ('${BOARD_Z}','${ACC.adminA}','admin'), ('${BOARD_Z}','${ACC.soZ}','executor'), ('${BOARD_Y}','${ACC.adminB}','admin');
insert into demand_statuses (id, name, color) values ('${ST.iniciar}', 'A Iniciar', '#111111'), ('${ST.fazendo}', 'Fazendo', '#222222'), ('${ST.entregue}', 'Entregue', '#333333'), ('${ST.triagem}', 'Triagem', '#666666');
insert into board_statuses (id, board_id, status_id, position, is_active, visible_to_roles) values
  (gen_random_uuid(), '${BOARD_X}', '${ST.iniciar}', 1, true, null), (gen_random_uuid(), '${BOARD_X}', '${ST.fazendo}', 2, true, null), (gen_random_uuid(), '${BOARD_X}', '${ST.entregue}', 3, true, null),
  (gen_random_uuid(), '${BOARD_Z}', '${ST.triagem}', 1, true, null), (gen_random_uuid(), '${BOARD_Y}', '${ST.iniciar}', 1, true, null);
insert into demands (id, title, team_id, board_id, status_id, priority, created_by, created_at, updated_at, status_changed_at, status_changed_by, board_sequence_number, is_overdue)
  select id, 'Demanda fictícia ' || n, '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'média', '${ACC.adminA}', '${old}', '${old}', '${old}', '${ACC.adminA}', n, false
  from unnest(array[${[DM.x, DM.ciclo, DM.doSolicitante, DM.lixeira, DM.entregue, DM.posicao].map((d) => `'${d}'`).join(",")}]::uuid[]) with ordinality as t(id, n);
update demands set created_by = '${ACC.solicitanteA}' where id = '${DM.doSolicitante}';
update demands set archived = true, archived_at = '2026-12-10 09:00:00+00', trash_expires_at = '2027-01-09 09:00:00+00' where id = '${DM.lixeira}';
update demands set status_id = '${ST.entregue}', delivered_at = '2026-12-20 10:00:00+00' where id = '${DM.entregue}';
insert into demands (id, title, team_id, board_id, status_id, priority, created_by, created_at, board_sequence_number, is_overdue) values
  ('${DM.z}', 'Demanda do quadro Z', '${TEAM_A}', '${BOARD_Z}', '${ST.triagem}', 'média', '${ACC.adminA}', '${old}', 1, false),
  ('${DM.y}', 'Demanda da outra equipe', '${TEAM_B}', '${BOARD_Y}', '${ST.iniciar}', 'média', '${ACC.adminB}', '${old}', 1, false);
insert into demand_subtasks (id, demand_id, title, completed, sort_order, created_at, updated_at) values
  ('${SB.a}', '${DM.x}', 'Item A', false, 0, '${old}', '${old}'), ('${SB.b}', '${DM.x}', 'Item B', true, 1, '${old}', '${old}'), ('${SB.c}', '${DM.x}', 'Item C', false, 7, '${old}', '${old}'),
  ('${SB.papel}', '${DM.x}', 'Item do teste de papel', false, 8, '${old}', '${old}'), ('${SB.y}', '${DM.y}', 'Item da outra equipe', false, 0, '${old}', '${old}');
`);
note(`massa: ${count("demand_subtasks")} subtarefas, ${nEvents()} eventos`);

// ───────────────────────────────────────────────────────────────── A. criar
section("A. create_subtask — demanda pai, título e posição inicial");
{
  const app = direct(ACC.agenteA);
  const blank = await app.from("demand_subtasks").insert({ demand_id: DM.posicao, title: "   " }).select("id, title, sort_order");
  const second = await app.from("demand_subtasks").insert({ demand_id: DM.posicao, title: "Sem posição" }).select("id, sort_order");
  out.push(`antes | gravar pela API de dados um título só com espaços: ${blank.error ? "recusado" : "aceito"} · dois itens sem posição informada ficam nas posições ${blank.data?.[0]?.sort_order} e ${second.data?.[0]?.sort_order}`);
  check("o defeito de referência existe no banco: título em branco é aceito e a posição padrão é 0 para todo item", !blank.error && blank.data?.[0]?.sort_order === 0 && second.data?.[0]?.sort_order === 0);
  sql(`delete from demand_subtasks where demand_id = '${DM.posicao}'; truncate mcp29_eventos;`);

  const input = { demand_id: DM.ciclo, title: "  Subtarefa do ciclo  ", idempotency_key: "mcp29-criar-0001" };
  const first = await call(ACC.agenteA, "create_subtask", input);
  const made = sc(first).subtask;
  check("criação com chave confirma: item ligado à demanda pedida, título sem espaços nas pontas, não concluído, posição 0 (primeiro item)",
    code(first) === "OK" && made?.demand_id === DM.ciclo && made?.title === "Subtarefa do ciclo" && made?.completed === false && made?.sort_order === 0 && sub(made.id)?.title === "Subtarefa do ciclo");
  const again = await call(ACC.agenteA, "create_subtask", input);
  const trimmed = await call(ACC.agenteA, "create_subtask", { ...input, title: "Subtarefa do ciclo" });
  const burst = await Promise.all(Array.from({ length: 8 }, () => call(ACC.agenteA, "create_subtask", input)));
  check("repetir com a mesma chave (2 vezes, uma sem os espaços, + 8 simultâneas) mantém um item e uma gravação",
    [again, trimmed, ...burst].every((r) => code(r) === "OK" && sc(r).idempotency.replayed === true && sc(r).subtask.id === made.id)
    && count(`demand_subtasks where demand_id = '${DM.ciclo}'`) === 1 && events(`subtask_id = '${made.id}'`) === "INSERT", `itens: ${count(`demand_subtasks where demand_id = '${DM.ciclo}'`)} · eventos: ${events(`subtask_id = '${made.id}'`)}`);
  const fresh = await Promise.all(Array.from({ length: 8 }, () => call(ACC.agente2, "create_subtask", { demand_id: DM.ciclo, title: "Subtarefa simultânea", idempotency_key: "mcp29-criar-0002" })));
  check("8 primeiras chamadas simultâneas com a mesma chave: um item só, todas com o mesmo ID",
    fresh.every((r) => code(r) === "OK") && new Set(fresh.map((r) => sc(r).subtask.id)).size === 1 && count(`demand_subtasks where title = 'Subtarefa simultânea'`) === 1,
    `novas: ${fresh.filter((r) => !sc(r).idempotency.replayed).length} · repetições: ${fresh.filter((r) => sc(r).idempotency.replayed).length}`);
  const other = await call(ACC.agenteA, "create_subtask", { ...input, title: "Outro título" });
  check("a mesma chave com outro título é recusada (CONFLICT) e nada é criado", code(other) === "CONFLICT" && count(`demand_subtasks where demand_id = '${DM.ciclo}'`) === 2);

  const p1 = await call(ACC.agenteA, "create_subtask", { demand_id: DM.x, title: "Depois do último" });
  const p2 = await call(ACC.agenteA, "create_subtask", { demand_id: DM.posicao, title: "Primeiro da lista" });
  const p3 = await call(ACC.agenteA, "create_subtask", { demand_id: DM.posicao, title: "Segundo da lista" });
  check("posição inicial: depois do último item da demanda (9 após 8), 0 na lista vazia e 1 em seguida; sem chave a resposta avisa",
    sc(p1).subtask?.sort_order === 9 && sc(p2).subtask?.sort_order === 0 && sc(p3).subtask?.sort_order === 1 && JSON.stringify(sc(p1).warnings ?? []).includes("idempotency_key"),
    `${sc(p1).subtask?.sort_order}, ${sc(p2).subtask?.sort_order}, ${sc(p3).subtask?.sort_order}`);

  const before = state();
  const refusals: Array<[string, string, Record<string, unknown>, string]> = [
    ["título vazio", ACC.agenteA, { demand_id: DM.x, title: "" }, "VALIDATION|EXCECAO"],
    ["título só com espaços", ACC.agenteA, { demand_id: DM.x, title: "     ", idempotency_key: "mcp29-branco-0001" }, "VALIDATION"],
    ["título só com tabulação e quebra de linha", ACC.agenteA, { demand_id: DM.x, title: "\t\n ", idempotency_key: "mcp29-branco-0002" }, "VALIDATION"],
    ["demanda inexistente", ACC.agenteA, { demand_id: DM.inexistente, title: "Item" }, "NOT_FOUND"],
    ["demanda de outra equipe", ACC.agenteA, { demand_id: DM.y, title: "Item" }, "NOT_FOUND"],
    ["demanda de quadro da mesma equipe que a conta não participa", ACC.agenteA, { demand_id: DM.z, title: "Item" }, "NOT_FOUND"],
    ["demanda na lixeira", ACC.agenteA, { demand_id: DM.lixeira, title: "Item" }, "VALIDATION"],
    ["demanda entregue", ACC.agenteA, { demand_id: DM.entregue, title: "Item" }, "PERMISSION_DENIED"],
    ["solicitante em demanda que não pediu", ACC.solicitanteA, { demand_id: DM.x, title: "Item" }, "NOT_FOUND"],
  ];
  for (const [label, user, args, expected] of refusals) {
    const r = await call(user, "create_subtask", args);
    check(`${label}: recusado, nenhum item e nenhum evento`, expected.split("|").includes(code(r)) && state() === before, `${code(r)}${sc(r).detail ? " · " + String(sc(r).detail).slice(0, 100) : ""}`);
  }
  check("as chaves dos pedidos recusados não ficaram registradas", count(`mcp_idempotency_keys where idempotency_key like 'mcp29-branco-%'`) === 0);
  const own = await call(ACC.solicitanteA, "create_subtask", { demand_id: DM.doSolicitante, title: "Item do solicitante" });
  check("solicitante cria item na demanda que ele mesmo pediu (regra da MCP-20, mantida)", code(own) === "OK" && sc(own).subtask.demand_id === DM.doSolicitante);
}

// ───────────────────────────────────────────────────────────────── B. concluir
section("B. toggle_subtask — estado desejado, sem evento repetido");
{
  const app = direct(ACC.agenteA);
  const e0 = nEvents();
  await app.from("demand_subtasks").update({ completed: true }).eq("id", SB.c);
  const u1 = sub(SB.c).updated_at;
  await app.from("demand_subtasks").update({ completed: true }).eq("id", SB.c);
  const u2 = sub(SB.c).updated_at;
  out.push(`antes | gravar "concluída" duas vezes pela API de dados: ${nEvents() - e0} eventos, data de alteração ${u1} → ${u2}`);
  check("o defeito de referência existe no banco: o mesmo estado gravado duas vezes gera dois eventos", nEvents() - e0 === 2 && u1 !== u2);

  const start = nEvents();
  const first = await call(ACC.agenteA, "toggle_subtask", { subtask_id: SB.a, completed: true });
  const after = sub(SB.a);
  check("definir como concluída confirma e gera um evento", code(first) === "OK" && sc(first).effect === "confirmed" && sc(first).subtask.completed === true && after.completed === true && nEvents() - start === 1);
  const reps = [await call(ACC.agenteA, "toggle_subtask", { subtask_id: SB.a, completed: true }), await call(ACC.agente2, "toggle_subtask", { subtask_id: SB.a, completed: true }), await call(ACC.adminA, "toggle_subtask", { subtask_id: SB.a, completed: true })];
  check("aplicar o mesmo estado mais três vezes (duas por outras contas): já aplicado, nenhum evento novo, mesma data de alteração",
    reps.every((r) => code(r) === "OK" && sc(r).effect === "already_applied" && sc(r).subtask.completed === true) && nEvents() - start === 1 && sub(SB.a).updated_at === after.updated_at,
    `eventos do item: ${events(`subtask_id = '${SB.a}'`)} · alterado em ${sub(SB.a).updated_at}`);
  out.push("evidência | resposta da repetição (toggle_subtask):", "  " + JSON.stringify({ effect: sc(reps[0]).effect, subtask: sc(reps[0]).subtask }));
  const already = await call(ACC.agenteA, "toggle_subtask", { subtask_id: SB.b, completed: true });
  check("é estado desejado, não inversão: pedir 'concluída' para item já concluído não reabre nem grava", sc(already).effect === "already_applied" && sub(SB.b).completed === true && events(`subtask_id = '${SB.b}'`) === "");
  const e1 = nEvents();
  const burst = await Promise.all(Array.from({ length: 12 }, (_x, i) => call(i % 2 ? ACC.agenteA : ACC.agente2, "toggle_subtask", { subtask_id: SB.b, completed: false })));
  check("12 chamadas iguais ao mesmo tempo: uma grava, as outras respondem já aplicado, um evento só",
    burst.every((r) => code(r) === "OK") && burst.filter((r) => sc(r).effect === "confirmed").length === 1 && nEvents() - e1 === 1 && sub(SB.b).completed === false,
    `confirmadas: ${burst.filter((r) => sc(r).effect === "confirmed").length} · já aplicadas: ${burst.filter((r) => sc(r).effect === "already_applied").length} · eventos: ${nEvents() - e1}`);
  const back = await call(ACC.agenteA, "toggle_subtask", { subtask_id: SB.a, completed: false });
  check("reabrir confirma e gera um evento", sc(back).effect === "confirmed" && sub(SB.a).completed === false && events(`subtask_id = '${SB.a}'`) === "UPDATE,UPDATE");
}

// ───────────────────────────────────────────────────────────────── C. editar
section("C. update_subtask — ID preservado, título validado e papel");
{
  const outsider = await direct(ACC.soZ).from("demand_subtasks").update({ title: "Alterado por quem não participa do quadro" }).eq("id", SB.papel).select("id");
  out.push(`antes | pessoa da equipe que não participa do quadro edita a subtarefa pela API de dados: ${outsider.data?.length ? "aceito" : "sem efeito (o banco não devolve linha nem erro)"}`);
  check("referência: a regra do banco passa pela leitura da demanda — quem não enxerga a demanda não altera a subtarefa, e a API de dados não dá erro", !outsider.error && (outsider.data?.length ?? 0) === 0 && sub(SB.papel).title === "Item do teste de papel");
  sql(`update demand_subtasks set title = 'Item do teste de papel' where id = '${SB.papel}'`);

  const b0 = sub(SB.a);
  const e0 = nEvents();
  const first = await call(ACC.agenteA, "update_subtask", { subtask_id: SB.a, title: "  Item A revisado " });
  const b1 = sub(SB.a);
  check("editar troca só o título (sem espaços nas pontas): mesmo ID, demanda, posição, conclusão e data de criação",
    code(first) === "OK" && sc(first).effect === "confirmed" && sc(first).subtask.id === SB.a && b1.title === "Item A revisado"
    && b1.demand_id === b0.demand_id && b1.sort_order === b0.sort_order && b1.completed === b0.completed && b1.created_at === b0.created_at && count("demand_subtasks where title like 'Item A%'") === 1);
  const same = [await call(ACC.agenteA, "update_subtask", { subtask_id: SB.a, title: "Item A revisado" }), await call(ACC.agente2, "update_subtask", { subtask_id: SB.a, title: " Item A revisado  " })];
  check("o mesmo título de novo: já aplicado, nenhum evento novo", same.every((r) => sc(r).effect === "already_applied") && nEvents() - e0 === 1 && sub(SB.a).updated_at === b1.updated_at);

  const before = state();
  const refusals: Array<[string, string, Record<string, unknown>, string]> = [
    ["título só com espaços", ACC.agenteA, { subtask_id: SB.a, title: "    " }, "VALIDATION"],
    ["pessoa da equipe que não participa do quadro", ACC.soZ, { subtask_id: SB.papel, title: "Tomado" }, "NOT_FOUND"],
    ["solicitante em demanda que não pediu", ACC.solicitanteA, { subtask_id: SB.papel, title: "Tomado" }, "NOT_FOUND"],
    ["conta de outra equipe", ACC.adminB, { subtask_id: SB.papel, title: "Tomado" }, "NOT_FOUND"],
    ["subtarefa de outra equipe", ACC.agenteA, { subtask_id: SB.y, title: "Tomado" }, "NOT_FOUND"],
    ["subtarefa inexistente", ACC.agenteA, { subtask_id: SB.inexistente, title: "Tomado" }, "NOT_FOUND"],
  ];
  const got: any[] = [];
  for (const [label, user, args, expected] of refusals) {
    const r = await call(user, "update_subtask", args); got.push(r);
    check(`${label}: ${expected}, item intacto e nenhum evento`, code(r) === expected && state() === before, `${code(r)}${sc(r).detail ? " · " + String(sc(r).detail).slice(0, 90) : ""}`);
  }
  check("as recusas de acesso têm o mesmo texto da subtarefa inexistente e não citam título", new Set(got.slice(1).map((r) => sc(r).detail)).size === 1 && got.every((r) => !/Item (do teste|da outra)/.test(JSON.stringify(sc(r)))));
  const admin = await call(ACC.adminA, "update_subtask", { subtask_id: SB.papel, title: "Item editado pelo administrador" });
  check("administrador e agente do quadro editam", code(admin) === "OK" && sc(admin).effect === "confirmed");
}

// ───────────────────────────────────────────────────────────────── D. excluir
section("D. delete_subtask — alvo confirmado, efeito do item e repetição");
{
  const before = state();
  const denied: Array<[string, string, string]> = [
    ["pessoa da equipe que não participa do quadro", ACC.soZ, SB.papel], ["solicitante em demanda que não pediu", ACC.solicitanteA, SB.papel],
    ["conta de outra equipe", ACC.adminB, SB.papel], ["subtarefa de outra equipe", ACC.agenteA, SB.y], ["subtarefa inexistente", ACC.agenteA, SB.inexistente],
  ];
  for (const [label, user, id] of denied) {
    const r = await call(user, "delete_subtask", { subtask_id: id });
    check(`${label}: NOT_FOUND, sem pedido de confirmação, nada excluído`, code(r) === "NOT_FOUND" && !sc(r).confirmation && state() === before, code(r));
  }
  const ask = await call(ACC.agenteA, "delete_subtask", { subtask_id: SB.c });
  check("a primeira chamada não exclui: pede confirmação e nomeia o alvo (item e demanda)", code(ask) === "CONFIRMATION_REQUIRED" && state() === before && /Item C/.test(JSON.stringify(sc(ask).confirmation ?? {})),
    JSON.stringify(sc(ask).confirmation?.target ?? sc(ask).confirmation?.summary ?? "").slice(0, 140));
  const token = sc(ask).confirmation?.token;
  const wrongTarget = await call(ACC.agenteA, "delete_subtask", { subtask_id: SB.papel, confirmation_token: token });
  const wrongUser = await call(ACC.agente2, "delete_subtask", { subtask_id: SB.c, confirmation_token: token });
  check("o código de um item não exclui outro item, nem vale para outra conta", code(wrongTarget) !== "OK" && code(wrongUser) !== "OK" && state() === before, `${code(wrongTarget)} · ${code(wrongUser)}`);

  const others = sql(`select md5(string_agg(s::text, '|' order by id)) from demand_subtasks s where id <> '${SB.c}'`);
  const total = count("demand_subtasks"), e0 = nEvents();
  const done = await call(ACC.agenteA, "delete_subtask", { subtask_id: SB.c, confirmation_token: token });
  check("com o código, exclui e informa só o item afetado (ID, título, demanda)",
    code(done) === "OK" && sc(done).effect === "confirmed" && sc(done).deleted_id === SB.c && sc(done).deleted_count === 1 && sc(done).subtask?.id === SB.c && sc(done).subtask?.title === "Item C" && sc(done).demand_id === DM.x);
  check("no banco saiu exatamente um item, os demais estão idênticos, e houve um evento de exclusão",
    count("demand_subtasks") === total - 1 && sub(SB.c) === null && sql(`select md5(string_agg(s::text, '|' order by id)) from demand_subtasks s`) === others && nEvents() - e0 === 1 && events(`subtask_id = '${SB.c}'`).endsWith("DELETE"),
    `itens ${total} → ${count("demand_subtasks")} · eventos do item: ${events(`subtask_id = '${SB.c}'`)}`);
  out.push("evidência | resposta da exclusão (delete_subtask):", "  " + JSON.stringify({ effect: sc(done).effect, deleted_id: sc(done).deleted_id, deleted_count: sc(done).deleted_count, demand_id: sc(done).demand_id, subtask: sc(done).subtask }));
  const after = state();
  const reuse = await call(ACC.agenteA, "delete_subtask", { subtask_id: SB.c, confirmation_token: token });
  const repeat = await call(ACC.agenteA, "delete_subtask", { subtask_id: SB.c });
  check("repetir (com o mesmo código ou sem código) não declara outra exclusão: NOT_FOUND, efeito nenhum, nenhum evento",
    [reuse, repeat].every((r) => code(r) === "NOT_FOUND" && sc(r).effect === "none" && sc(r).deleted_id === undefined) && state() === after);
  sql(`insert into demand_subtasks (id, demand_id, title, sort_order) values ('${S(50)}', '${DM.x}', 'Item disputado', 20)`);
  const e1 = nEvents();
  const t2 = await Promise.all(Array.from({ length: 6 }, async (_x, i) => confirmed(i % 2 ? ACC.agenteA : ACC.agente2, "delete_subtask", { subtask_id: S(50) })));
  check("6 exclusões simultâneas do mesmo item: uma confirma, as outras respondem que não há o que excluir, um evento de exclusão",
    t2.filter((r) => code(r) === "OK").length === 1 && t2.filter((r) => code(r) === "NOT_FOUND").length === 5 && events(`subtask_id = '${S(50)}'`) === "INSERT,DELETE" && nEvents() - e1 === 1,
    `confirmadas: ${t2.filter((r) => code(r) === "OK").length} · sem efeito: ${t2.filter((r) => code(r) === "NOT_FOUND").length}`);
}

// ───────────────────────────────────────────────────────────────── E. ciclo completo
section("E. ciclo completo — contagem de itens e eventos");
{
  const rows: string[] = [];
  const items = () => count(`demand_subtasks where demand_id = '${DM.posicao}' and title like 'Ciclo%'`);
  let id = "";
  const ev = () => (id ? events(`subtask_id = '${id}'`) : "");
  const step = async (label: string, fn: () => Promise<any>) => { const r = await fn(); if (!id) id = sc(r).subtask?.id ?? ""; rows.push(`${label.padEnd(44)} | ${String(code(r) === "OK" ? sc(r).effect ?? (sc(r).idempotency?.replayed ? "repetição" : "criado") : code(r)).padEnd(16)} | itens ${items()} | eventos ${ev() || "—"}`); return r; };
  const key = { demand_id: DM.posicao, title: "Ciclo completo", idempotency_key: "mcp29-ciclo-0001" };
  await step("1. criar (com chave)", () => call(ACC.agenteA, "create_subtask", key));
  await step("2. repetir a criação (mesma chave)", () => call(ACC.agenteA, "create_subtask", key));
  await step("3. concluir", () => call(ACC.agenteA, "toggle_subtask", { subtask_id: id, completed: true }));
  await step("4. concluir de novo", () => call(ACC.agenteA, "toggle_subtask", { subtask_id: id, completed: true }));
  await step("5. renomear", () => call(ACC.agenteA, "update_subtask", { subtask_id: id, title: "Ciclo completo revisado" }));
  await step("6. renomear com o mesmo título", () => call(ACC.agenteA, "update_subtask", { subtask_id: id, title: "Ciclo completo revisado" }));
  await step("7. reabrir", () => call(ACC.agenteA, "toggle_subtask", { subtask_id: id, completed: false }));
  await step("8. excluir (com confirmação)", () => confirmed(ACC.agenteA, "delete_subtask", { subtask_id: id }));
  await step("9. excluir de novo", () => confirmed(ACC.agenteA, "delete_subtask", { subtask_id: id }));
  out.push("evidência | ciclo completo (passo | efeito | itens na demanda | eventos gravados do item):", ...rows.map((r) => "  " + r));
  check("9 chamadas, 5 gravações: INSERT, UPDATE, UPDATE, UPDATE, DELETE — nenhuma repetição gravou e a lista termina sem o item", ev() === "INSERT,UPDATE,UPDATE,UPDATE,DELETE" && items() === 0, ev());
}

out.unshift(`MCP-29 — gravações de subtarefas no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
process.stdout.write(report);
process.exit(failed ? 1 : 0);
