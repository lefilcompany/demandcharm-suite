/**
 * MCP-27 — mover, acompanhar, deixar de acompanhar e arquivar, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas, as regras de acesso e os gatilhos de etapa, entrega, lixeira e
 * dependência copiados do SoMA+ (fixtures/transicoes-apoio.sql). Os handlers das fontes rodam como no servidor
 * (trava, identidade, permissão, confirmação e contrato), com a sessão de contas fictícias. As linhas "antes"
 * repetem, pela API de dados local, a gravação que a ferramenta fazia antes desta issue, para mostrar o defeito.
 * Nada aqui toca o banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql e2e/mcp/fixtures/demandas-apoio.sql \
 *     docs/mcp/sql/MCP-14-isolamento-do-resumo.sql docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql \
 *     docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql e2e/mcp/fixtures/historico-apoio.sql \
 *     docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql e2e/mcp/fixtures/transicoes-apoio.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/transicoes.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp27.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres";
delete process.env.SOMA_MCP_RELEASED_TOOLS; delete process.env.SOMA_MCP_SUSPENDED_TOOLS;
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp27.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp27.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) if (!process.env.MCP27_DEBUG) console[m] = () => {};

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACC = { adminA: U(1), agenteA: U(3), solicitanteA: U(4), coordA: U(7), agente2: U(8), soZ: U(9), adminB: U(10) };
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_Y = U(202), BOARD_Z = U(203);
const ST = { iniciar: U(301), fazendo: U(302), entregue: U(303), aprovacao: U(304), pausado: U(305), triagem: U(306) };
const LINK_INICIAR_X = U(351);
const D = (n: number) => U(100000 + n);
const DM = { mover: D(1), entregar: D(3), lixeira: D(4), pessoas: D(5), semPrincipal: D(6), arquivar: D(7), restaurar: D(8), disputaMover: D(9), disputaArquivar: D(10), disputaSeguidor: D(11), sub: D(12), dep: D(13), antes: D(14), papel: D(15), troca: D(16), outraEquipe: D(20), inexistente: D(99) };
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
const direct = (user: string) => createClient("http://mcp27.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
const row = (d: string) => JSON.parse(sql(`select row_to_json(x) from (select d.status_id, s.name as stage, d.status_changed_at, d.status_changed_by, d.delivered_at, d.archived, d.archived_at, d.trash_expires_at, d.updated_at from demands d join demand_statuses s on s.id = d.status_id where d.id = '${d}') x`));
const who = (u: string) => Object.entries(ACC).find(([, v]) => v === u)?.[0] ?? "outra";
const links = (d: string): string => sql(`select coalesce(string_agg(user_id || ':' || case when is_primary then 'principal' else 'seguidor' end || ':' || to_char(assigned_at at time zone 'UTC', 'HH24:MI:SS.US'), ',' order by user_id), '') from demand_assignees where demand_id = '${d}'`)
  .split(",").filter(Boolean).map((p) => { const [u, r, ...t] = p.split(":"); return `${who(u)}:${r}@${t.join(":")}`; }).join(" ");
const roles = (d: string) => links(d).replace(/@\S+/g, "");
const same = (a: string | null, b: string | null) => !!a && !!b && new Date(a).getTime() === new Date(b).getTime();

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

// ───────────────────────────────────────────────────────────────── massa
const old = "2026-12-01 10:00:00+00";
sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, board_statuses, demand_statuses, demands, demand_assignees, demand_dependencies, demand_due_date_changes cascade;
insert into profiles (id, full_name) select u, 'Pessoa fictícia ' || row_number() over () from unnest(array[${Object.values(ACC).map((u) => `'${u}'`).join(",")}]::uuid[]) u;
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'CODIGO-FICTICIO-A', '${ACC.adminA}'), ('${TEAM_B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B', '${ACC.adminB}');
insert into team_members (team_id, user_id, role) values
  ('${TEAM_A}','${ACC.adminA}','executor'), ('${TEAM_A}','${ACC.agenteA}','executor'), ('${TEAM_A}','${ACC.solicitanteA}','requester'),
  ('${TEAM_A}','${ACC.coordA}','executor'), ('${TEAM_A}','${ACC.agente2}','executor'), ('${TEAM_A}','${ACC.soZ}','executor'), ('${TEAM_B}','${ACC.adminB}','admin');
insert into boards (id, team_id, name, created_by) values ('${BOARD_X}', '${TEAM_A}', 'Quadro X', '${ACC.adminA}'), ('${BOARD_Z}', '${TEAM_A}', 'Quadro Z', '${ACC.adminA}'), ('${BOARD_Y}', '${TEAM_B}', 'Quadro Y', '${ACC.adminB}');
insert into board_members (board_id, user_id, role) values
  ('${BOARD_X}','${ACC.adminA}','admin'), ('${BOARD_X}','${ACC.coordA}','moderator'), ('${BOARD_X}','${ACC.agenteA}','executor'), ('${BOARD_X}','${ACC.agente2}','executor'), ('${BOARD_X}','${ACC.solicitanteA}','requester'),
  ('${BOARD_Z}','${ACC.adminA}','admin'), ('${BOARD_Z}','${ACC.soZ}','executor'), ('${BOARD_Y}','${ACC.adminB}','admin');
insert into demand_statuses (id, name, color) values ('${ST.iniciar}', 'A Iniciar', '#111111'), ('${ST.fazendo}', 'Fazendo', '#222222'), ('${ST.entregue}', 'Entregue', '#333333'),
  ('${ST.aprovacao}', 'Aprovação Interna', '#444444'), ('${ST.pausado}', 'Pausado', '#555555'), ('${ST.triagem}', 'Triagem', '#666666');
insert into board_statuses (id, board_id, status_id, position, is_active, visible_to_roles) values
  ('${LINK_INICIAR_X}', '${BOARD_X}', '${ST.iniciar}', 1, true, null), (gen_random_uuid(), '${BOARD_X}', '${ST.fazendo}', 2, true, null),
  (gen_random_uuid(), '${BOARD_X}', '${ST.aprovacao}', 3, true, array['admin','moderator']), (gen_random_uuid(), '${BOARD_X}', '${ST.entregue}', 4, true, null),
  (gen_random_uuid(), '${BOARD_X}', '${ST.pausado}', 5, false, null),
  (gen_random_uuid(), '${BOARD_Z}', '${ST.triagem}', 1, true, null), (gen_random_uuid(), '${BOARD_Z}', '${ST.entregue}', 2, true, null),
  (gen_random_uuid(), '${BOARD_Y}', '${ST.iniciar}', 1, true, null), (gen_random_uuid(), '${BOARD_Y}', '${ST.entregue}', 2, true, null);
insert into demands (id, title, team_id, board_id, status_id, priority, created_by, created_at, updated_at, status_changed_at, status_changed_by, board_sequence_number, is_overdue)
  select id, 'Demanda fictícia ' || n, '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'média', '${ACC.adminA}', '${old}', '${old}', '${old}', '${ACC.adminA}', n, false
  from unnest(array[${[DM.mover, DM.entregar, DM.lixeira, DM.pessoas, DM.semPrincipal, DM.arquivar, DM.restaurar, DM.disputaMover, DM.disputaArquivar, DM.disputaSeguidor, DM.sub, DM.dep, DM.antes, DM.papel, DM.troca].map((d) => `'${d}'`).join(",")}]::uuid[]) with ordinality as t(id, n);
update demands set title = 'Título reservado da dependência' where id = '${DM.dep}';
update demands set parent_demand_id = '${DM.mover}' where id = '${DM.sub}';
insert into demand_dependencies (demand_id, depends_on_demand_id) values ('${DM.sub}', '${DM.dep}');
update demands set archived = true, archived_at = '2026-12-10 09:00:00+00', trash_expires_at = '2027-01-09 09:00:00+00' where id = '${DM.lixeira}';
insert into demands (id, title, team_id, board_id, status_id, priority, created_by, created_at, board_sequence_number, is_overdue) values
  ('${DM.outraEquipe}', 'Demanda da outra equipe', '${TEAM_B}', '${BOARD_Y}', '${ST.iniciar}', 'média', '${ACC.adminB}', '${old}', 1, false);
insert into demand_assignees (demand_id, user_id, is_primary, assigned_at) values
  ('${DM.pessoas}', '${ACC.agenteA}', true, '${old}'), ('${DM.pessoas}', '${ACC.coordA}', false, '${old}'),
  ('${DM.semPrincipal}', '${ACC.coordA}', false, '${old}'), ('${DM.antes}', '${ACC.agenteA}', true, '${old}'),
  ('${DM.troca}', '${ACC.agenteA}', true, '${old}'), ('${DM.troca}', '${ACC.coordA}', false, '${old}');
`);

// ───────────────────────────────────────────────────────────────── A. mover
section("A. move_demand — estado repetido, etapa do quadro e regra de entrega");
{
  // antes: a gravação que a ferramenta fazia (etapa + data enviada pelo servidor), repetida para a mesma etapa
  const app = direct(ACC.agenteA);
  await app.from("demands").update({ status_id: ST.fazendo, status_changed_at: "2026-12-29T10:00:00.000Z", status_changed_by: ACC.agenteA }).eq("id", DM.antes);
  const b1 = row(DM.antes).status_changed_at;
  await app.from("demands").update({ status_id: ST.fazendo, status_changed_at: "2026-12-29T11:30:00.000Z", status_changed_by: ACC.agenteA }).eq("id", DM.antes);
  const b2 = row(DM.antes).status_changed_at;
  out.push(`antes | repetir a gravação antiga para a mesma etapa desloca a data da transição: ${b1} → ${b2}`);
  check("o defeito de referência existe no banco: a data enviada numa repetição é aceita", !same(b1, b2));
  await app.from("demands").update({ status_id: ST.triagem, status_changed_at: "2026-12-29T12:00:00.000Z" }).eq("id", DM.antes);
  out.push(`antes | gravar a etapa de outro quadro não dá erro: o banco troca em silêncio e a demanda vai para "${row(DM.antes).stage}"`);
  check("o defeito de referência existe no banco: etapa de outro quadro é trocada em silêncio, sem recusa", row(DM.antes).stage === "A Iniciar");

  const t0 = row(DM.mover);
  const first = await call(ACC.agenteA, "move_demand", { demand_id: DM.mover, status_id: ST.fazendo });
  const t1 = row(DM.mover);
  check("mover para uma etapa ativa do próprio quadro confirma, com a data do banco e quem moveu",
    code(first) === "OK" && sc(first).effect === "confirmed" && t1.stage === "Fazendo" && !same(t0.status_changed_at, t1.status_changed_at)
    && same(sc(first).transition.changed_at, t1.status_changed_at) && t1.status_changed_by === ACC.agenteA && sc(first).transition.from_stage === "A Iniciar", `${t0.status_changed_at} → ${t1.status_changed_at}`);
  const repeats = [];
  for (let i = 0; i < 3; i++) repeats.push(await call(i === 1 ? ACC.coordA : ACC.agenteA, "move_demand", { demand_id: DM.mover, status_id: ST.fazendo }));
  const t2 = row(DM.mover);
  check("três repetições (uma por outra conta): já aplicado, sem nova data, sem trocar quem moveu e sem nenhuma gravação na demanda",
    repeats.every((r) => code(r) === "OK" && sc(r).effect === "already_applied" && sc(r).transition.changed === false && same(sc(r).transition.changed_at, t1.status_changed_at))
    && JSON.stringify(t2) === JSON.stringify(t1), `transição ${t2.status_changed_at} · alterada em ${t2.updated_at}`);
  out.push("evidência | resposta da repetição (move_demand):", "  " + JSON.stringify({ effect: sc(repeats[0]).effect, transition: sc(repeats[0]).transition }));

  const refusals: Array<[string, string, string]> = [
    ["de outro quadro da mesma equipe (conta participa dos dois)", ACC.adminA, ST.triagem], ["inativa no quadro", ACC.adminA, ST.pausado],
    ["inexistente", ACC.adminA, U(777)], ["oculta para o papel de agente", ACC.agenteA, ST.aprovacao], ["informada pelo ID do vínculo", ACC.adminA, LINK_INICIAR_X],
  ];
  for (const [label, user, status_id] of refusals) {
    const r = await call(user, "move_demand", { demand_id: DM.mover, status_id });
    check(`etapa ${label}: VALIDATION e a demanda fica intacta`, code(r) === "VALIDATION" && JSON.stringify(row(DM.mover)) === JSON.stringify(t1), String(sc(r).detail).slice(0, 60));
  }
  const coord = await call(ACC.coordA, "move_demand", { demand_id: DM.mover, status_id: ST.aprovacao });
  check("a etapa oculta para o agente vale para a coordenadora", code(coord) === "OK" && row(DM.mover).stage === "Aprovação Interna");

  const dep = await call(ACC.agenteA, "move_demand", { demand_id: DM.sub, status_id: ST.fazendo });
  check("subdemanda com dependência não entregue: recusa de validação, sem o título da outra demanda e sem gravar",
    code(dep) === "VALIDATION" && !JSON.stringify(sc(dep)).includes("Título reservado") && row(DM.sub).stage === "A Iniciar", String(sc(dep).detail).slice(0, 70));

  const deliver = await call(ACC.agenteA, "move_demand", { demand_id: DM.entregar, status_id: ST.entregue });
  const e1 = row(DM.entregar);
  check("entrar em Entregue grava a data de entrega do banco e a resposta a devolve", code(deliver) === "OK" && e1.stage === "Entregue" && !!e1.delivered_at && same(sc(deliver).transition.delivered_at, e1.delivered_at));
  const again = await call(ACC.agenteA, "move_demand", { demand_id: DM.entregar, status_id: ST.entregue });
  const leave = await call(ACC.adminA, "move_demand", { demand_id: DM.entregar, status_id: ST.fazendo });
  check("repetir a entrega responde já aplicado; tirar a demanda de Entregue é recusado; data de entrega e de transição intactas",
    code(again) === "OK" && sc(again).effect === "already_applied" && code(leave) === "PERMISSION_DENIED" && JSON.stringify(row(DM.entregar)) === JSON.stringify(e1));

  const trashed = await call(ACC.agenteA, "move_demand", { demand_id: DM.lixeira, status_id: ST.fazendo });
  check("demanda na lixeira não muda de etapa", code(trashed) === "VALIDATION" && row(DM.lixeira).stage === "A Iniciar");
  const requester = await call(ACC.solicitanteA, "move_demand", { demand_id: DM.arquivar, status_id: ST.fazendo });
  const hidden = await call(ACC.adminA, "move_demand", { demand_id: DM.outraEquipe, status_id: ST.iniciar });
  const absent = await call(ACC.adminA, "move_demand", { demand_id: DM.inexistente, status_id: ST.iniciar });
  check("solicitante não move; demanda de outra equipe e inexistente recebem a mesma recusa", code(requester) !== "OK" && row(DM.arquivar).stage === "A Iniciar" && code(hidden) === "NOT_FOUND" && code(absent) === "NOT_FOUND" && sc(hidden).detail === sc(absent).detail, `solicitante: ${code(requester)}`);

  // concorrência real: 20 chamadas iguais ao mesmo tempo
  const race = await Promise.all(Array.from({ length: 20 }, (_, i) => call(i % 2 ? ACC.agenteA : ACC.coordA, "move_demand", { demand_id: DM.disputaMover, status_id: ST.fazendo })));
  const r1 = row(DM.disputaMover);
  const confirmedCount = race.filter((r) => sc(r).effect === "confirmed").length;
  check("20 chamadas iguais ao mesmo tempo: uma grava, as outras respondem já aplicado, todas com a mesma data de transição",
    confirmedCount === 1 && race.every((r) => code(r) === "OK" && same(sc(r).transition.changed_at, r1.status_changed_at)) && r1.stage === "Fazendo",
    `confirmadas ${confirmedCount} · já aplicadas ${race.filter((r) => sc(r).effect === "already_applied").length} · outras ${race.filter((r) => code(r) !== "OK").map(code).join(",") || 0}`);
}

// ───────────────────────────────────────────────────────────────── B. seguidores
section("B. add_follower e remove_follower — o responsável é preservado");
{
  // antes: o incluir-ou-atualizar que a ferramenta fazia, com a responsável como seguidora
  await direct(ACC.adminA).from("demand_assignees").upsert({ demand_id: DM.antes, user_id: ACC.agenteA, is_primary: false }, { onConflict: "demand_id,user_id" });
  out.push(`antes | incluir a responsável como seguidora pelo incluir-ou-atualizar antigo: ${roles(DM.antes)} (a demanda fica sem responsável)`);
  check("o defeito de referência existe no banco: o incluir-ou-atualizar rebaixa o responsável", roles(DM.antes) === "agenteA:seguidor");

  const before = links(DM.pessoas);
  const asFollower = await call(ACC.adminA, "add_follower", { demand_id: DM.pessoas, user_id: ACC.agenteA });
  check("responsável adicionada como seguidora: permanece principal, já aplicado com aviso, nenhum vínculo alterado",
    code(asFollower) === "OK" && sc(asFollower).effect === "already_applied" && sc(asFollower).role === "responsible" && sc(asFollower).assignee.is_primary === true
    && sc(asFollower).warnings.length === 1 && links(DM.pessoas) === before, roles(DM.pessoas));
  out.push("evidência | resposta (add_follower com a responsável):", "  " + JSON.stringify({ effect: sc(asFollower).effect, role: sc(asFollower).role, already_linked: sc(asFollower).already_linked, warnings: sc(asFollower).warnings }));
  const existing = await call(ACC.adminA, "add_follower", { demand_id: DM.pessoas, user_id: ACC.coordA });
  check("seguidora já ligada: já aplicado, mesma data do vínculo", code(existing) === "OK" && sc(existing).effect === "already_applied" && sc(existing).role === "follower" && links(DM.pessoas) === before);

  const added = await call(ACC.agenteA, "add_follower", { demand_id: DM.pessoas, user_id: ACC.agente2 });
  check("pessoa nova do quadro: incluída como seguidora, responsável intacta", code(added) === "OK" && sc(added).effect === "confirmed" && sc(added).role === "follower" && roles(DM.pessoas) === "agenteA:principal coordA:seguidor agente2:seguidor", roles(DM.pessoas));
  const afterAdd = links(DM.pessoas);
  const outside = await call(ACC.adminA, "add_follower", { demand_id: DM.pessoas, user_id: ACC.soZ });
  const ghost = await call(ACC.adminA, "add_follower", { demand_id: DM.pessoas, user_id: U(888) });
  const otherTeam = await call(ACC.adminA, "add_follower", { demand_id: DM.pessoas, user_id: ACC.adminB });
  check("pessoa da equipe que não participa do quadro, pessoa de outra equipe e pessoa inexistente: mesma recusa, nada incluído",
    [outside, ghost, otherTeam].every((r) => code(r) === "VALIDATION" && sc(r).detail === sc(outside).detail) && links(DM.pessoas) === afterAdd);
  const req = await call(ACC.solicitanteA, "add_follower", { demand_id: DM.pessoas, user_id: ACC.solicitanteA });
  check("solicitante que não criou a demanda não inclui ninguém", code(req) !== "OK" && links(DM.pessoas) === afterAdd, code(req));
  const hidden = await call(ACC.adminA, "add_follower", { demand_id: DM.outraEquipe, user_id: ACC.adminB });
  const absent = await call(ACC.adminA, "add_follower", { demand_id: DM.inexistente, user_id: ACC.adminB });
  check("demanda de outra equipe e inexistente: mesma recusa", code(hidden) === "NOT_FOUND" && sc(hidden).detail === sc(absent).detail && roles(DM.outraEquipe) === "");
  const trashed = await call(ACC.adminA, "add_follower", { demand_id: DM.lixeira, user_id: ACC.agente2 });
  check("demanda na lixeira não recebe acompanhante", code(trashed) === "VALIDATION" && roles(DM.lixeira) === "");

  const race = await Promise.all(Array.from({ length: 20 }, (_, i) => call(i % 2 ? ACC.agenteA : ACC.adminA, "add_follower", { demand_id: DM.disputaSeguidor, user_id: ACC.agente2 })));
  check("20 inclusões iguais ao mesmo tempo: um vínculo só, uma confirmada e as demais já aplicadas",
    roles(DM.disputaSeguidor) === "agente2:seguidor" && race.filter((r) => sc(r).effect === "confirmed").length === 1 && race.every((r) => code(r) === "OK"),
    `confirmadas ${race.filter((r) => sc(r).effect === "confirmed").length} · já aplicadas ${race.filter((r) => sc(r).effect === "already_applied").length}`);

  out.push(`comparação | vínculos antes da retirada: ${roles(DM.pessoas)}`);
  const removePrimary = await call(ACC.adminA, "remove_follower", { demand_id: DM.pessoas, user_id: ACC.agenteA });
  check("pedir a retirada da responsável: recusa, vínculos intactos", code(removePrimary) === "VALIDATION" && links(DM.pessoas) === afterAdd, String(sc(removePrimary).detail).slice(0, 60));
  const removed = await call(ACC.adminA, "remove_follower", { demand_id: DM.pessoas, user_id: ACC.coordA });
  const afterRemove = links(DM.pessoas);
  check("retirar a seguidora: confirma, informa a responsável e só aquele vínculo sai",
    code(removed) === "OK" && sc(removed).deleted_id === ACC.coordA && sc(removed).responsible_user_id === ACC.agenteA && sc(removed).remaining_people === 2 && roles(DM.pessoas) === "agenteA:principal agente2:seguidor");
  out.push(`comparação | vínculos depois da retirada: ${roles(DM.pessoas)}`);
  const repeat = await call(ACC.adminA, "remove_follower", { demand_id: DM.pessoas, user_id: ACC.coordA });
  check("repetir a retirada não confirma outra e nada muda", code(repeat) === "NOT_FOUND" && sc(repeat).effect === "none" && links(DM.pessoas) === afterRemove);
  const last = await call(ACC.adminA, "remove_follower", { demand_id: DM.semPrincipal, user_id: ACC.coordA });
  check("única pessoa de uma demanda sem responsável marcado não é retirada", code(last) === "VALIDATION" && roles(DM.semPrincipal) === "coordA:seguidor");
  const hiddenR = await call(ACC.adminA, "remove_follower", { demand_id: DM.outraEquipe, user_id: ACC.adminB });
  check("demanda de outra equipe: NOT_FOUND", code(hiddenR) === "NOT_FOUND");

  // concorrência real: retirar a seguidora enquanto ela é promovida a responsável (assign_demand, MCP-09)
  let withoutPrimary = 0, removedPrimary = 0; const seen: Record<string, number> = {};
  for (let i = 0; i < 20; i++) {
    sql(`set session_replication_role = replica; delete from demand_assignees where demand_id = '${DM.troca}';
      insert into demand_assignees (demand_id, user_id, is_primary) values ('${DM.troca}', '${ACC.agenteA}', true), ('${DM.troca}', '${ACC.coordA}', false);`);
    const [rm, as] = await Promise.all([
      call(ACC.adminA, "remove_follower", { demand_id: DM.troca, user_id: ACC.coordA }),
      call(ACC.agente2, "assign_demand", { demand_id: DM.troca, user_id: ACC.coordA }),
    ]);
    const end = roles(DM.troca);
    if (!/principal/.test(end)) withoutPrimary++;
    // a retirada confirmada só vale se quem saiu era seguidora naquele instante: a responsável final continua lá
    if (code(rm) === "OK" && code(as) === "OK" && !/coordA:principal/.test(end)) removedPrimary++;
    const key = `retirada ${code(rm)} · troca ${code(as)} → ${end}`; seen[key] = (seen[key] ?? 0) + 1;
  }
  check("20 rodadas de retirada × promoção simultâneas: a demanda nunca fica sem responsável e a promovida nunca é retirada", withoutPrimary === 0 && removedPrimary === 0, `sem responsável ${withoutPrimary} · responsável retirada ${removedPrimary}`);
  for (const [k, n] of Object.entries(seen)) note(`${n}× ${k}`);
}

// ───────────────────────────────────────────────────────────────── C. arquivar e restaurar
section("C. archive_demand — primeira data preservada e restauração");
{
  // antes: a gravação antiga (data enviada pelo servidor) repetida sobre uma demanda que já está na lixeira
  const app = direct(ACC.agenteA);
  await app.from("demands").update({ archived: true, archived_at: "2026-12-29T09:00:00.000Z" }).eq("id", DM.antes);
  const b1 = row(DM.antes).archived_at;
  await app.from("demands").update({ archived: true, archived_at: "2026-12-29T13:00:00.000Z" }).eq("id", DM.antes);
  out.push(`antes | repetir a gravação antiga sobre demanda já na lixeira troca a data: ${b1} → ${row(DM.antes).archived_at}`);
  check("o defeito de referência existe no banco: a data enviada numa repetição substitui a primeira", !same(b1, row(DM.antes).archived_at));

  const ask = await call(ACC.agenteA, "archive_demand", { demand_id: DM.arquivar });
  check("a primeira chamada só pede confirmação e não grava", code(ask) === "CONFIRMATION_REQUIRED" && row(DM.arquivar).archived === false);
  const first = await call(ACC.agenteA, "archive_demand", { demand_id: DM.arquivar, confirmation_token: sc(ask).confirmation.token });
  const a1 = row(DM.arquivar);
  const days = (new Date(a1.trash_expires_at).getTime() - new Date(a1.archived_at).getTime()) / 864e5;
  check("arquivar confirma com a data do banco, 30 dias para restaurar e a orientação de restauração",
    code(first) === "OK" && sc(first).effect === "confirmed" && a1.archived === true && same(sc(first).trash.archived_at, a1.archived_at) && same(sc(first).trash.restorable_until, a1.trash_expires_at)
    && Math.abs(days - 30) < 0.01 && sc(first).restore.available_in_mcp === false, `na lixeira desde ${a1.archived_at}`);
  const repeats = [];
  for (let i = 0; i < 3; i++) repeats.push(await confirmed(i === 1 ? ACC.adminA : ACC.agenteA, "archive_demand", { demand_id: DM.arquivar }));
  check("três repetições (uma por outra conta): já aplicado, mesma primeira data, mesma expiração e nenhuma gravação na demanda",
    repeats.every((r) => code(r) === "OK" && sc(r).effect === "already_applied" && same(sc(r).trash.archived_at, a1.archived_at)) && JSON.stringify(row(DM.arquivar)) === JSON.stringify(a1), `data ${row(DM.arquivar).archived_at} · ${repeats.map((r) => `${code(r)}/${sc(r).effect ?? String(sc(r).detail).slice(0, 80)}`).join(" ")}${JSON.stringify(row(DM.arquivar)) === JSON.stringify(a1) ? "" : " · linha mudou: " + JSON.stringify(row(DM.arquivar)) + " ≠ " + JSON.stringify(a1)}`);
  out.push("evidência | resposta da repetição (archive_demand):", "  " + JSON.stringify({ effect: sc(repeats[0]).effect, trash: sc(repeats[0]).trash, restore: sc(repeats[0]).restore }));
  const old = await confirmed(ACC.agenteA, "archive_demand", { demand_id: DM.lixeira });
  check("demanda que já estava na lixeira há dias: a data original é devolvida e mantida", code(old) === "OK" && sc(old).effect === "already_applied" && same(sc(old).trash.archived_at, "2026-12-10T09:00:00Z") && same(row(DM.lixeira).archived_at, "2026-12-10T09:00:00Z"));

  const tokens = await Promise.all(Array.from({ length: 20 }, (_, i) => tokenFor(i % 2 ? ACC.agenteA : ACC.adminA, "archive_demand", { demand_id: DM.disputaArquivar })));
  const race = await Promise.all(tokens.map((t, i) => call(i % 2 ? ACC.agenteA : ACC.adminA, "archive_demand", { demand_id: DM.disputaArquivar, confirmation_token: t })));
  const d1 = row(DM.disputaArquivar);
  check("20 arquivamentos confirmados ao mesmo tempo: um grava, os outros respondem já aplicado, todos com a mesma primeira data",
    race.filter((r) => sc(r).effect === "confirmed").length === 1 && race.every((r) => code(r) === "OK" && same(sc(r).trash.archived_at, d1.archived_at)),
    `confirmadas ${race.filter((r) => sc(r).effect === "confirmed").length} · já aplicadas ${race.filter((r) => sc(r).effect === "already_applied").length} · outras ${race.filter((r) => code(r) !== "OK").map(code).join(",") || 0}`);

  // restauração como a tela faz (TrashDemandsModal): archived = false, pela conta de quem participa do quadro
  await call(ACC.agenteA, "move_demand", { demand_id: DM.restaurar, status_id: ST.fazendo });
  const sent = await confirmed(ACC.agenteA, "archive_demand", { demand_id: DM.restaurar });
  const inTrash = sc(await call(ACC.agenteA, "get_demand", { demand_id: DM.restaurar })).demand;
  const restore = await direct(ACC.agenteA).from("demands").update({ archived: false, archived_at: null }).eq("id", DM.restaurar).select("id");
  const back = sc(await call(ACC.agenteA, "get_demand", { demand_id: DM.restaurar })).demand;
  const r1 = row(DM.restaurar);
  check("restaurar como a tela: get_demand mostra a demanda fora da lixeira, sem datas de lixeira, na etapa em que estava",
    inTrash.archived === true && !!inTrash.archived_at && restore.data?.length === 1 && back.archived === false && back.archived_at === null && back.trash_expires_at === null && r1.stage === "Fazendo");
  out.push(`comparação | na lixeira: archived=${inTrash.archived}, archived_at=${inTrash.archived_at} · restaurada: archived=${back.archived}, archived_at=${back.archived_at}, etapa=${r1.stage}`);
  const second = await confirmed(ACC.agenteA, "archive_demand", { demand_id: DM.restaurar });
  check("depois de restaurada, arquivar de novo confirma e registra uma nova data, posterior à primeira",
    code(second) === "OK" && sc(second).effect === "confirmed" && new Date(sc(second).trash.archived_at).getTime() > new Date(sc(sent).trash.archived_at).getTime(), `${sc(sent).trash.archived_at} → ${sc(second).trash.archived_at}`);

  const delivered = await call(ACC.adminA, "archive_demand", { demand_id: DM.entregar });
  check("demanda entregue não vai para a lixeira", code(delivered) === "PERMISSION_DENIED" && row(DM.entregar).archived === false);
  const hidden = await call(ACC.adminA, "archive_demand", { demand_id: DM.outraEquipe });
  const absent = await call(ACC.adminA, "archive_demand", { demand_id: DM.inexistente });
  check("demanda de outra equipe e inexistente: mesma recusa, sem pedido de confirmação", code(hidden) === "NOT_FOUND" && sc(hidden).detail === sc(absent).detail && sql(`select archived from demands where id = '${DM.outraEquipe}'`) === "f");
}

out.unshift(`MCP-27 — mover, seguidores e lixeira no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
process.stdout.write(report);
process.exit(failed ? 1 : 0);
