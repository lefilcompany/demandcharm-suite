/**
 * MCP-28 — criação composta e dependências, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas, as regras de acesso, a função composta do aplicativo (mesmo texto do
 * SoMA+, conferido por md5) e as regras de demand_dependencies copiadas do SoMA+ (fixtures/arvore-apoio.sql). Os
 * handlers das fontes rodam como no servidor (trava, identidade, permissão e contrato), com a sessão de contas
 * fictícias. As linhas "antes" repetem, pela API de dados local, o que o banco aceita sozinho. Nada aqui toca o
 * banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql e2e/mcp/fixtures/demandas-apoio.sql \
 *     docs/mcp/sql/MCP-14-isolamento-do-resumo.sql docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql \
 *     docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql e2e/mcp/fixtures/historico-apoio.sql \
 *     docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql e2e/mcp/fixtures/transicoes-apoio.sql \
 *     e2e/mcp/fixtures/servicos-apoio.sql e2e/mcp/fixtures/arvore-apoio.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/arvore.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp28.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres";
delete process.env.SOMA_MCP_RELEASED_TOOLS; delete process.env.SOMA_MCP_SUSPENDED_TOOLS;
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp28.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp28.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) if (!process.env.MCP28_DEBUG) console[m] = () => {};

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
const direct = (user: string) => createClient("http://mcp28.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

const ACC = { adminA: U(1), agenteA: U(3), solicitanteA: U(4), agente2: U(8), soZ: U(9), adminB: U(10) };
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_Y = U(202), BOARD_Z = U(203);
const ST = { iniciar: U(301), fazendo: U(302), entregue: U(303), triagem: U(306) };
const SVC = { a: U(401), b: U(402) };
const D = (n: number) => U(100000 + n);
const DM = { pai: D(1), c1: D(2), c2: D(3), c3: D(4), l1: D(5), l2: D(6), lixeira: D(7), z: D(8), y: D(9), r1: D(10), r2: D(11), inexistente: D(99) };
const ORIGIN = { source: "aeiou", recommendation_id: "rec-ficticia-28", cycle: "2026-12" };

const count = (q: string) => Number(sql(`select count(*) from ${q}`));
/** Retrato do que a criação composta pode deixar: demandas, dependências e chaves. */
const snap = () => sql(`select (select count(*) from demands) || ' demandas · ' || (select count(*) from demand_dependencies) || ' dependências · ' || (select count(*) from mcp_idempotency_keys) || ' chaves'`);
/** Dependências entre as demandas da massa (as criadas pela seção A ficam de fora). */
const deps = () => sql(`select coalesce(string_agg(demand_id || '>' || depends_on_demand_id, ',' order by created_at, id), '') from demand_dependencies where demand_id::text like '00000000-0000-4000-8000-0000001%'`);
const sameJson = (a: any, b: any) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());
const short = (id: string | null | undefined) => (id ? `…${id.slice(-6)}` : "—");

// ───────────────────────────────────────────────────────────────── massa
const old = "2026-12-01 10:00:00+00";
sql(`
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members, board_statuses, demand_statuses, demands, demand_assignees, demand_dependencies, demand_due_date_changes, services, board_services, mcp_idempotency_keys cascade;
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
  (gen_random_uuid(), '${BOARD_Z}', '${ST.triagem}', 1, true, null), (gen_random_uuid(), '${BOARD_Z}', '${ST.entregue}', 2, true, null),
  (gen_random_uuid(), '${BOARD_Y}', '${ST.iniciar}', 1, true, null), (gen_random_uuid(), '${BOARD_Y}', '${ST.entregue}', 2, true, null);
insert into services (id, team_id, name, created_by) values ('${SVC.a}', '${TEAM_A}', 'Serviço fictício A', '${ACC.adminA}'), ('${SVC.b}', '${TEAM_B}', 'Serviço fictício B', '${ACC.adminB}');
insert into demands (id, title, team_id, board_id, status_id, priority, created_by, created_at, updated_at, status_changed_at, status_changed_by, board_sequence_number, is_overdue)
  select id, 'Demanda fictícia ' || n, '${TEAM_A}', '${BOARD_X}', '${ST.iniciar}', 'média', '${ACC.adminA}', '${old}', '${old}', '${old}', '${ACC.adminA}', n, false
  from unnest(array[${[DM.pai, DM.c1, DM.c2, DM.c3, DM.l1, DM.l2, DM.lixeira, DM.r1, DM.r2].map((d) => `'${d}'`).join(",")}]::uuid[]) with ordinality as t(id, n);
update demands set parent_demand_id = '${DM.pai}' where id in ('${DM.c1}', '${DM.c2}', '${DM.c3}');
update demands set archived = true, archived_at = '2026-12-10 09:00:00+00', trash_expires_at = '2027-01-09 09:00:00+00' where id = '${DM.lixeira}';
insert into demands (id, title, team_id, board_id, status_id, priority, created_by, created_at, board_sequence_number, is_overdue) values
  ('${DM.z}', 'Demanda do quadro Z', '${TEAM_A}', '${BOARD_Z}', '${ST.triagem}', 'média', '${ACC.adminA}', '${old}', 1, false),
  ('${DM.y}', 'Demanda da outra equipe', '${TEAM_B}', '${BOARD_Y}', '${ST.iniciar}', 'média', '${ACC.adminB}', '${old}', 1, false);
`);
const base0 = snap();

