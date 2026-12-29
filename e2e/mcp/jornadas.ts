/**
 * MCP-14 — homologação por jornada, com dados sintéticos.
 *
 * Executa os handlers das fontes (src/lib/mcp, com a trava e a suspensão por rota aplicadas como
 * no servidor) com a sessão de cada conta de teste, contra as duas equipes fictícias, e compara
 * com o que o aplicativo lê pelo mesmo banco e as mesmas regras. Grava só nas equipes fictícias.
 *
 * Uso (na raiz do projeto), depois de criar o ambiente de docs/mcp/MCP-01-referencia.md §4:
 *   SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... bun e2e/mcp/jornadas.ts /caminho/ambiente.json
 *
 * ambiente.json (fora do repositório, contém sessões temporárias):
 *   { teamA, teamB, boardA, boardB,
 *     d: { atrasada, proxima, futura, b },   // demandas criadas pelo caminho do aplicativo
 *     users: { adminA, moderatorA, executorA, requesterA, adminB, requesterB: { id, token } } }
 */
import { readFileSync } from "node:fs";
import mcp from "../../src/lib/mcp/index";
import { RESTRICTED_TOOLS, RELEASE_ENV, SUSPEND_ENV } from "../../src/lib/mcp/_shared/restrictions";

type User = { id: string; token: string };
const env = JSON.parse(readFileSync(process.argv[2], "utf8"));
const URL = process.env.SUPABASE_URL!, KEY = process.env.SUPABASE_PUBLISHABLE_KEY!;
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));
const ctx = (u: User) => ({ isAuthenticated: () => true, getUserId: () => u.id, getToken: () => u.token, getClientId: () => 'cliente-de-teste', getClaims: () => ({ role: 'authenticated' }) });
const call = async (u: User, name: string, input: Record<string, unknown> = {}) => {
  try { return await (tools.get(name) as any).handler(input, ctx(u)); }
  catch (e: any) { return { isError: true, structuredContent: { error_code: "EXCECAO", detail: String(e?.message ?? e) } }; }
};
/** Leitura ou gravação pelo caminho do aplicativo: API de dados com a sessão da conta. */
const app = async (u: User, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${URL}/rest/v1/${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { apikey: KEY, Authorization: `Bearer ${u.token}`, "Content-Type": "application/json", Prefer: "return=representation" },
  });
  const text = await r.text();
  return { status: r.status, data: text ? JSON.parse(text) : null };
};

