/**
 * MCP-23 — incluir, trocar papel e retirar integrantes de quadro, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas, as regras de acesso por linha e o gatilho de board_members
 * copiados do SoMA+ (fixtures/membros-apoio.sql) e a função da MCP-23. Os handlers das fontes rodam como no
 * servidor (trava, identidade, permissão, confirmação e contrato), com a sessão de contas fictícias.
 * Nada aqui toca o banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/permissoes-esquema.sql e2e/mcp/fixtures/quadros-apoio.sql e2e/mcp/fixtures/membros-apoio.sql \
 *     docs/mcp/sql/MCP-23-ultimo-administrador-do-quadro.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/membros.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp23.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-de-confirmacao-local-so-deste-teste-0123456789"; // só vale neste processo
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp23.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  return realFetch(url.replace("http://mcp23.local/rest/v1", API), init);
}) as typeof fetch;
for (const m of ["info", "warn", "error"] as const) console[m] = () => {};

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACC = {
  adminA: U(1), moderadorEquipeA: U(2), agenteA: U(3), solicitanteA: U(4), foraA: U(5), novaA: U(6), coordA: U(7),
  admin2A: U(8), externoA: U(9), adminB: U(10), agenteB: U(11),
};
const NAME: Record<string, string> = Object.fromEntries(Object.entries(ACC).map(([k, v]) => [v, k]));
const TEAM_A = U(101), TEAM_B = U(102), BOARD_X = U(201), BOARD_X2 = U(203), BOARD_Y = U(202), MISSING = U(999);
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
const code = (r: any) => (r?.isError ? sc(r).domain_code : sc(r).effect === "already_applied" ? "JA_APLICADO" : "OK");
const tokenOf = (r: any) => sc(r).confirmation?.token as string | undefined;
/** A pessoa confirma: a segunda chamada repete os argumentos com o código emitido. */
const confirmed = async (user: string, name: string, input: Record<string, unknown>) => {
  const ask = await call(user, name, input);
  return tokenOf(ask) ? call(user, name, { ...input, confirmation_token: tokenOf(ask) }) : ask;
};
const direct = (user: string) => createClient("http://mcp23.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
const n = (q: string) => Number(sql(`select count(*) from ${q}`));
const boardName = (id: string) => (id === BOARD_X ? "X" : id === BOARD_X2 ? "X2" : "Y");
/** Vínculos de quadro como estão no banco: quadro:conta:papel. */
const links = () => sql("select board_id || ' ' || user_id || ' ' || role from board_members order by board_id, user_id").split("\n").filter(Boolean)
  .map((l) => { const [b, u, r] = l.split(" "); return `${boardName(b)}:${NAME[u] ?? u}:${r}`; });
const admins = (board = BOARD_X) => n(`board_members where board_id='${board}' and role='admin'`);
const accounts = () => sql("select md5(string_agg(id::text || full_name, ',' order by id)) || ' ' || count(*) from profiles") + " | " + sql("select md5(string_agg(team_id::text || user_id::text || role::text || member_kind, ',' order by team_id, user_id)) || ' ' || count(*) from team_members");
const diff = (before: string[], after: string[]) => {
  const gone = before.filter((l) => !after.includes(l)), came = after.filter((l) => !before.includes(l));
  return gone.length || came.length ? `saiu [${gone.join(", ")}] · entrou [${came.join(", ")}]` : "sem diferença";
};

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const note = (t: string) => out.push(`obs  | ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };

const seedBase = `
set session_replication_role = replica;
truncate teams, team_members, profiles, boards, board_members cascade;
insert into profiles (id, full_name) select u, 'Pessoa fictícia ' || row_number() over () from unnest(array[${Object.values(ACC).map((u) => `'${u}'`).join(",")}]::uuid[]) u;
insert into teams (id, name, access_code, created_by) values ('${TEAM_A}', 'MCP TESTE A', 'CODIGO-FICTICIO-A', '${ACC.adminA}'), ('${TEAM_B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B', '${ACC.adminB}');
insert into team_members (team_id, user_id, role, member_kind) values
  ('${TEAM_A}','${ACC.adminA}','executor','internal'), ('${TEAM_A}','${ACC.moderadorEquipeA}','moderator','internal'), ('${TEAM_A}','${ACC.agenteA}','executor','internal'),
  ('${TEAM_A}','${ACC.solicitanteA}','requester','internal'), ('${TEAM_A}','${ACC.foraA}','executor','internal'), ('${TEAM_A}','${ACC.novaA}','executor','internal'),
  ('${TEAM_A}','${ACC.coordA}','executor','internal'), ('${TEAM_A}','${ACC.admin2A}','executor','internal'), ('${TEAM_A}','${ACC.externoA}','requester','client_external'),
  ('${TEAM_B}','${ACC.adminB}','admin','internal'), ('${TEAM_B}','${ACC.agenteB}','executor','internal');
insert into boards (id, team_id, name, created_by) values ('${BOARD_X}', '${TEAM_A}', 'Quadro X', '${ACC.adminA}'), ('${BOARD_X2}', '${TEAM_A}', 'Quadro X2', '${ACC.adminA}'), ('${BOARD_Y}', '${TEAM_B}', 'Quadro Y', '${ACC.adminB}');
`;
const membersBase = `
delete from board_members;
insert into board_members (board_id, user_id, role) values
  ('${BOARD_X}','${ACC.adminA}','admin'), ('${BOARD_X}','${ACC.admin2A}','admin'), ('${BOARD_X}','${ACC.coordA}','moderator'), ('${BOARD_X}','${ACC.agenteA}','executor'), ('${BOARD_X}','${ACC.solicitanteA}','requester'),
  ('${BOARD_X2}','${ACC.adminA}','admin'), ('${BOARD_X2}','${ACC.agenteA}','moderator'),
  ('${BOARD_Y}','${ACC.adminB}','admin'), ('${BOARD_Y}','${ACC.agenteB}','executor');
`;
sql(seedBase + membersBase);
const reset = () => sql("set session_replication_role = replica;" + membersBase);
note("Na equipe A ninguém do quadro é gestor da equipe, exceto a conta moderadorEquipeA (fora do quadro): o papel no quadro é o que decide.");

// ───────────────────────────────────────────────────────────────── 1. inclusão
section("1. add_board_member só inclui: nunca altera o papel de quem já participa");
{
  const X = { board_id: BOARD_X };
  let before = links();
  const ask = await call(ACC.adminA, "add_board_member", { ...X, user_id: ACC.novaA, role: "executor" });
  check("primeira chamada pede a confirmação da pessoa e não grava", code(ask) === "CONFIRMATION_REQUIRED" && diff(before, links()) === "sem diferença");
  check("a confirmação nomeia o quadro e a pessoa", sc(ask).confirmation?.target?.id === BOARD_X && sc(ask).confirmation?.target?.label === "Quadro X" && sc(ask).confirmation?.target?.member_user_id === ACC.novaA);
  const added = await call(ACC.adminA, "add_board_member", { ...X, user_id: ACC.novaA, role: "executor", confirmation_token: tokenOf(ask) });
  check("inclui quem não participava", code(added) === "OK" && sc(added).already_member === false && sc(added).member?.role === "executor" && sc(added).member?.added_by === ACC.adminA, diff(before, links()));
  check("a resposta nomeia o quadro e a pessoa", sc(added).board?.name === "Quadro X" && sc(added).person?.user_id === ACC.novaA);

  before = links();
  const same = await call(ACC.adminA, "add_board_member", { ...X, user_id: ACC.novaA, role: "executor" });
  check("repetir com o mesmo papel: estado já aplicado, sem confirmação, sem gravação", code(same) === "JA_APLICADO" && sc(same).already_member === true && diff(before, links()) === "sem diferença");
  for (const role of ["admin", "moderator", "requester"]) {
    const r = await call(ACC.adminA, "add_board_member", { ...X, user_id: ACC.novaA, role });
    check(`incluir de novo como ${role}: recusa (CONFLICT), papel preservado`, code(r) === "CONFLICT" && sc(r).effect === "none" && !tokenOf(r) && diff(before, links()) === "sem diferença", diff(before, links()));
  }
  // O que a revisão de referência fazia: gravação "incluir ou atualizar" (upsert) pela API de dados.
  const up = await direct(ACC.adminA).from("board_members").upsert({ board_id: BOARD_X, user_id: ACC.novaA, role: "admin" }, { onConflict: "board_id,user_id" }).select("role").maybeSingle();
  note(`comparação — a gravação antiga (upsert pela API de dados, mesma conta): papel de novaA passou a "${up.data?.role ?? up.error?.code}" sem aviso. ${diff(before, links())}`);
  check("comparação: o upsert antigo trocava o papel em silêncio (o que a issue descreve)", up.data?.role === "admin");
  reset();

  before = links();
  const outside = await call(ACC.adminA, "add_board_member", { ...X, user_id: ACC.agenteB, role: "executor" });
  const missing = await call(ACC.adminA, "add_board_member", { ...X, user_id: MISSING, role: "executor" });
  check("pessoa de outra equipe não entra no quadro; mesma recusa de pessoa inexistente", code(outside) === "NOT_FOUND" && code(missing) === "NOT_FOUND" && sc(outside).detail === sc(missing).detail && diff(before, links()) === "sem diferença");
  const viaApi = await direct(ACC.adminA).from("board_members").insert({ board_id: BOARD_X, user_id: ACC.agenteB, role: "executor" }).select("role").maybeSingle();
  note(`comparação — pela API de dados a mesma inclusão de pessoa de outra equipe ${viaApi.error ? `é recusada (${viaApi.error.code})` : "é ACEITA pelo banco (só o MCP e a lista da tela impedem)"}.`);
  reset();
  const cross = await call(ACC.adminB, "add_board_member", { ...X, user_id: ACC.agenteB, role: "executor" });
  const none = await call(ACC.adminB, "add_board_member", { board_id: MISSING, user_id: ACC.agenteB, role: "executor" });
  check("administrador de outra equipe: quadro alheio responde como quadro inexistente", code(cross) === "NOT_FOUND" && sc(cross).detail === sc(none).detail && diff(before, links()) === "sem diferença");

  const ext = await confirmed(ACC.adminA, "add_board_member", { ...X, user_id: ACC.externoA, role: "executor" });
  check("integrante externo entra como solicitante e a resposta comunica o papel efetivo", code(ext) === "OK" && sc(ext).member?.role === "requester" && (sc(ext).warnings ?? []).length === 1);
  const extUp = await confirmed(ACC.adminA, "update_board_member_role", { ...X, user_id: ACC.externoA, role: "executor" });
  check("integrante externo não muda de solicitante: recusa clara", code(extUp) === "VALIDATION" && links().includes("X:externoA:requester"));
  reset();

  // Duas contas incluem a mesma pessoa ao mesmo tempo, com papéis diferentes.
  let ok = 0, refusedN = 0, bad = 0;
  for (let i = 0; i < 20; i++) {
    reset();
    const [t1, t2] = await Promise.all([
      call(ACC.adminA, "add_board_member", { ...X, user_id: ACC.novaA, role: "executor" }),
      call(ACC.admin2A, "add_board_member", { ...X, user_id: ACC.novaA, role: "moderator" }),
    ]);
    const [r1, r2] = await Promise.all([
      call(ACC.adminA, "add_board_member", { ...X, user_id: ACC.novaA, role: "executor", confirmation_token: tokenOf(t1) }),
      call(ACC.admin2A, "add_board_member", { ...X, user_id: ACC.novaA, role: "moderator", confirmation_token: tokenOf(t2) }),
    ]);
    const rows = sql(`select role from board_members where board_id='${BOARD_X}' and user_id='${ACC.novaA}'`).split("\n").filter(Boolean);
    const winners = [r1, r2].filter((r) => code(r) === "OK");
    if (rows.length === 1 && winners.length === 1 && sc(winners[0]).member.role === rows[0] && [r1, r2].filter((r) => code(r) === "CONFLICT").length === 1) { ok++; refusedN++; } else bad++;
  }
  check("20 inclusões simultâneas da mesma pessoa com papéis diferentes: um vínculo, o papel de quem chegou primeiro, a outra recebe CONFLICT", bad === 0, `rodadas certas ${ok}/20`);
  reset();
}

// ───────────────────────────────────────────────────────────────── 2. troca de papel
section("2. update_board_member_role: só quem pode altera o nível de acesso");
{
  out.push("conta que pede | papel no quadro X | troca agenteA → coordenador | vínculos depois");
  const MATRIX: Array<[string, string, string]> = [
    [ACC.adminA, "administrador do quadro", "OK"], [ACC.moderadorEquipeA, "fora do quadro; moderador da equipe", "OK"],
    [ACC.coordA, "coordenador do quadro", "PERMISSION_DENIED"], [ACC.agenteA, "agente (o próprio papel)", "PERMISSION_DENIED"], [ACC.solicitanteA, "solicitante", "PERMISSION_DENIED"],
    [ACC.foraA, "da equipe, fora do quadro", "NOT_FOUND"], [ACC.adminB, "administrador de outra equipe", "NOT_FOUND"],
  ];
  for (const [user, label, expected] of MATRIX) {
    reset(); const before = links();
    const r = await confirmed(user, "update_board_member_role", { board_id: BOARD_X, user_id: ACC.agenteA, role: "moderator" });
    const d = diff(before, links());
    out.push(`${NAME[user]} | ${label} | ${code(r)} | ${d}`);
    check(`${NAME[user]}: ${expected}`, code(r) === expected && (expected === "OK" ? d === "saiu [X:agenteA:executor] · entrou [X:agenteA:moderator]" : d === "sem diferença"), d);
    if (expected === "OK") check(`${NAME[user]}: a resposta traz o papel anterior e o vínculo do outro quadro não muda`, sc(r).previous_role === "executor" && links().includes("X2:agenteA:moderator"));
  }
  reset();
  note("O coordenador do quadro passaria pela regra do banco (política de alteração aceita administrador ou coordenador); a recusa dele é do MCP, anterior à gravação.");
  const dbCoord = await direct(ACC.coordA).from("board_members").update({ role: "moderator" }).eq("board_id", BOARD_X).eq("user_id", ACC.agenteA).select("role");
  check("comparação: pela API de dados o coordenador consegue trocar papel (o banco permite; o MCP é mais restrito)", (dbCoord.data ?? []).length === 1);
  reset();

  let before = links();
  const notMember = await call(ACC.adminA, "update_board_member_role", { board_id: BOARD_X, user_id: ACC.novaA, role: "executor" });
  check("trocar papel de quem não participa não inclui ninguém", code(notMember) === "NOT_FOUND" && diff(before, links()) === "sem diferença");
  const same = await call(ACC.adminA, "update_board_member_role", { board_id: BOARD_X, user_id: ACC.agenteA, role: "executor" });
  check("mesmo papel: estado já aplicado, sem confirmação", code(same) === "JA_APLICADO" && diff(before, links()) === "sem diferença");

  // Código de confirmação emitido para um papel; o papel muda antes da segunda chamada.
  const ask = await call(ACC.adminA, "update_board_member_role", { board_id: BOARD_X, user_id: ACC.agenteA, role: "moderator" });
  sql(`update board_members set role='requester' where board_id='${BOARD_X}' and user_id='${ACC.agenteA}'`);
  const stale = await call(ACC.adminA, "update_board_member_role", { board_id: BOARD_X, user_id: ACC.agenteA, role: "moderator", confirmation_token: tokenOf(ask) });
  check("confirmação dada para o papel antigo não vale depois que o papel mudou: nova confirmação, nada gravado", code(stale) === "CONFIRMATION_REQUIRED" && links().includes("X:agenteA:requester"));
  reset();

  // Duas trocas simultâneas da mesma pessoa: só uma grava; a outra não sobrescreve.
  let clean = 0; const seen: Record<string, number> = {};
  for (let i = 0; i < 20; i++) {
    reset();
    const a1 = { board_id: BOARD_X, user_id: ACC.agenteA, role: "moderator" }, a2 = { board_id: BOARD_X, user_id: ACC.agenteA, role: "requester" };
    const [t1, t2] = await Promise.all([call(ACC.adminA, "update_board_member_role", a1), call(ACC.admin2A, "update_board_member_role", a2)]);
    const [r1, r2] = await Promise.all([
      call(ACC.adminA, "update_board_member_role", { ...a1, confirmation_token: tokenOf(t1) }), call(ACC.admin2A, "update_board_member_role", { ...a2, confirmation_token: tokenOf(t2) }),
    ]);
    const final = sql(`select role from board_members where board_id='${BOARD_X}' and user_id='${ACC.agenteA}'`);
    const wins = [r1, r2].filter((r) => code(r) === "OK");
    const key = [code(r1), code(r2)].sort().join("+"); seen[key] = (seen[key] ?? 0) + 1;
    if (wins.length === 1 && sc(wins[0]).member.role === final && sc(wins[0]).previous_role === "executor") clean++;
  }
  check("20 trocas simultâneas do papel da mesma pessoa: exatamente uma grava, a partir do papel lido; a outra é recusada sem sobrescrever", clean === 20, JSON.stringify(seen));
  reset();
}

// ───────────────────────────────────────────────────────────────── 3. retirada
section("3. remove_board_member: retira só o vínculo com o quadro certo");
{
  const before = links(), acc = accounts();
  const ask = await call(ACC.adminA, "remove_board_member", { board_id: BOARD_X, user_id: ACC.agenteA });
  check("a confirmação nomeia o quadro e a pessoa e diz o que não muda", code(ask) === "CONFIRMATION_REQUIRED" && sc(ask).confirmation?.target?.label === "Quadro X" && sc(ask).confirmation?.target?.member_user_id === ACC.agenteA && /outros quadros/.test(sc(ask).confirmation?.reach ?? ""));
  const other = await call(ACC.adminA, "remove_board_member", { board_id: BOARD_X2, user_id: ACC.agenteA, confirmation_token: tokenOf(ask) });
  const otherPerson = await call(ACC.adminA, "remove_board_member", { board_id: BOARD_X, user_id: ACC.solicitanteA, confirmation_token: tokenOf(ask) });
  check("o código de um quadro ou de uma pessoa não serve para outro", code(other) === "CONFIRMATION_REQUIRED" && code(otherPerson) === "CONFIRMATION_REQUIRED" && diff(before, links()) === "sem diferença");
  const removed = await call(ACC.adminA, "remove_board_member", { board_id: BOARD_X, user_id: ACC.agenteA, confirmation_token: tokenOf(ask) });
  const after = links();
  out.push(`vínculos antes : ${before.join(", ")}`, `vínculos depois: ${after.join(", ")}`, `diferença      : ${diff(before, after)}`);
  check("retira exatamente o vínculo pedido", code(removed) === "OK" && diff(before, after) === "saiu [X:agenteA:executor] · entrou []");
  check("a resposta confirma o quadro, a pessoa e o papel retirado", sc(removed).board?.name === "Quadro X" && sc(removed).person?.user_id === ACC.agenteA && sc(removed).removed_role === "executor" && sc(removed).scope === "board_membership" && sc(removed).deleted_id === ACC.agenteA);
  check("a conta, a participação na equipe e o outro quadro da pessoa ficam intactos", accounts() === acc && after.includes("X2:agenteA:moderator"));
  const again = await call(ACC.adminA, "remove_board_member", { board_id: BOARD_X, user_id: ACC.agenteA });
  const replay = await call(ACC.adminA, "remove_board_member", { board_id: BOARD_X, user_id: ACC.agenteA, confirmation_token: tokenOf(ask) });
  check("repetir não confirma nova remoção (nem com o código antigo) e não pede confirmação", code(again) === "NOT_FOUND" && code(replay) === "NOT_FOUND" && !sc(again).deleted_id && !tokenOf(again) && diff(after, links()) === "sem diferença");
  reset();

  out.push("conta que pede | papel no quadro X | retira solicitanteA | retira admin2A (administrador)");
  for (const [user, label, plain, adminTarget] of [
    [ACC.adminA, "administrador do quadro", "OK", "OK"], [ACC.moderadorEquipeA, "fora do quadro; moderador da equipe", "OK", "OK"],
    [ACC.coordA, "coordenador do quadro", "OK", "PERMISSION_DENIED"], [ACC.agenteA, "agente", "PERMISSION_DENIED", "PERMISSION_DENIED"],
    [ACC.foraA, "da equipe, fora do quadro", "NOT_FOUND", "NOT_FOUND"], [ACC.adminB, "administrador de outra equipe", "NOT_FOUND", "NOT_FOUND"],
  ] as const) {
    reset(); const r1 = await confirmed(user, "remove_board_member", { board_id: BOARD_X, user_id: ACC.solicitanteA }); const gone1 = !links().includes("X:solicitanteA:requester");
    reset(); const r2 = await confirmed(user, "remove_board_member", { board_id: BOARD_X, user_id: ACC.admin2A }); const gone2 = !links().includes("X:admin2A:admin");
    out.push(`${NAME[user]} | ${label} | ${code(r1)} | ${code(r2)}`);
    check(`${NAME[user]}: ${plain} / ${adminTarget}`, code(r1) === plain && code(r2) === adminTarget && gone1 === (plain === "OK") && gone2 === (adminTarget === "OK"));
  }
  reset();
  const self = await call(ACC.adminA, "remove_board_member", { board_id: BOARD_X, user_id: ACC.adminA });
  check("ninguém retira a si mesmo por aqui", code(self) === "PERMISSION_DENIED");
}

// ───────────────────────────────────────────────────────────────── 4. último administrador
section("4. O quadro mantém pelo menos um administrador");
{
  sql(`delete from board_members where board_id='${BOARD_X}' and user_id='${ACC.admin2A}'`); // adminA passa a ser o único
  const before = links();
  for (const [name, extra] of [["update_board_member_role", { role: "executor" }], ["remove_board_member", {}]] as const) {
    const r = await call(ACC.moderadorEquipeA, name, { board_id: BOARD_X, user_id: ACC.adminA, ...extra });
    check(`${name} do único administrador (pedido pela gestão da equipe): recusa antes da confirmação`, code(r) === "PERMISSION_DENIED" && /sem administrador/.test(sc(r).detail ?? "") && !tokenOf(r) && diff(before, links()) === "sem diferença");
  }
  const viaFn = await direct(ACC.moderadorEquipeA).rpc("mcp_change_board_member", { p_board_id: BOARD_X, p_user_id: ACC.adminA, p_expected_role: "admin" });
  check("a função do banco também recusa e desfaz (LAST_BOARD_ADMIN), mesmo chamada sem a leitura do MCP", /LAST_BOARD_ADMIN/.test(viaFn.error?.message ?? "") && diff(before, links()) === "sem diferença");
  const blocked = await direct(ACC.agenteA).rpc("mcp_change_board_member", { p_board_id: BOARD_X, p_user_id: ACC.coordA, p_expected_role: "moderator" });
  check("a função não amplia acesso: agente do quadro não altera nada por ela", (blocked.data as any)?.applied === false && diff(before, links()) === "sem diferença");
  reset();

  // Dois administradores, cada um rebaixando o outro ao mesmo tempo (para coordenador, papel que ainda grava pelas regras do banco).
  const rounds = 40; let zero = 0; const seen: Record<string, number> = {};
  for (let i = 0; i < rounds; i++) {
    reset();
    const a1 = { board_id: BOARD_X, user_id: ACC.admin2A, role: "moderator" }, a2 = { board_id: BOARD_X, user_id: ACC.adminA, role: "moderator" };
    const [t1, t2] = await Promise.all([call(ACC.adminA, "update_board_member_role", a1), call(ACC.admin2A, "update_board_member_role", a2)]);
    const [r1, r2] = await Promise.all([
      call(ACC.adminA, "update_board_member_role", { ...a1, confirmation_token: tokenOf(t1) }), call(ACC.admin2A, "update_board_member_role", { ...a2, confirmation_token: tokenOf(t2) }),
    ]);
    if (admins() === 0) zero++;
    const key = [code(r1), code(r2)].sort().join("+"); seen[key] = (seen[key] ?? 0) + 1;
  }
  check(`${rounds} rodadas de rebaixamento cruzado simultâneo pelo MCP: o quadro nunca ficou sem administrador`, zero === 0, `sem administrador em ${zero} rodadas · respostas ${JSON.stringify(seen)}`);

  zero = 0; const seenRm: Record<string, number> = {};
  for (let i = 0; i < rounds; i++) {
    reset();
    const a1 = { board_id: BOARD_X, user_id: ACC.admin2A }, a2 = { board_id: BOARD_X, user_id: ACC.adminA };
    const [t1, t2] = await Promise.all([call(ACC.adminA, "remove_board_member", a1), call(ACC.admin2A, "remove_board_member", a2)]);
    const [r1, r2] = await Promise.all([
      call(ACC.adminA, "remove_board_member", { ...a1, confirmation_token: tokenOf(t1) }), call(ACC.admin2A, "remove_board_member", { ...a2, confirmation_token: tokenOf(t2) }),
    ]);
    if (admins() === 0) zero++;
    const key = [code(r1), code(r2)].sort().join("+"); seenRm[key] = (seenRm[key] ?? 0) + 1;
  }
  check(`${rounds} rodadas de retirada cruzada simultânea pelo MCP: o quadro nunca ficou sem administrador`, zero === 0, `sem administrador em ${zero} rodadas · respostas ${JSON.stringify(seenRm)}`);

  // A função sozinha, sem as leituras do MCP no caminho: as duas chamadas chegam juntas ao banco.
  zero = 0; let both = 0;
  for (let i = 0; i < rounds; i++) {
    reset();
    const [f1, f2] = await Promise.all([
      direct(ACC.adminA).rpc("mcp_change_board_member", { p_board_id: BOARD_X, p_user_id: ACC.admin2A, p_expected_role: "admin", p_new_role: "moderator" }),
      direct(ACC.admin2A).rpc("mcp_change_board_member", { p_board_id: BOARD_X, p_user_id: ACC.adminA, p_expected_role: "admin", p_new_role: "moderator" }),
    ]);
    if (admins() === 0) zero++;
    if ((f1.data as any)?.applied === true && (f2.data as any)?.applied === true) both++;
  }
  check(`${rounds} rodadas direto na função, as duas chamadas juntas: nunca as duas aplicam, sempre sobra um administrador`, zero === 0 && both === 0, `sem administrador ${zero} · as duas aplicadas ${both}`);

  // Como era (e como a tela grava hoje): duas alterações diretas pela API de dados.
  zero = 0;
  for (let i = 0; i < rounds; i++) {
    reset();
    await Promise.all([
      direct(ACC.adminA).from("board_members").update({ role: "moderator" }).eq("board_id", BOARD_X).eq("user_id", ACC.admin2A),
      direct(ACC.admin2A).from("board_members").update({ role: "moderator" }).eq("board_id", BOARD_X).eq("user_id", ACC.adminA),
    ]);
    if (admins() === 0) zero++;
  }
  note(`comparação — a mesma disputa por gravação direta na API de dados (o caminho antigo do MCP e o da tela): o quadro ficou sem administrador em ${zero} de ${rounds} rodadas.`);
  reset();
}

// ───────────────────────────────────────────────────────────────── 5. sem a função instalada
section("5. Sem a função instalada (como o banco do SoMA+ está hoje)");
{
  sql("drop function public.mcp_change_board_member(uuid, uuid, public.team_role, public.team_role); notify pgrst, 'reload schema';");
  for (let i = 0; i < 50; i++) {
    const probe = await direct(ACC.adminA).rpc("mcp_change_board_member", { p_board_id: MISSING, p_user_id: MISSING, p_expected_role: "admin" });
    if (probe.error?.code === "PGRST202") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const before = links();
  const demote = await confirmed(ACC.adminA, "update_board_member_role", { board_id: BOARD_X, user_id: ACC.admin2A, role: "executor" });
  const remove = await confirmed(ACC.adminA, "remove_board_member", { board_id: BOARD_X, user_id: ACC.admin2A });
  check("rebaixar ou retirar um administrador responde UNSUPPORTED e nada é gravado", code(demote) === "UNSUPPORTED" && code(remove) === "UNSUPPORTED" && diff(before, links()) === "sem diferença");
  const add = await confirmed(ACC.adminA, "add_board_member", { board_id: BOARD_X, user_id: ACC.novaA, role: "executor" });
  const promote = await confirmed(ACC.adminA, "update_board_member_role", { board_id: BOARD_X, user_id: ACC.novaA, role: "moderator" });
  const rm = await confirmed(ACC.adminA, "remove_board_member", { board_id: BOARD_X, user_id: ACC.novaA });
  check("incluir, trocar papel e retirar quem não é administrador seguem funcionando", code(add) === "OK" && code(promote) === "OK" && code(rm) === "OK" && diff(before, links()) === "sem diferença");
}

out.unshift(`MCP-23 — integrantes de quadro no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
process.stdout.write(report);
process.exit(failed ? 1 : 0);