// ───────────────────────────────────────────────────────────────── A. criação composta
section("A. create_demand_with_subdemands — pai, dois filhos e uma dependência, uma única vez");
const request = {
  parent: { board_id: BOARD_X, title: "MCP28 principal", priority: "high", service_id: SVC.a },
  subdemands: [{ title: "MCP28 filho 1" }, { title: "MCP28 filho 2", service_id: SVC.a }],
  dependencies: [{ demand_index: 2, depends_on_index: 1 }],
  aeiou_origin: ORIGIN, idempotency_key: "mcp28-arvore-0001",
};
let parentId = "";
{
  const first = await call(ACC.agenteA, "create_demand_with_subdemands", request);
  const map = sc(first).id_map;
  parentId = map?.parent?.id ?? "";
  const rows = JSON.parse(sql(`select coalesce(json_agg(json_build_object('id', id, 'title', title, 'parent', parent_demand_id, 'origin', aeiou_origin, 'board', board_id, 'team', team_id, 'stage', status_id, 'by', created_by) order by created_at, title), '[]') from demands where title like 'MCP28 %'`));
  const byId = new Map<string, any>(rows.map((r: any) => [r.id, r]));
  check("a criação confirma e o conjunto no banco é exatamente 1 principal + 2 subdemandas + 1 dependência",
    code(first) === "OK" && rows.length === 3 && count(`demand_dependencies dd join demands d on d.id = dd.demand_id where d.title like 'MCP28 %'`) === 1, snap());
  check("o mapa devolve o ID de cada posição: principal sem índice, subdemandas 1 e 2 com o título do pedido",
    map?.complete === true && byId.get(map.parent.id)?.title === "MCP28 principal" && byId.get(map.parent.id)?.parent === null
    && map.subdemands.length === 2 && map.subdemands.every((s: any, i: number) => s.index === i + 1 && byId.get(s.id)?.title === request.subdemands[i].title && s.title === request.subdemands[i].title && byId.get(s.id)?.parent === map.parent.id));
  const dep = map?.dependencies?.[0];
  check("a dependência do mapa (2 depende de 1) é a que está no banco, ligando os IDs das subdemandas 2 e 1",
    !!dep && dep.demand_id === map.subdemands[1].id && dep.depends_on_demand_id === map.subdemands[0].id
    && count(`demand_dependencies where demand_id = '${dep?.demand_id}' and depends_on_demand_id = '${dep?.depends_on_demand_id}'`) === 1);
  check("a origem AEIOU está gravada, igual, na principal e nas duas subdemandas", rows.every((r: any) => sameJson(r.origin, ORIGIN)));
  check("equipe, quadro, etapa de entrada e autoria vêm do quadro e da sessão", rows.every((r: any) => r.team === TEAM_A && r.board === BOARD_X && r.stage === ST.iniciar && r.by === ACC.agenteA));
  out.push("evidência | mapa dos IDs fictícios (create_demand_with_subdemands):", "  " + JSON.stringify(map));

  const afterFirst = snap();
  const again = await call(ACC.agenteA, "create_demand_with_subdemands", request);
  const burst = await Promise.all(Array.from({ length: 6 }, () => call(ACC.agenteA, "create_demand_with_subdemands", request)));
  check("repetir a mesma chamada (1 vez + 6 simultâneas) devolve o mesmo mapa, marcado como repetição, sem criar nada",
    [again, ...burst].every((r) => code(r) === "OK" && sc(r).idempotency.replayed === true && JSON.stringify(sc(r).id_map) === JSON.stringify(map)) && snap() === afterFirst, `${afterFirst} (igual antes e depois)`);
  check("a origem AEIOU continua em exatamente 3 demandas depois das repetições", count(`demands where aeiou_origin->>'recommendation_id' = '${ORIGIN.recommendation_id}'`) === 3);
  const other = await call(ACC.agenteA, "create_demand_with_subdemands", { ...request, subdemands: [{ title: "MCP28 filho 1" }, { title: "MCP28 filho diferente" }] });
  check("a mesma chave com outro conteúdo é recusada (CONFLICT) e nada é criado", code(other) === "CONFLICT" && snap() === afterFirst);

  const concurrent = { ...request, parent: { ...request.parent, title: "MCP28 simultânea" }, idempotency_key: "mcp28-arvore-0002" };
  const many = await Promise.all(Array.from({ length: 8 }, () => call(ACC.agenteA, "create_demand_with_subdemands", concurrent)));
  check("8 primeiras chamadas simultâneas com a mesma chave: um único conjunto, todas com o mesmo ID da principal",
    many.every((r) => code(r) === "OK") && new Set(many.map((r) => sc(r).id_map.parent.id)).size === 1 && count(`demands where title = 'MCP28 simultânea'`) === 1
    && count(`demands where parent_demand_id = '${sc(many[0]).id_map.parent.id}'`) === 2, `novas: ${many.filter((r) => !sc(r).idempotency.replayed).length} · repetições: ${many.filter((r) => sc(r).idempotency.replayed).length}`);

  const plain = await call(ACC.agenteA, "create_demand_with_subdemands", { parent: { board_id: BOARD_X, title: "MCP28 sem chave" }, subdemands: [{ title: "MCP28 sem chave filho" }] });
  check("sem chave e sem origem a criação segue pela função do aplicativo, com mapa e aviso de que não há proteção",
    code(plain) === "OK" && sc(plain).id_map.complete === true && sc(plain).idempotency.protected === false && JSON.stringify(sc(plain).warnings ?? []).includes("idempotency_key"));
}