let failed = 0;
const rows: string[] = [];
const section = (t: string) => rows.push("", `## ${t}`);
function check(label: string, pass: boolean, detail = "") {
  if (!pass) failed++;
  rows.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`);
}
const note = (label: string, detail: string) => rows.push(`info | ${label} | ${detail}`);
const sc = (r: any) => r?.structuredContent ?? {};
const code = (r: any) => (r?.isError || sc(r).success === false ? sc(r).error_code ?? "ERRO" : "OK");
const list = (r: any, key: string) => (sc(r)[key] ?? []) as any[];
const set = (xs: any[]) => JSON.stringify([...new Set(xs)].sort());
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const U = env.users as Record<string, User>;
const A = { team: env.teamA, board: env.boardA }, B = { team: env.teamB, board: env.boardB };
const roles: Array<[string, typeof A, typeof A]> = [
  ["adminA", A, B], ["moderatorA", A, B], ["executorA", A, B], ["requesterA", A, B], ["adminB", B, A], ["requesterB", B, A],
];

// ───────── J1 Descoberta · J2 Seleção de quadro · J3 Etapas · J4 Membros ─────────
section("J1 Descoberta, J2 Seleção de quadro, J3 Etapas, J4 Membros (seis contas, duas equipes)");
for (const [role, own, other] of roles) {
  const u = U[role];
  const who = await call(u, "whoami");
  check(`${role} | J1 whoami devolve a própria conta`, code(who) === "OK" && JSON.stringify(sc(who)).includes(u.id));

  const teams = await call(u, "list_my_teams");
  const appTeams = await app(u, "GET", `team_members?user_id=eq.${u.id}&select=team_id`);
  check(`${role} | J1 list_my_teams = equipes lidas pelo aplicativo (só a própria)`,
    set(list(teams, "teams").map((t) => t.team_id)) === set(appTeams.data.map((t: any) => t.team_id)) && set(list(teams, "teams").map((t) => t.team_id)) === set([own.team]));
  check(`${role} | J1 equipes sem código de ingresso`, !/access_code/.test(JSON.stringify(sc(teams))) && !/access_code/.test(JSON.stringify(sc(await call(u, "get_team", { team_id: own.team })))));
  check(`${role} | J1 get_team da outra equipe é recusado`, code(await call(u, "get_team", { team_id: other.team })) !== "OK");

  const boards = await call(u, "list_boards", { team_id: own.team });
  const boardsAll = await call(u, "list_boards", { team_id: own.team, include_archived: true });
  const appBoards = await app(u, "GET", `boards?team_id=eq.${own.team}&select=id`);
  check(`${role} | J2 list_boards = quadros lidos pelo aplicativo, nos dois filtros`,
    code(boards) === "OK" && set(list(boards, "boards").map((b) => b.id)) === set(appBoards.data.map((b: any) => b.id)) && set(list(boardsAll, "boards").map((b) => b.id)) === set([own.board]));
  check(`${role} | J2 get_board do próprio quadro responde`, code(await call(u, "get_board", { board_id: own.board })) === "OK");
  const otherBoards = await call(u, "list_boards", { team_id: other.team });
  check(`${role} | J2 não descobre quadro da outra equipe`, list(otherBoards, "boards").length === 0 && code(await call(u, "get_board", { board_id: other.board })) !== "OK", code(otherBoards));

  const stages = await call(u, "list_board_statuses", { board_id: own.board });
  const key = Object.keys(sc(stages)).find((k) => Array.isArray(sc(stages)[k]) && k !== "warnings") ?? "statuses";
  const appStages = await app(u, "GET", `board_statuses?board_id=eq.${own.board}&is_active=eq.true&select=id,status_id`);
  const valid = new Set(appStages.data.map((s: any) => s.status_id));
  const got = list(stages, key);
  check(`${role} | J3 etapas: todas ativas do quadro, identificadas por status_id (nunca pelo ID do vínculo)`,
    code(stages) === "OK" && got.length > 0 && got.every((s) => valid.has(s.status_id) && s.status_id !== s.board_status_id && s.status_id !== s.id),
    `${got.length} de ${valid.size} etapas visíveis ao papel`);
  const otherStages = await call(u, "list_board_statuses", { board_id: other.board });
  const oKey = Object.keys(sc(otherStages)).find((k) => Array.isArray(sc(otherStages)[k]) && k !== "warnings") ?? "statuses";
  check(`${role} | J3 não lê etapas do quadro da outra equipe`, list(otherStages, oKey).length === 0, code(otherStages));

  const members = await call(u, "list_board_members", { board_id: own.board });
  const appMembers = await app(u, "GET", `board_members?board_id=eq.${own.board}&select=user_id`);
  check(`${role} | J4 membros = participantes lidos pelo aplicativo, sem e-mail`,
    code(members) === "OK" && set(list(members, "members").map((m) => m.user_id)) === set(appMembers.data.map((m: any) => m.user_id)) && !/@example\.com|"email"/.test(JSON.stringify(sc(members))),
    `${list(members, "members").length} pessoas`);
  check(`${role} | J4 não lê membros do quadro da outra equipe`, list(await call(u, "list_board_members", { board_id: other.board }), "members").length === 0);

  const dem = await call(u, "list_demands", { board_id: own.board });
  const appDem = await app(u, "GET", `demands?board_id=eq.${own.board}&archived=eq.false&select=id`);
  check(`${role} | demandas visíveis = as que o aplicativo mostra ao papel`, set(list(dem, "demands").map((d) => d.id)) === set(appDem.data.map((d: any) => d.id)), `${list(dem, "demands").length} visíveis`);
  check(`${role} | não lê demandas da outra equipe`, list(await call(u, "list_demands", { board_id: other.board }), "demands").length === 0
    && code(await call(u, "get_demand", { demand_id: other === B ? env.d.b : env.d.atrasada })) !== "OK");
}

// ───────── J5 Criação ─────────
section("J5 Criação (fora do piloto: depende da migração da MCP-09, não instalada)");
const before5 = (await app(U.adminA, "GET", `demands?board_id=eq.${A.board}&select=id`)).data.length;
for (const role of ["adminA", "moderatorA", "executorA", "requesterA"]) {
  const r = await call(U[role], "create_demand", { board_id: A.board, title: "MCP14 - não deve existir" });
  check(`${role} | create_demand responde UNSUPPORTED`, code(r) === "UNSUPPORTED");
}
check("adminA | assign_demand responde UNSUPPORTED", code(await call(U.adminA, "assign_demand", { demand_id: env.d.futura, user_id: U.moderatorA.id })) === "UNSUPPORTED");
check("adminA | archive_board responde UNSUPPORTED", code(await call(U.adminA, "archive_board", { board_id: A.board })) === "UNSUPPORTED");
check("nenhuma demanda foi criada pelas rotas suspensas", (await app(U.adminA, "GET", `demands?board_id=eq.${A.board}&select=id`)).data.length === before5);
note("rotas ainda na trava", Object.keys(RESTRICTED_TOOLS).join(", "));

// ───────── J6 Edição e reagendamento ─────────
section("J6 Edição e reagendamento");
const D = env.d.proxima as string;
const readD = async () => (await app(U.adminA, "GET", `demands?id=eq.${D}&select=title,due_date,priority`)).data[0];
const events = async () => (await app(U.adminA, "GET", `demand_due_date_changes?demand_id=eq.${D}&select=id,reason`)).data as any[];
const d0 = await readD();
const ev0 = (await events()).length;
const edit = await call(U.executorA, "update_demand", { demand_id: D, title: "MCP14 - vence em breve (editada)" });
check("executorA | edição de título devolve o registro atualizado", code(edit) === "OK" && sc(edit).effect === "confirmed" && sc(edit).demand?.title === "MCP14 - vence em breve (editada)" && (await readD()).title === "MCP14 - vence em breve (editada)");
const mixed = await call(U.executorA, "update_demand", { demand_id: D, title: "MCP14 - não deve valer", due_date: day(6) });
const d1 = await readD();
check("executorA | pedido misto com prazo sem motivo é recusado sem alterar o título", code(mixed) === "VALIDATION" && d1.title === "MCP14 - vence em breve (editada)" && d1.due_date === d0.due_date, code(mixed));
const clear = await call(U.executorA, "update_demand", { demand_id: D, due_date: null });
check("executorA | limpar o prazo é recusado", code(clear) !== "OK" && (await readD()).due_date === d0.due_date, code(clear));
check("nenhum evento de histórico até aqui", (await events()).length === ev0, `${ev0} antes`);
const resch = await call(U.executorA, "reschedule_demand", { demand_id: D, new_due_date: day(5), reason: "Homologação MCP-14" });
const ev1 = await events();
check("executorA | reagendamento justificado gera exatamente um evento, com o motivo", code(resch) === "OK" && ev1.length === ev0 + 1 && ev1.some((e) => e.reason === "Homologação MCP-14") && (await readD()).due_date.slice(0, 10) !== d0.due_date.slice(0, 10), `eventos ${ev0} → ${ev1.length}`);
const hist = await call(U.executorA, "demand_deadline_history", { demand_id: D });
check("executorA | histórico pelo MCP mostra o mesmo evento que o aplicativo", code(hist) === "OK" && JSON.stringify(sc(hist)).includes("Homologação MCP-14"));
const again = await call(U.executorA, "reschedule_demand", { demand_id: D, new_due_date: day(5), reason: "Repetição" });
check("executorA | repetir a mesma data não grava novo evento", sc(again).effect === "already_applied" && (await events()).length === ev1.length, String(sc(again).effect ?? code(again)));
const dueNow = (await readD()).due_date;
for (const role of ["requesterA", "adminB", "requesterB"]) {
  const r1 = await call(U[role], "reschedule_demand", { demand_id: D, new_due_date: day(9), reason: "Não deve valer" });
  const r2 = await call(U[role], "update_demand", { demand_id: D, title: "MCP14 - invadida" });
  const now = await readD();
  check(`${role} | não reagenda nem edita demanda que não enxerga (mesma recusa de inexistente)`, code(r1) === "NOT_FOUND" && code(r2) === "NOT_FOUND" && now.due_date === dueNow && now.title === "MCP14 - vence em breve (editada)", `${code(r1)}/${code(r2)}`);
}
check("eventos de histórico inalterados depois das tentativas recusadas", (await events()).length === ev1.length);

// ───────── J7 Aprovação ─────────
section("J7 Solicitação e aprovação");
const mkReq = async (title: string) => {
  const r = await call(U.requesterA, "create_demand_request", { team_id: A.team, board_id: A.board, title });
  return { r, id: sc(r).request?.id as string | undefined };
};
const q1 = await mkReq("MCP14 - solicitação para aprovar");
const q2 = await mkReq("MCP14 - solicitação para recusar");
check("requesterA | cria duas solicitações", !!q1.id && !!q2.id, `${code(q1.r)}/${code(q2.r)}${q1.id ? "" : " " + (sc(q1.r).detail ?? "")}`);
const reqStatus = async (id: string) => (await app(U.adminA, "GET", `demand_requests?id=eq.${id}&select=status`)).data[0]?.status;
const demandCount = async () => (await app(U.adminA, "GET", `demands?board_id=eq.${A.board}&select=id`)).data.length;
if (q1.id && q2.id) {
  const n0 = await demandCount();
  const approveArgs = { request_id: q1.id, action: "approve", responsible_user_id: U.executorA.id, due_date: day(30) };
  for (const role of ["requesterA", "adminB", "requesterB"]) {
    const r = await call(U[role], "respond_to_request", approveArgs);
    check(`${role} | não aprova a solicitação`, code(r) !== "OK" && (await reqStatus(q1.id)) === "pending", code(r));
  }
  const exec = await call(U.executorA, "respond_to_request", approveArgs);
  note("executorA | aprovação (o aplicativo reserva a aprovação a administrador e coordenador)", `${code(exec)}; solicitação ${await reqStatus(q1.id)}`);
  if (code(exec) === "OK") failed++, rows.push("FAIL | executorA aprovou a solicitação");
  const noResp = await call(U.moderatorA, "respond_to_request", { request_id: q1.id, action: "approve" });
  check("moderatorA | aprovação sem responsável é recusada e a solicitação segue pendente", code(noResp) === "VALIDATION" && (await reqStatus(q1.id)) === "pending" && (await demandCount()) === n0, code(noResp));
  const ok1 = await call(U.moderatorA, "respond_to_request", approveArgs);
  const parent = sc(ok1).parent_id as string | undefined;
  check("moderatorA | aprovação confirma só com a demanda criada", code(ok1) === "OK" && !!parent && (await reqStatus(q1.id)) === "approved" && (await demandCount()) === n0 + 1, `demandas ${n0} → ${await demandCount()}`);
  const ok2 = await call(U.moderatorA, "respond_to_request", approveArgs);
  check("moderatorA | aprovar de novo devolve a mesma demanda, sem criar outra", sc(ok2).parent_id === parent && (await demandCount()) === n0 + 1, String(sc(ok2).effect ?? code(ok2)));
  if (parent) {
    const pri = (await app(U.adminA, "GET", `demand_assignees?demand_id=eq.${parent}&select=user_id,is_primary`)).data as any[];
    check("demanda aprovada tem um único responsável principal, o indicado", pri.filter((p) => p.is_primary).length === 1 && pri.find((p) => p.is_primary)?.user_id === U.executorA.id);
    check("requesterA | enxerga a demanda que pediu, e só ela", set(list(await call(U.requesterA, "list_demands", { board_id: A.board }), "demands").map((d) => d.id)) === set([parent]));
    env.d.aprovada = parent;
  }
  const rej0 = await call(U.adminA, "respond_to_request", { request_id: q2.id, action: "reject" });
  check("adminA | rejeição sem justificativa é recusada", code(rej0) === "VALIDATION" && (await reqStatus(q2.id)) === "pending");
  const rej1 = await call(U.adminA, "respond_to_request", { request_id: q2.id, action: "reject", reason: "Homologação MCP-14" });
  check("adminA | rejeição justificada não cria demanda", code(rej1) === "OK" && (await reqStatus(q2.id)) === "rejected" && (await demandCount()) === n0 + 1);
  const rej2 = await call(U.adminA, "respond_to_request", { request_id: q2.id, action: "approve", responsible_user_id: U.executorA.id, due_date: day(30) });
  check("adminA | solicitação já rejeitada não é aprovada depois", code(rej2) !== "OK" && (await demandCount()) === n0 + 1, code(rej2));
}

// ───────── J8 Resumo ─────────
section("J8 Resumo operacional");
const metrics = await app(U.adminA, "POST", "rpc/get_board_metrics", { p_board_id: A.board, p_from: null, p_to: null, p_member_id: null, p_tz: "America/Sao_Paulo" });
const ref = metrics.data?.current ?? metrics.data ?? {};
note("referência do aplicativo (get_board_metrics, administrador)", `ativas=${ref.active_total} abertas=${ref.open} entregues=${ref.delivered_total} atrasadas=${ref.overdue} vencem_em_7d=${ref.due_soon_7d}`);
const over = await call(U.adminA, "overdue_demands", { board_id: A.board });
const soon = await call(U.adminA, "due_soon_demands", { board_id: A.board });
const snapB = await call(U.adminA, "get_operational_snapshot", { board_id: A.board });
const snapT = await call(U.adminA, "get_operational_snapshot", { team_id: A.team });
const summary = await call(U.adminA, "board_summary_stats", { board_id: A.board });
const rowsOf = (r: any) => { const k = Object.keys(sc(r)).find((x) => Array.isArray(sc(r)[x]) && x !== "warnings"); return k ? list(r, k) : []; };
const overIds = rowsOf(over).map((d) => d.id), soonIds = rowsOf(soon).map((d) => d.id);
const cB = sc(snapB).counts ?? {}, cT = sc(snapT).counts ?? {};
check("adminA | resumo, listas e panorama respondem", [over, soon, snapB, snapT, summary].every((r) => code(r) === "OK"), [over, soon, snapB, snapT, summary].map(code).join("/"));
check("adminA | atrasos: lista = panorama = referência do aplicativo", overIds.length === cB.overdue && cB.overdue === ref.overdue && set(overIds) === set([env.d.atrasada]), `lista ${overIds.length}, panorama ${cB.overdue}, referência ${ref.overdue}`);
check("adminA | próximos vencimentos: lista = panorama = referência do aplicativo", soonIds.length === cB.due_soon && cB.due_soon === ref.due_soon_7d && soonIds.includes(D), `lista ${soonIds.length}, panorama ${cB.due_soon}, referência ${ref.due_soon_7d}`);
check("adminA | panorama por equipe = panorama do único quadro, sem parcial", JSON.stringify(cT) === JSON.stringify(cB) && sc(snapT).partial !== true && sc(snapB).partial !== true, JSON.stringify(cB));
check("adminA | panorama informa data de referência, fuso e cobertura", !!sc(snapB).reference?.today && !!sc(snapB).reference?.timezone && !!sc(snapB).coverage);
check("adminA | panorama sem escopo devolve erro de validação", code(await call(U.adminA, "get_operational_snapshot", {})) === "VALIDATION");
for (const role of ["moderatorA", "executorA"]) {
  const s = await call(U[role], "get_operational_snapshot", { board_id: A.board });
  check(`${role} | panorama igual ao do administrador`, JSON.stringify(sc(s).counts) === JSON.stringify(cB));
}
const rOver = await call(U.requesterA, "overdue_demands", { board_id: A.board });
const rSnap = await call(U.requesterA, "get_operational_snapshot", { board_id: A.board });
check("requesterA | não recebe a demanda atrasada de outra pessoa nem os totais do quadro", !rowsOf(rOver).some((d) => d.id === env.d.atrasada) && (code(rSnap) !== "OK" || (sc(rSnap).counts?.overdue ?? 0) === 0), `lista ${code(rOver)}, panorama ${code(rSnap)}${code(rSnap) === "OK" ? " " + JSON.stringify(sc(rSnap).counts) : ""}`);
for (const role of ["adminB", "requesterB"]) {
  const rs = await Promise.all([
    call(U[role], "board_summary_stats", { board_id: A.board }), call(U[role], "get_operational_snapshot", { board_id: A.board }),
    call(U[role], "overdue_demands", { board_id: A.board }), call(U[role], "due_soon_demands", { board_id: A.board }),
  ]);
  const text = JSON.stringify(rs.map(sc));
  check(`${role} | resumo, panorama, atrasos e vencimentos do quadro A são recusados como inexistentes, sem nome nem totais`,
    rs.every((r) => code(r) === "NOT_FOUND") && !text.includes("MCP TESTE A") && !text.includes("total_count"), rs.map(code).join("/"));
  const t = await call(U[role], "get_operational_snapshot", { team_id: A.team });
  check(`${role} | panorama da equipe A não cobre nenhum quadro`, code(t) !== "OK" || (sc(t).coverage?.boards_total === 0 && sc(t).counts?.total === 0), code(t));
}
const direct = await app(U.adminB, "POST", "rpc/get_board_metrics", { p_board_id: A.board, p_from: null, p_to: null, p_member_id: null, p_tz: "America/Sao_Paulo" });
note("PENDÊNCIA fora do MCP | adminB chama a função de resumo do banco direto para o quadro A", direct.status === 200 ? "RESPONDE com os totais (correção preparada em docs/mcp/sql/MCP-14-isolamento-do-resumo.sql, não instalada)" : `recusada (${direct.status})`);

// ───────── J9 Demais escritas liberadas ─────────
section("J9 Link público, anexo e exclusão (rotas liberadas nas MCP-08, 12 e 13)");
const F = env.d.futura as string;
for (const role of ["requesterA", "adminB"]) {
  const r = await call(U[role], "create_demand_share_token", { demand_id: F, confirm_public_access: true, expires_in: "1h" });
  check(`${role} | não emite link público da demanda`, code(r) !== "OK", code(r));
}
check("executorA | link sem confirmar o alcance público é recusado", code(await call(U.executorA, "create_demand_share_token", { demand_id: F, expires_in: "1h" })) === "VALIDATION");
const link = await call(U.executorA, "create_demand_share_token", { demand_id: F, confirm_public_access: true, expires_in: "1h" });
const secret = String(sc(link).share_url ?? "").split("/").pop() ?? "";
const links = await call(U.executorA, "list_demand_share_tokens", { demand_id: F });
check("executorA | cria link com validade de 1 hora e ingresso automático desligado", code(link) === "OK" && secret.length >= 32 && sc(link).token?.auto_join_board === false && !!sc(link).token?.expires_at);
check("executorA | lista mostra o link sem o segredo", list(links, "tokens").length === 1 && secret.length > 0 && !JSON.stringify(sc(links)).includes(secret));
if (sc(link).token?.id) check("executorA | revoga o link", code(await call(U.executorA, "revoke_demand_share_token", { token_id: sc(link).token.id })) === "OK");

const up = await call(U.executorA, "request_attachment_upload", { demand_id: F, file_name: "mcp14-sintetico.txt", content_type: "text/plain", file_size: 12 });
let attId: string | undefined;
if (code(up) === "OK") {
  const put = await fetch(sc(up).upload_url, { method: "PUT", headers: { "Content-Type": "text/plain" }, body: "mcp14 teste\n" });
  const conf = await call(U.executorA, "confirm_attachment_upload", { demand_id: F, storage_path: sc(up).storage_path, file_name: "mcp14-sintetico.txt", content_type: "text/plain", file_size: 12 });
  attId = sc(conf).attachment?.id;
  check("executorA | envia um anexo fictício pelo armazenamento real", put.ok && !!attId, `envio ${put.status}, registro ${code(conf)}`);
} else check("executorA | envia um anexo fictício pelo armazenamento real", false, `${code(up)} ${sc(up).detail ?? ""}`);
if (attId) {
  const attCount = async () => (await app(U.adminA, "GET", `demand_attachments?id=eq.${attId}&select=id`)).data.length;
  const m = await call(U.moderatorA, "delete_attachment", { attachment_id: attId });
  check("moderatorA | não exclui anexo enviado por outra pessoa", code(m) === "PERMISSION_DENIED" && (await attCount()) === 1, code(m));
  const b = await call(U.adminB, "delete_attachment", { attachment_id: attId });
  check("adminB | anexo da equipe A é tratado como inexistente", code(b) === "NOT_FOUND" && (await attCount()) === 1, code(b));
  const del = await call(U.executorA, "delete_attachment", { attachment_id: attId });
  check("executorA | exclui o anexo: arquivo removido do armazenamento real e registro excluído", code(del) === "OK" && sc(del).steps?.object === "removed" && sc(del).steps?.record === "deleted" && (await attCount()) === 0, code(del) === "OK" ? JSON.stringify(sc(del).steps) : `${code(del)} ${sc(del).detail ?? ""} ${JSON.stringify(sc(del).steps ?? {})}`);
  const signed = await fetch(`${URL}/storage/v1/object/sign/demand-attachments/${sc(up).storage_path}`, { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${U.executorA.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 60 }) });
  check("o arquivo não existe mais no armazenamento", !signed.ok, `assinatura ${signed.status}`);
  check("executorA | repetir a exclusão não encontra o anexo", code(await call(U.executorA, "delete_attachment", { attachment_id: attId })) === "NOT_FOUND");
}

const archived = async () => (await app(U.adminA, "GET", `demands?id=eq.${F}&select=archived`)).data[0]?.archived;
check("adminA | exclusão sem o título de confirmação correto é recusada", code(await call(U.adminA, "delete_demand", { demand_id: F, confirm: true, confirm_title: "outro título" })) !== "OK" && (await archived()) === false);
for (const role of ["requesterA", "adminB"]) {
  const r = await call(U[role], "delete_demand", { demand_id: F, confirm: true, confirm_title: "MCP14 - futura" });
  check(`${role} | não exclui demanda que não enxerga`, code(r) === "NOT_FOUND" && (await archived()) === false, code(r));
}
const t1 = await call(U.adminA, "delete_demand", { demand_id: F, confirm: true, confirm_title: "MCP14 - futura" });
check("adminA | exclusão envia para a lixeira", code(t1) === "OK" && sc(t1).effect === "confirmed" && (await archived()) === true);
const t2 = await call(U.adminA, "delete_demand", { demand_id: F, confirm: true, confirm_title: "MCP14 - futura" });
check("adminA | repetir registra uma única remoção (estado já aplicado)", sc(t2).effect === "already_applied", String(sc(t2).effect ?? code(t2)));
const t3 = await call(U.adminA, "delete_demand", { demand_id: F, confirm: true, confirm_title: "MCP14 - futura", permanent: true });
check("adminA | exclusão definitiva a partir da lixeira", code(t3) === "OK" && (await app(U.adminA, "GET", `demands?id=eq.${F}&select=id`)).data.length === 0);
check("adminA | repetir a definitiva não encontra a demanda", code(await call(U.adminA, "delete_demand", { demand_id: F, confirm: true, confirm_title: "MCP14 - futura", permanent: true })) === "NOT_FOUND");

// ───────── J10 Reversão por rota ─────────
section("J10 Plano de reversão: suspender e devolver uma rota sem alterar código");
const titleNow = (await readD()).title;
process.env[SUSPEND_ENV] = "update_demand";
const s1 = await call(U.executorA, "update_demand", { demand_id: D, title: "MCP14 - não deve valer" });
check("update_demand suspensa responde UNSUPPORTED e não altera a demanda", code(s1) === "UNSUPPORTED" && (await readD()).title === titleNow);
check("as outras rotas seguem funcionando durante a suspensão", code(await call(U.executorA, "get_demand", { demand_id: D })) === "OK" && sc(await call(U.executorA, "reschedule_demand", { demand_id: D, new_due_date: day(5), reason: "Repetição" })).effect === "already_applied");
delete process.env[SUSPEND_ENV];
const s2 = await call(U.executorA, "update_demand", { demand_id: D, title: "MCP14 - vence em breve (devolvida)" });
check("retirado o nome, update_demand volta a gravar", code(s2) === "OK" && (await readD()).title === "MCP14 - vence em breve (devolvida)");
process.env[RELEASE_ENV] = "create_demand";
const rel = await call(U.adminA, "create_demand", { board_id: A.board, title: "MCP14 - não deve existir" });
delete process.env[RELEASE_ENV];
check("liberar create_demand sem a migração não cria nada (por isso fica fora do piloto)", code(rel) === "UNSUPPORTED" && /não está instalada/.test(String(sc(rel).detail)) && (await app(U.adminA, "GET", `demands?board_id=eq.${A.board}&title=eq.MCP14 - não deve existir&select=id`)).data.length === 0, code(rel));

console.log(rows.join("\n"));
console.log(`\n${rows.filter((r) => r.startsWith("ok  ") || r.startsWith("FAIL")).length} conferências, ${failed} falhas`);
process.exit(failed ? 1 : 0);
