/**
 * MCP-22 — leitura, criação e edição de quadros, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas, as funções do aplicativo copiadas sem alteração
 * (create_board_with_services, limite de quadros, leitura de demandas por projeto) e as mesmas regras de
 * acesso por linha de quadros, integrantes, etapas e demandas. As funções de resumo são substitutos locais
 * sem conferência de acesso (pior caso). Os handlers das fontes rodam como no servidor (trava, identidade,
 * permissão e contrato), com a sessão de contas fictícias. Nada aqui toca o banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql \
 *     docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql docs/mcp/sql/MCP-22-criacao-unica-de-quadro.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/quadros.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp22.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp22.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp22.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) console[m] = () => {};

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACC = { adminA: U(1), moderatorA: U(2), executorA: U(3), requesterA: U(4), foraA: U(5), projetoA: U(6), coordA: U(7), adminB: U(8), executorB: U(9) };
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_Y = U(202), PROJECT = U(301), MISSING = U(999);
const PLAN_PRO = U(401), PLAN_MINI = U(402);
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
const direct = (user: string) => createClient("http://mcp22.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
const n = (q: string) => Number(sql(`select count(*) from ${q}`));

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };
const sc = (r: any) => r?.structuredContent ?? {};
const code = (r: any) => (r?.isError ? sc(r).domain_code : "OK");

const ST = [U(501), U(502), U(503)];
sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, board_statuses, demand_statuses, demands, projects, project_boards, project_demands, project_members, plans, subscriptions, mcp_idempotency_keys cascade;
insert into profiles (id, full_name) select u, 'Pessoa fictícia' from unnest(array[${Object.values(ACC).map((u) => `'${u}'`).join(",")}]::uuid[]) u;
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'CODIGO-FICTICIO-A', '${ACC.adminA}'), ('${TEAM_B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B', '${ACC.adminB}');
insert into team_members (team_id, user_id, role) values
  ('${TEAM_A}','${ACC.adminA}','admin'), ('${TEAM_A}','${ACC.moderatorA}','moderator'), ('${TEAM_A}','${ACC.executorA}','executor'), ('${TEAM_A}','${ACC.requesterA}','requester'),
  ('${TEAM_A}','${ACC.foraA}','executor'), ('${TEAM_A}','${ACC.projetoA}','executor'), ('${TEAM_A}','${ACC.coordA}','executor'),
  ('${TEAM_B}','${ACC.adminB}','admin'), ('${TEAM_B}','${ACC.executorB}','executor');
insert into plans (id, name, slug, max_boards) values ('${PLAN_PRO}', 'Pro fictício', 'pro', 50), ('${PLAN_MINI}', 'Mini fictício', 'mini', 1);
insert into subscriptions (team_id, plan_id, status) values ('${TEAM_A}', '${PLAN_PRO}', 'active'), ('${TEAM_B}', '${PLAN_MINI}', 'active');
insert into boards (id, team_id, name, description, created_by) values ('${BOARD_X}', '${TEAM_A}', 'Quadro X', 'Descrição original', '${ACC.adminA}'), ('${BOARD_Y}', '${TEAM_B}', 'Quadro Y', null, '${ACC.adminB}');
insert into board_members (board_id, user_id, role) values
  ('${BOARD_X}','${ACC.adminA}','admin'), ('${BOARD_X}','${ACC.coordA}','moderator'), ('${BOARD_X}','${ACC.executorA}','executor'), ('${BOARD_X}','${ACC.requesterA}','requester'),
  ('${BOARD_Y}','${ACC.adminB}','admin'), ('${BOARD_Y}','${ACC.executorB}','executor');
insert into demand_statuses (id, name, color, board_id) values ('${ST[0]}','Backlog','#000000','${BOARD_X}'), ('${ST[1]}','Fazendo','#000000','${BOARD_X}'), ('${ST[2]}','Entregue','#000000','${BOARD_X}');
insert into board_statuses (board_id, status_id, position) values ('${BOARD_X}','${ST[0]}',0), ('${BOARD_X}','${ST[1]}',1), ('${BOARD_X}','${ST[2]}',2);
insert into demands (board_id, team_id, title, status_id, created_by, due_date) select '${BOARD_X}', '${TEAM_A}', 'Demanda fictícia ' || g, '${ST[1]}', '${ACC.executorA}', case when g <= 2 then now() - interval '3 days' else now() + interval '30 days' end from generate_series(1, 5) g;
insert into demands (board_id, team_id, title, status_id, created_by) select '${BOARD_X}', '${TEAM_A}', 'Pedido fictício ' || g, '${ST[0]}', '${ACC.requesterA}' from generate_series(1, 2) g;
insert into projects (id, name, team_id, created_by, status) values ('${PROJECT}', 'Projeto fictício', '${TEAM_A}', '${ACC.adminA}', 'active');
insert into project_boards (project_id, board_id) values ('${PROJECT}', '${BOARD_X}');
insert into project_members (project_id, user_id) values ('${PROJECT}', '${ACC.projetoA}');
`);

// ───────────────────────────────────────────────────────────────── 1. matriz de leitura
section("1. Leitura do Quadro X (equipe A) por papel: descoberta, detalhe, métricas, etapas e demandas");
{
  type Row = { label: string; user: string; board: boolean; via?: string; rows?: string; demands: number; detail?: string };
  const MATRIX: Row[] = [
    { label: "A · dono da equipe, administrador do quadro", user: ACC.adminA, board: true, via: "board_member", rows: "all", demands: 7 },
    { label: "A · coordenador do quadro", user: ACC.coordA, board: true, via: "board_member", rows: "all", demands: 7 },
    { label: "A · executor do quadro", user: ACC.executorA, board: true, via: "board_member", rows: "all", demands: 7 },
    { label: "A · solicitante do quadro", user: ACC.requesterA, board: true, via: "board_member", rows: "own_requests", demands: 2 },
    { label: "A · moderador da equipe, fora do quadro", user: ACC.moderatorA, board: true, via: "team_manager", rows: "outside_board", demands: 0 },
    { label: "A · executor da equipe, fora do quadro", user: ACC.foraA, board: false, demands: 0, detail: "NOT_FOUND" },
    { label: "A · leitor de projeto ligado ao quadro", user: ACC.projetoA, board: false, demands: 7, detail: "PERMISSION_DENIED" },
    { label: "B · administrador de outra equipe", user: ACC.adminB, board: false, demands: 0, detail: "NOT_FOUND" },
    { label: "B · executor de outra equipe", user: ACC.executorB, board: false, demands: 0, detail: "NOT_FOUND" },
  ];
  out.push("conta | descoberta (list_boards) | detalhe (get_board) | resumo (board_summary_stats) | atrasadas (overdue_demands) | etapas | demandas listadas | aplicativo lê o quadro");
  const refusals = new Set<string>();
  for (const m of MATRIX) {
    const list = await call(m.user, "list_boards", { team_id: TEAM_A });
    const found = (sc(list).boards ?? []).some((b: any) => b.id === BOARD_X);
    const detail = await call(m.user, "get_board", { board_id: BOARD_X });
    const summary = await call(m.user, "board_summary_stats", { board_id: BOARD_X });
    const overdue = await call(m.user, "overdue_demands", { board_id: BOARD_X });
    const stages = await call(m.user, "list_board_statuses", { board_id: BOARD_X });
    const demands = await call(m.user, "list_demands", { board_id: BOARD_X });
    const app = await direct(m.user).from("boards").select("id").eq("id", BOARD_X);
    const appSees = (app.data ?? []).length === 1;
    const nStages = (sc(stages).statuses ?? []).length, nDemands = (sc(demands).demands ?? []).length;
    out.push(`${m.label} | ${found ? "sim" : "não"} | ${code(detail)}${sc(detail).access ? ` (${sc(detail).access.via}, demandas ${sc(detail).access.demand_rows})` : sc(detail).board_access ? " (parcial)" : ""} | ${code(summary)}${code(summary) === "OK" ? ` (${sc(summary).current?.active_total} ativas)` : ""} | ${code(overdue)}${code(overdue) === "OK" ? ` (${sc(overdue).total_count} no total, ${sc(overdue).count} linhas)` : ""} | ${nStages} | ${nDemands} | ${appSees ? "sim" : "não"}`);
    const metricsOk = code(summary) === "OK" && code(overdue) === "OK";
    const metricsRefused = code(summary) === "NOT_FOUND" && code(overdue) === "NOT_FOUND";
    check(`${m.label}: descoberta, detalhe e métricas concordam entre si e com o aplicativo`,
      found === m.board && appSees === m.board && (m.board ? code(detail) === "OK" && metricsOk : code(detail) === m.detail && metricsRefused),
      `descoberta ${found} · detalhe ${code(detail)} · resumo ${code(summary)} · atrasadas ${code(overdue)} · aplicativo ${appSees}`);
    if (m.board) check(`${m.label}: o detalhe diz como a conta enxerga o quadro e quais demandas lista`, sc(detail).access?.via === m.via && sc(detail).access?.demand_rows === m.rows && nDemands === m.demands && nStages === 3, `${sc(detail).access?.via}/${sc(detail).access?.demand_rows} · ${nDemands} demandas · ${nStages} etapas`);
    else {
      check(`${m.label}: nenhuma etapa e ${m.demands} demanda(s) — só o que as regras do banco entregam`, nStages === 0 && nDemands === m.demands && !JSON.stringify([detail, summary, overdue, stages]).includes("Quadro X"), `${nDemands} demandas`);
      if (m.detail === "NOT_FOUND") refusals.add(`${sc(detail).detail}|${sc(summary).detail}|${sc(overdue).detail}`);
    }
  }
  const ghost = [await call(ACC.adminA, "get_board", { board_id: MISSING }), await call(ACC.adminA, "board_summary_stats", { board_id: MISSING }), await call(ACC.adminA, "overdue_demands", { board_id: MISSING })];
  refusals.add(ghost.map((r) => sc(r).detail).join("|"));
  check("quadro de outra equipe, quadro da própria equipe sem acesso e quadro inexistente: a mesma recusa, palavra por palavra", refusals.size === 1 && ghost.every((r) => code(r) === "NOT_FOUND"), [...refusals][0]);
  const partial = await call(ACC.projetoA, "get_board", { board_id: BOARD_X });
  check("acesso parcial só é dito a quem já recebe demandas do quadro; não traz nome, equipe nem dados do quadro", sc(partial).board_access === "partial" && sc(partial).board === undefined && !JSON.stringify(partial).includes(TEAM_A), sc(partial).detail);
  const other = sc(await call(ACC.adminB, "list_boards", { team_id: TEAM_A })), none = sc(await call(ACC.adminB, "list_boards", { team_id: MISSING }));
  check("descoberta em equipe alheia e em equipe inexistente: lista vazia idêntica", other.count === 0 && none.count === 0 && other.has_more === false && JSON.stringify(other.boards) === JSON.stringify(none.boards));
  const raw = await direct(ACC.adminB).rpc("get_board_metrics" as any, { p_board_id: BOARD_X });
  note(`função de resumo chamada direto por outra equipe, sem o MCP: ${raw.error ? "recusada" : "responde"} (substituto local sem conferência; no SoMA+ a correção é a migração preparada na MCP-14, não instalada)`);
  note("solicitante do quadro recebe o resumo com todas as demandas do quadro e lista só as que pediu; moderador da equipe fora do quadro recebe quadro e resumo sem as linhas — as regras do banco são essas e não foram alteradas");
}

// ───────────────────────────────────────────────────────────────── 2. criação
section("2. Criação: função do aplicativo, etapas prometidas, criação única");
const STAGES = "Solicitações,Backlog,Fazendo,Aprovação Interna,Em Ajuste,Entregue";
{
  const boards = (where: string) => n(`boards where team_id='${TEAM_A}' and ${where}`);
  const stagesOf = (id: string) => sql(`select string_agg(s.name, ',' order by bs.position) from board_statuses bs join demand_statuses s on s.id = bs.status_id where bs.board_id='${id}'`);
  const first = await call(ACC.moderatorA, "create_board", { team_id: TEAM_A, name: "Quadro Novo", description: "Criado pelo MCP" });
  const id = sc(first).board?.id;
  check("moderador da equipe cria o quadro; quem criou vira administrador do quadro", code(first) === "OK" && sc(first).effect === "confirmed" && sc(first).already_existed === false && boards(`lower(name)='quadro novo'`) === 1 && sql(`select role from board_members where board_id='${id}' and user_id='${ACC.moderatorA}'`) === "admin", `${code(first)} · effect ${sc(first).effect}`);
  check("as etapas prometidas existem no banco e voltam na resposta, na ordem", stagesOf(id) === STAGES && sc(first).statuses_count === 6 && (sc(first).statuses ?? []).map((s: any) => s.name).join(",") === STAGES && (sc(first).statuses ?? []).every((s: any) => s.status_id), stagesOf(id));
  check("sem chave a resposta avisa que não há proteção contra repetição", sc(first).idempotency?.protected === false && sc(first).warnings.length === 1 && /idempotency_key/.test(sc(first).warnings[0]));
  const again = await call(ACC.moderatorA, "create_board", { team_id: TEAM_A, name: "  quadro NOVO ", description: "Outra descrição" });
  check("repetir a criação (mesmo nome, outra caixa e espaços): devolve o mesmo quadro, nada criado nem alterado",
    code(again) === "OK" && sc(again).board?.id === id && sc(again).effect === "already_applied" && sc(again).already_existed === true && boards(`lower(btrim(name))='quadro novo'`) === 1 && sc(again).board?.description === "Criado pelo MCP" && sc(again).board?.updated_at === sc(first).board?.updated_at && n(`board_statuses where board_id='${id}'`) === 6,
    `${code(again)} · mesmo ID ${sc(again).board?.id === id} · quadros ${boards(`lower(btrim(name))='quadro novo'`)}`);
  const byOther = await call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Novo" });
  check("outra conta gestora pedindo o mesmo nome recebe o mesmo quadro", sc(byOther).board?.id === id && sc(byOther).already_existed === true);

  const key = "mcp22-quadro-chave-0001";
  const k1 = await call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Chave", idempotency_key: key });
  const k2 = await call(ACC.adminA, "create_board", { idempotency_key: key, name: "Quadro Chave", team_id: TEAM_A });
  check("com idempotency_key: a repetição recupera o primeiro resultado, um quadro só", code(k1) === "OK" && sc(k1).idempotency?.replayed === false && sc(k2).idempotency?.replayed === true && sc(k2).board?.id === sc(k1).board?.id && sc(k2).effect === "already_applied" && boards(`name='Quadro Chave'`) === 1 && sc(k2).statuses_count === 6);
  const k3 = await call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Chave Dois", idempotency_key: key });
  check("mesma chave com outro conteúdo: conflito, nada criado", code(k3) === "CONFLICT" && boards(`name='Quadro Chave Dois'`) === 0, `${code(k3)}`);
  const burst = await Promise.all(Array.from({ length: 10 }, () => call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Simultâneo", idempotency_key: "mcp22-simultaneo-0001" })));
  check("10 criações simultâneas com a mesma chave: um quadro, um ID, 6 etapas", burst.every((r) => code(r) === "OK") && new Set(burst.map((r) => sc(r).board?.id)).size === 1 && boards(`name='Quadro Simultâneo'`) === 1 && n(`board_statuses where board_id='${sc(burst[0]).board?.id}'`) === 6,
    `OK ${burst.filter((r) => code(r) === "OK").length}/10 · IDs ${new Set(burst.map((r) => sc(r).board?.id)).size} · quadros ${boards(`name='Quadro Simultâneo'`)}`);
  const race = await Promise.all(Array.from({ length: 8 }, (_, i) => call(i % 2 ? ACC.adminA : ACC.moderatorA, "create_board", { team_id: TEAM_A, name: "Quadro Corrida", idempotency_key: `mcp22-corrida-000${i}` })));
  check("8 criações simultâneas do mesmo nome, com chaves e contas diferentes: um quadro, todas recebem o mesmo", race.every((r) => code(r) === "OK") && new Set(race.map((r) => sc(r).board?.id)).size === 1 && boards(`name='Quadro Corrida'`) === 1 && race.filter((r) => sc(r).already_existed === false).length === 1,
    `OK ${race.filter((r) => code(r) === "OK").length}/8 · IDs ${new Set(race.map((r) => sc(r).board?.id)).size} · quadros ${boards(`name='Quadro Corrida'`)}`);
  const loose = await Promise.all(Array.from({ length: 6 }, () => call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Sem Chave" })));
  check("6 criações simultâneas do mesmo nome SEM chave (migração instalada): um quadro, todas recebem o mesmo", loose.every((r) => code(r) === "OK") && new Set(loose.map((r) => sc(r).board?.id)).size === 1 && boards(`name='Quadro Sem Chave'`) === 1,
    `OK ${loose.filter((r) => code(r) === "OK").length}/6 · IDs ${new Set(loose.map((r) => sc(r).board?.id)).size} · quadros ${boards(`name='Quadro Sem Chave'`)}`);

  const before = n("boards"); const stagesBefore = n("demand_statuses");
  const exec = await call(ACC.executorA, "create_board", { team_id: TEAM_A, name: "Quadro do Executor" });
  const alien = await call(ACC.adminB, "create_board", { team_id: TEAM_A, name: "Quadro Invasor" });
  const ghost = await call(ACC.adminB, "create_board", { team_id: MISSING, name: "Quadro Invasor" });
  check("executor da equipe e administrador de outra equipe não criam; equipe alheia e inexistente recebem a mesma recusa", code(exec) === "PERMISSION_DENIED" && code(alien) === "PERMISSION_DENIED" && sc(alien).detail === sc(ghost).detail && n("boards") === before, `${code(exec)}/${code(alien)}/${code(ghost)}`);
  const limit = await call(ACC.adminB, "create_board", { team_id: TEAM_B, name: "Segundo Quadro B" });
  check("equipe no limite de quadros do plano: PLAN_LIMIT, nada criado (nem etapas)", code(limit) === "PLAN_LIMIT" && n("boards") === before && n("demand_statuses") === stagesBefore, `${code(limit)} · ${sc(limit).detail}`);
  const appMod = await direct(ACC.moderatorA).from("boards").insert({ team_id: TEAM_A, name: "Inserção direta", created_by: ACC.moderatorA } as any).select("id");
  const appOwner = await direct(ACC.adminA).from("boards").insert({ team_id: TEAM_A, name: "Inserção direta", created_by: ACC.adminA } as any).select("id");
  const rawId = (appOwner.data ?? [])[0]?.id;
  check("caminho anterior do MCP (inserção direta na tabela): recusado para moderador e, para o dono, cria quadro sem etapa e sem integrante — por isso a criação passou a usar a função do aplicativo",
    !!appMod.error && !!rawId && n(`board_statuses where board_id='${rawId}'`) === 0 && n(`board_members where board_id='${rawId}'`) === 0, `moderador: ${appMod.error?.code} · dono: ${n(`board_statuses where board_id='${rawId}'`)} etapas, ${n(`board_members where board_id='${rawId}'`)} integrantes`);
  sql(`delete from boards where id='${rawId}'`);

  // banco com a função da MCP-18, sem a operação create_board (situação do SoMA+ até a migração ser instalada)
  const m18 = readFileSync("docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql", "utf8");
  const m22 = readFileSync("docs/mcp/sql/MCP-22-criacao-unica-de-quadro.sql", "utf8");
  const fn18 = m18.slice(m18.indexOf("CREATE FUNCTION public.mcp_idempotent_write"), m18.indexOf("$fn$;", m18.indexOf("CREATE FUNCTION public.mcp_idempotent_write")) + 5).replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION");
  sql(fn18);
  const noMig = await call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Sem Migração", idempotency_key: "mcp22-sem-migracao-01" });
  check("sem a migração instalada, com chave: UNSUPPORTED e nada criado (nunca grava sem a proteção pedida)", code(noMig) === "UNSUPPORTED" && sc(noMig).retryable === false && boards(`name='Quadro Sem Migração'`) === 0, `${code(noMig)}`);
  const noMigNoKey = await call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Sem Migração" });
  const noMigAgain = await call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Sem Migração" });
  check("sem a migração instalada, sem chave: cria com etapas e a repetição devolve o mesmo quadro", code(noMigNoKey) === "OK" && sc(noMigNoKey).statuses_count === 6 && sc(noMigAgain).board?.id === sc(noMigNoKey).board?.id && sc(noMigAgain).already_existed === true && boards(`name='Quadro Sem Migração'`) === 1);
  const looseOld = await Promise.all(Array.from({ length: 6 }, () => call(ACC.adminA, "create_board", { team_id: TEAM_A, name: "Quadro Sem Fila" })));
  note(`sem a migração instalada, 6 criações simultâneas do mesmo nome sem chave: ${boards(`name='Quadro Sem Fila'`)} quadro(s) no banco, ${looseOld.filter((r) => code(r) === "OK").length}/6 respostas OK — a conferência de nome da função do aplicativo não é atômica; a resposta avisa (${looseOld.filter((r) => sc(r).warnings?.some((w: string) => /fila por nome/.test(w))).length} aviso(s))`);
  sql(m22.slice(m22.indexOf("CREATE OR REPLACE FUNCTION")));
}

// ───────────────────────────────────────────────────────────────── 3. edição
section("3. Edição com versão: a edição obsoleta é recusada e a mais recente é preservada");
{
  const row = () => sql(`select name || '|' || coalesce(description,'') || '|' || updated_at from boards where id='${BOARD_X}'`);
  const read = async (u: string) => sc(await call(u, "get_board", { board_id: BOARD_X })).board;
  const v0 = (await read(ACC.adminA)).updated_at;
  const e1 = await call(ACC.adminA, "update_board", { board_id: BOARD_X, name: "Quadro X — edição 1", expected_updated_at: v0 });
  const v1 = sc(e1).board?.updated_at;
  check("edição baseada na versão atual: gravada, e a resposta traz a nova versão", code(e1) === "OK" && sc(e1).effect === "confirmed" && v1 && v1 !== v0 && row().startsWith("Quadro X — edição 1|Descrição original|"), `v0 ${v0} → v1 ${v1}`);
  const kept = row();
  const stale = await call(ACC.coordA, "update_board", { board_id: BOARD_X, description: "Edição baseada na versão antiga", expected_updated_at: v0 });
  check("edição de outra pessoa baseada na versão anterior: CONFLICT, nada gravado, a mais recente preservada", code(stale) === "CONFLICT" && sc(stale).effect === "none" && sc(stale).retryable === false && row() === kept, `${code(stale)} · ${sc(stale).detail}`);
  const fresh = await call(ACC.coordA, "update_board", { board_id: BOARD_X, description: "Edição sobre a versão atual", expected_updated_at: (await read(ACC.coordA)).updated_at });
  check("depois de ler de novo, a mesma pessoa edita e as duas alterações ficam", code(fresh) === "OK" && row().startsWith("Quadro X — edição 1|Edição sobre a versão atual|"));
  const v2 = sc(fresh).board.updated_at;
  const racers = await Promise.all(Array.from({ length: 6 }, (_, i) => call(i % 2 ? ACC.adminA : ACC.coordA, "update_board", { board_id: BOARD_X, name: `Quadro X — corrida ${i}`, expected_updated_at: v2 })));
  const won = racers.filter((r) => code(r) === "OK");
  check("6 edições simultâneas sobre a mesma versão: uma vence, cinco recebem CONFLICT, o banco fica com a vencedora", won.length === 1 && racers.filter((r) => code(r) === "CONFLICT").length === 5 && row().startsWith(`${sc(won[0]).board.name}|`), `gravadas ${won.length} · conflitos ${racers.filter((r) => code(r) === "CONFLICT").length} · no banco: ${row().split("|")[0]}`);
  const v3: string = sc(won[0]).board.updated_at;
  const asZ = new Date(v3).toISOString() === new Date(v3.replace(/\+00:00$/, "Z")).toISOString() ? v3.replace(/\+00:00$/, "Z") : v3;
  const fmt = await call(ACC.adminA, "update_board", { board_id: BOARD_X, name: "Quadro X", expected_updated_at: asZ });
  check("a versão é comparada como instante (aceita o mesmo horário em outro formato)", asZ !== v3 && code(fmt) === "OK" && sc(fmt).effect === "confirmed", `${v3} ≡ ${asZ}`);
  const r0 = row();
  const same = await call(ACC.adminA, "update_board", { board_id: BOARD_X, name: "Quadro X", expected_updated_at: v0 });
  check("valores já vigentes: nada é gravado e não há conflito a declarar", sc(same).effect === "already_applied" && row() === r0);
  const noVersion = await call(ACC.adminA, "update_board", { board_id: BOARD_X, description: "Sem versão informada" });
  check("sem expected_updated_at: grava sobre a versão lida na chamada e avisa", code(noVersion) === "OK" && sc(noVersion).warnings.length === 1 && row().includes("|Sem versão informada|"));
  const r1 = row();
  const exec = await call(ACC.executorA, "update_board", { board_id: BOARD_X, name: "Pelo executor" });
  const mod = await call(ACC.moderatorA, "update_board", { board_id: BOARD_X, name: "Pelo moderador da equipe", expected_updated_at: sc(noVersion).board.updated_at });
  const alien = await call(ACC.adminB, "update_board", { board_id: BOARD_X, name: "Por outra equipe" });
  const ghost = await call(ACC.adminB, "update_board", { board_id: MISSING, name: "Por outra equipe" });
  check("executor do quadro: recusado pelo MCP; moderador da equipe fora do quadro: aceito pelo MCP e sem efeito no banco (recusa, não conflito); outra equipe: igual a quadro inexistente — nada muda",
    code(exec) === "PERMISSION_DENIED" && code(mod) === "NOT_FOUND" && sc(mod).effect === "none" && code(alien) === code(ghost) && sc(alien).detail === sc(ghost).detail && code(alien) !== "OK" && row() === r1,
    `executor ${code(exec)} · moderador da equipe ${code(mod)} · outra equipe ${code(alien)}`);
  const app = await direct(ACC.coordA).from("boards").update({ description: "Pelo aplicativo, sem versão" }).eq("id", BOARD_X).select("id");
  note(`pelo caminho do aplicativo a edição não leva versão: ${(app.data ?? []).length} linha gravada por cima — a condição de versão existe só no MCP`);
}

out.unshift(`MCP-22 — quadros no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
console.log(report);
process.exit(failed ? 1 : 0);