section("B. pedido inválido — nada fica gravado");
{
  // referência: a função do aplicativo, chamada direto, já desfaz tudo; mas o texto é técnico
  const before = snap();
  const raw = await direct(ACC.agenteA).rpc("create_demand_with_subdemands", {
    p_parent: { board_id: BOARD_X, team_id: TEAM_A, title: "MCP28 direto", status_id: ST.iniciar }, p_subdemands: [{ title: "MCP28 direto filho", status_id: ST.iniciar }], p_dependencies: [{ demand_index: 2, depends_on_index: 1 }],
  });
  out.push(`antes | função do aplicativo com índice fora do intervalo: erro "${raw.error?.message}" · ${snap()}`);
  check("referência: a função do aplicativo é uma transação só — o índice inválido desfaz principal e subdemanda", !!raw.error && snap() === before);
  const cyc = await direct(ACC.agenteA).rpc("create_demand_with_subdemands", {
    p_parent: { board_id: BOARD_X, team_id: TEAM_A, title: "MCP28 direto ciclo", status_id: ST.iniciar },
    p_subdemands: [{ title: "MCP28 direto ciclo 1", status_id: ST.iniciar }, { title: "MCP28 direto ciclo 2", status_id: ST.iniciar }], p_dependencies: [{ demand_index: 1, depends_on_index: 2 }, { demand_index: 2, depends_on_index: 1 }],
  });
  out.push(`antes | função do aplicativo com ciclo entre as subdemandas: ${cyc.error ? "erro" : "aceito, conjunto criado com duas subdemandas que nunca poderiam começar"}`);
  check("o defeito de referência existe no banco: a função do aplicativo aceita um ciclo entre subdemandas", !cyc.error);
  sql(`delete from demands where title like 'MCP28 direto ciclo%'`);

  const start = snap();
  const sub2 = [{ title: "MCP28 inválida filho 1" }, { title: "MCP28 inválida filho 2" }];
  const mk = (extra: Record<string, unknown>, key: string) => ({ parent: { board_id: BOARD_X, title: "MCP28 inválida" }, subdemands: sub2, aeiou_origin: ORIGIN, idempotency_key: key, ...extra });
  const cases: Array<[string, string, Record<string, unknown>, string]> = [
    ["índice acima do número de subdemandas (3 de 2)", ACC.agenteA, mk({ dependencies: [{ demand_index: 3, depends_on_index: 1 }] }, "mcp28-inv-0001"), "VALIDATION"],
    ["depends_on_index acima do intervalo", ACC.agenteA, mk({ dependencies: [{ demand_index: 1, depends_on_index: 9 }] }, "mcp28-inv-0002"), "VALIDATION"],
    ["índice 0 (a principal não tem índice)", ACC.agenteA, mk({ dependencies: [{ demand_index: 0, depends_on_index: 1 }] }, "mcp28-inv-0003"), "VALIDATION"],
    ["subdemanda dependendo de si mesma", ACC.agenteA, mk({ dependencies: [{ demand_index: 1, depends_on_index: 1 }] }, "mcp28-inv-0004"), "VALIDATION"],
    ["ciclo entre as duas subdemandas", ACC.agenteA, mk({ dependencies: [{ demand_index: 1, depends_on_index: 2 }, { demand_index: 2, depends_on_index: 1 }] }, "mcp28-inv-0005"), "VALIDATION"],
    ["dependência repetida", ACC.agenteA, mk({ dependencies: [{ demand_index: 2, depends_on_index: 1 }, { demand_index: 2, depends_on_index: 1 }] }, "mcp28-inv-0006"), "VALIDATION"],
    ["dependência sem subdemandas", ACC.agenteA, mk({ subdemands: [], dependencies: [{ demand_index: 1, depends_on_index: 1 }] }, "mcp28-inv-0007"), "VALIDATION"],
    ["serviço de outra equipe na segunda subdemanda", ACC.agenteA, mk({ subdemands: [sub2[0], { ...sub2[1], service_id: SVC.b }] }, "mcp28-inv-0008"), "VALIDATION"],
    ["serviço de outra equipe na principal", ACC.agenteA, mk({ parent: { board_id: BOARD_X, title: "MCP28 inválida", service_id: SVC.b } }, "mcp28-inv-0009"), "VALIDATION"],
    ["etapa de outro quadro na principal", ACC.agenteA, mk({ parent: { board_id: BOARD_X, title: "MCP28 inválida", status_id: ST.triagem } }, "mcp28-inv-0010"), "VALIDATION"],
    ["conta que não participa do quadro", ACC.soZ, mk({}, "mcp28-inv-0011"), "NOT_FOUND"],
    ["conta de outra equipe", ACC.adminB, mk({}, "mcp28-inv-0012"), "NOT_FOUND"],
    ["solicitante do quadro (usa o fluxo de solicitação)", ACC.solicitanteA, mk({}, "mcp28-inv-0013"), "PERMISSION_DENIED"],
    ["falha no meio da transação, na segunda subdemanda (falha sintética do banco local)", ACC.agenteA, mk({ subdemands: [sub2[0], { title: "FALHA SINTETICA MCP28" }], dependencies: [] }, "mcp28-inv-0014"), "DB_ERROR"],
  ];
  for (const [label, user, input, expected] of cases) {
    const r = await call(user, "create_demand_with_subdemands", input);
    check(`${label}: ${expected}, sem principal, subdemanda, dependência ou chave gravada`, code(r) === expected && snap() === start && count(`demands where title like 'MCP28 inválida%' or title = 'FALHA SINTETICA MCP28'`) === 0,
      `${code(r)}${sc(r).detail ? " · " + String(sc(r).detail).slice(0, 110) : ""}`);
  }
  out.push(`evidência | reversão integral: antes dos ${cases.length} pedidos inválidos "${start}" · depois "${snap()}"`);
  const hidden = await call(ACC.soZ, "create_demand_with_subdemands", mk({}, "mcp28-inv-0015"));
  const absent = await call(ACC.soZ, "create_demand_with_subdemands", mk({ parent: { board_id: U(299), title: "MCP28 inválida" } }, "mcp28-inv-0016"));
  check("quadro de outra conta e quadro inexistente: mesma recusa", code(hidden) === "NOT_FOUND" && sc(hidden).detail === sc(absent).detail);
  const retry = await call(ACC.agenteA, "create_demand_with_subdemands", mk({ dependencies: [{ demand_index: 2, depends_on_index: 1 }] }, "mcp28-inv-0001"));
  check("a chave de um pedido recusado não ficou presa: o pedido corrigido com a mesma chave cria o conjunto", code(retry) === "OK" && sc(retry).idempotency.replayed === false && count(`demands where title like 'MCP28 inválida%'`) === 3);
}

// ───────────────────────────────────────────────────────────────── C. dependências
section("C. add_dependency — referências, ciclos e acesso aos dois extremos");
{
  // antes: o que o banco aceita sozinho pela API de dados
  const app = direct(ACC.agenteA);
  const m1 = await app.from("demand_dependencies").insert({ demand_id: DM.r1, depends_on_demand_id: DM.r2 });
  const m2 = await app.from("demand_dependencies").insert({ demand_id: DM.r2, depends_on_demand_id: DM.r1 });
  out.push(`antes | gravar A→B e depois B→A pela API de dados: ${m1.error || m2.error ? "recusado" : "as duas aceitas (ciclo)"}`);
  check("o defeito de referência existe no banco: um ciclo é aceito", !m1.error && !m2.error);
  const x1 = await app.from("demand_dependencies").insert({ demand_id: DM.r1, depends_on_demand_id: DM.y });
  out.push(`antes | fazer uma demanda depender de uma demanda de outra equipe, só pelo ID: ${x1.error ? "recusado" : "aceito"}`);
  check("o defeito de referência existe no banco: a outra ponta não é conferida (demanda de outra equipe aceita)", !x1.error);
  sql(`delete from demand_dependencies where demand_id in ('${DM.r1}', '${DM.r2}')`);

  const first = await call(ACC.agenteA, "add_dependency", { demand_id: DM.c2, depends_on_demand_id: DM.c1 });
  check("dependência entre duas subdemandas do mesmo quadro confirma e devolve a ligação", code(first) === "OK" && sc(first).effect === "confirmed" && sc(first).already_linked === false
    && sc(first).dependency.demand_id === DM.c2 && sc(first).dependency.depends_on_demand_id === DM.c1 && deps() === `${DM.c2}>${DM.c1}`);
  const reps = [await call(ACC.agenteA, "add_dependency", { demand_id: DM.c2, depends_on_demand_id: DM.c1 }), await call(ACC.agente2, "add_dependency", { demand_id: DM.c2, depends_on_demand_id: DM.c1 }), await call(ACC.adminA, "add_dependency", { demand_id: DM.c2, depends_on_demand_id: DM.c1 })];
  check("três repetições (duas por outras contas): já aplicado, com a mesma ligação (mesmo ID e data), sem gravar",
    reps.every((r) => code(r) === "OK" && sc(r).effect === "already_applied" && sc(r).already_linked === true && JSON.stringify(sc(r).dependency) === JSON.stringify(sc(first).dependency)) && deps() === `${DM.c2}>${DM.c1}`);
  out.push("evidência | resposta da repetição (add_dependency):", "  " + JSON.stringify({ effect: sc(reps[0]).effect, already_linked: sc(reps[0]).already_linked, dependency: sc(reps[0]).dependency }));
  const burst = await Promise.all(Array.from({ length: 8 }, (_x, i) => call(i % 2 ? ACC.agenteA : ACC.agente2, "add_dependency", { demand_id: DM.c3, depends_on_demand_id: DM.c2 })));
  check("8 chamadas simultâneas da mesma dependência: uma ligação só, todas respondem com o mesmo ID",
    burst.every((r) => code(r) === "OK") && new Set(burst.map((r) => sc(r).dependency.id)).size === 1 && count(`demand_dependencies where demand_id = '${DM.c3}'`) === 1,
    `confirmadas: ${burst.filter((r) => sc(r).effect === "confirmed").length} · já aplicadas: ${burst.filter((r) => sc(r).effect === "already_applied").length}`);

  const state = deps();
  const refusals: Array<[string, string, string, string, string]> = [
    ["a demanda dependendo de si mesma", ACC.agenteA, DM.c1, DM.c1, "VALIDATION"],
    ["ciclo direto (1 depende de 2, quando 2 já depende de 1)", ACC.agenteA, DM.c1, DM.c2, "VALIDATION"],
    ["ciclo por cadeia (1 depende de 3, quando 3 → 2 → 1)", ACC.agenteA, DM.c1, DM.c3, "VALIDATION"],
    ["subdemanda dependendo da própria principal", ACC.agenteA, DM.c1, DM.pai, "VALIDATION"],
    ["a outra ponta em outra equipe", ACC.agenteA, DM.l1, DM.y, "NOT_FOUND"],
    ["a demanda dependente em outra equipe", ACC.agenteA, DM.y, DM.l1, "NOT_FOUND"],
    ["a outra ponta em quadro da mesma equipe que a conta não participa", ACC.agenteA, DM.l1, DM.z, "NOT_FOUND"],
    ["demanda inexistente", ACC.agenteA, DM.l1, DM.inexistente, "NOT_FOUND"],
    ["quem enxerga os dois quadros: demandas de quadros diferentes", ACC.adminA, DM.l1, DM.z, "VALIDATION"],
    ["demanda na lixeira", ACC.agenteA, DM.l1, DM.lixeira, "VALIDATION"],
    ["solicitante do quadro (não enxerga demandas que não pediu)", ACC.solicitanteA, DM.l1, DM.l2, "NOT_FOUND"],
    ["conta de outra equipe", ACC.adminB, DM.l1, DM.l2, "NOT_FOUND"],
  ];
  const got: Record<string, any> = {};
  for (const [label, user, a, b, expected] of refusals) {
    const r = await call(user, "add_dependency", { demand_id: a, depends_on_demand_id: b });
    got[label] = r;
    check(`${label}: ${expected}, sem gravar`, code(r) === expected && deps() === state, `${code(r)}${sc(r).detail ? " · " + String(sc(r).detail).slice(0, 110) : ""}`);
  }
  check("outra equipe, quadro sem participação e inexistente respondem com o mesmo texto (a recusa não revela a demanda)",
    new Set(["a outra ponta em outra equipe", "a outra ponta em quadro da mesma equipe que a conta não participa", "demanda inexistente"].map((k) => sc(got[k]).detail)).size === 1);
  check("nenhuma recusa cita título de demanda", Object.values(got).every((r) => !/Demanda (fictícia|da outra|do quadro)/.test(JSON.stringify(sc(r)))));
  out.push(`evidência | dependências antes e depois das ${refusals.length} recusas: ${state.split(",").map((p) => p.split(">").map(short).join("→")).join(", ")} (iguais: ${deps() === state})`);
  const allowed = await call(ACC.agenteA, "add_dependency", { demand_id: DM.c3, depends_on_demand_id: DM.c1 });
  check("o sentido que não fecha ciclo continua permitido (3 depende de 1)", code(allowed) === "OK" && sc(allowed).effect === "confirmed");
}

section("D. duas dependências opostas ao mesmo tempo");
{
  const ROUNDS = 20;
  const tally: Record<string, number> = {};
  let cycles = 0;
  for (let i = 0; i < ROUNDS; i++) {
    sql(`delete from demand_dependencies where demand_id in ('${DM.l1}', '${DM.l2}')`);
    const [a, b] = await Promise.all([
      call(ACC.agenteA, "add_dependency", { demand_id: DM.l1, depends_on_demand_id: DM.l2 }),
      call(ACC.agente2, "add_dependency", { demand_id: DM.l2, depends_on_demand_id: DM.l1 }),
    ]);
    const left = count(`demand_dependencies where demand_id in ('${DM.l1}', '${DM.l2}')`);
    if (left === 2) cycles++;
    const k = `${[code(a), code(b)].sort().join("+")} → ${left} ligação(ões)`;
    tally[k] = (tally[k] ?? 0) + 1;
    // o que a resposta afirma confere com o banco
    for (const [r, d, o] of [[a, DM.l1, DM.l2], [b, DM.l2, DM.l1]] as const) {
      const exists = count(`demand_dependencies where demand_id = '${d}' and depends_on_demand_id = '${o}'`) === 1;
      if ((code(r) === "OK") !== exists) cycles += 100;
    }
  }
  check(`${ROUNDS} rodadas de A→B e B→A simultâneas: nenhuma termina com ciclo e toda resposta confere com o banco`, cycles === 0, Object.entries(tally).map(([k, v]) => `${v}× ${k}`).join(" · "));
  sql(`delete from demand_dependencies where demand_id in ('${DM.l1}', '${DM.l2}')`);
}
note(`massa inicial: ${base0}`);

out.unshift(`MCP-28 — criação composta e dependências no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
process.stdout.write(report);
process.exit(failed ? 1 : 0);
