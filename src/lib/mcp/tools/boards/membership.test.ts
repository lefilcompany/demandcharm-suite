import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mcp from "../../index";
import { sb } from "../../_shared/supabase";
import { callConfirmed } from "../../test-support/fake-backend";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-23 — incluir, trocar papel e retirar integrantes de quadro. Banco fictício em memória, que obedece aos
 * filtros e ao vínculo único por quadro e pessoa; nenhum banco real. As ferramentas rodam como no servidor
 * (permissão, confirmação e contrato).
 */
const uid = (n: number) => `a0c00023-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = uid(1), ANA = uid(2), BRUNO = uid(3), CARLA = uid(4), FORA = uid(5), EXTERNO = uid(6);
const TEAM = uid(10), BOARD = uid(20), OTHER_BOARD = uid(21);
const tools = new Map(((mcp as any).tools as any[]).map((t) => [t.name, t]));
const ctx = { isAuthenticated: () => true, getUserId: () => ME, getToken: () => "sessao-sintetica", getClientId: () => "cliente-de-teste", getClaims: () => ({ role: "authenticated", sub: ME }) } as any;
const sc = (r: any) => r?.structuredContent ?? {};
type Member = { id: string; board_id: string; user_id: string; role: string; added_by: string | null; joined_at: string };
type Opts = { guard?: "installed" | "missing"; teamManager?: boolean; beforeWrite?: (db: World["db"]) => void };
type World = ReturnType<typeof world>;

function world(members: Array<[string, string, string]>, opts: Opts = {}) {
  let seq = 100;
  const row = (board_id: string, user_id: string, role: string): Member => ({ id: uid(seq++), board_id, user_id, role, added_by: null, joined_at: "2026-12-29T10:00:00Z" });
  const db = {
    boards: [{ id: BOARD, name: "Quadro fictício", team_id: TEAM }, { id: OTHER_BOARD, name: "Outro quadro", team_id: TEAM }],
    board_members: members.map(([b, u, r]) => row(b, u, r)),
    profiles: [ME, ANA, BRUNO, CARLA, FORA, EXTERNO].map((id, i) => ({ id, full_name: `Pessoa ${i + 1}` })),
    team_members: [ME, ANA, BRUNO, CARLA, EXTERNO].map((user_id) => ({ team_id: TEAM, user_id, role: "executor", member_kind: user_id === EXTERNO ? "client_external" : "internal" })),
  } as Record<string, any[]>;
  const writes: string[] = [];
  const hook = () => { const h = opts.beforeWrite; opts.beforeWrite = undefined; h?.(db as any); };
  const external = (user: string) => db.team_members.some((t) => t.user_id === user && t.member_kind === "client_external");
  const make = (table: string) => {
    const steps: Array<[string, ...any[]]> = [];
    const run = () => {
      const single = steps.some(([k]) => k === "maybeSingle");
      const match = (r: any) => steps.filter(([k]) => k === "eq").every(([, col, val]) => r[col] === val);
      const out = (rows: any[]) => ({ data: single ? rows[0] ?? null : rows, error: null });
      const op = steps.find(([k]) => ["insert", "update", "delete", "upsert"].includes(k));
      if (!op) return out(db[table].filter(match));
      writes.push(`${table}.${op[0]}`); hook();
      if (op[0] === "insert") {
        const v = op[1];
        if (db[table].some((r) => r.board_id === v.board_id && r.user_id === v.user_id)) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        const created = { ...row(v.board_id, v.user_id, external(v.user_id) ? "requester" : v.role), added_by: v.added_by ?? null };
        db[table].push(created); return out([created]);
      }
      const hit = db[table].filter(match);
      if (op[0] === "update") hit.forEach((r) => Object.assign(r, op[1]));
      if (op[0] === "delete") db[table] = db[table].filter((r) => !hit.includes(r));
      return out(hit);
    };
    const builder: any = new Proxy({}, { get: (_t, name: string) => name === "then" ? (res: (v: unknown) => void) => res(run()) : (...a: any[]) => { steps.push([name, ...a]); return builder; } });
    return builder;
  };
  const rpc = (fn: string, args: any) => {
    const answer = () => {
      if (fn === "is_team_admin_or_moderator") return { data: opts.teamManager === true, error: null };
      writes.push(`rpc:${fn}`); rpcArgs.push(args);
      if (opts.guard === "missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
      hook();
      const before = db.board_members.map((r) => ({ ...r }));
      const hit = db.board_members.find((r) => r.board_id === args.p_board_id && r.user_id === args.p_user_id && r.role === args.p_expected_role);
      if (!hit) return { data: { applied: false }, error: null };
      if (args.p_new_role) hit.role = args.p_new_role; else db.board_members = db.board_members.filter((r) => r !== hit);
      const admins = db.board_members.filter((r) => r.board_id === args.p_board_id && r.role === "admin").length;
      if (admins === 0) { db.board_members = before; return { data: null, error: { code: "P0001", message: "LAST_BOARD_ADMIN" } }; }
      return { data: { applied: true, member: hit, admins_left: admins }, error: null };
    };
    return { then: (res: (v: unknown) => void) => res(answer()) };
  };
  const rpcArgs: any[] = [];
  vi.mocked(sb).mockReturnValue({ from: make, rpc } as any);
  const links = () => db.board_members.map((r: Member) => `${r.board_id === BOARD ? "X" : "Y"}:${r.user_id.slice(-1)}:${r.role}`).sort();
  return { db, writes, rpcArgs, links };
}
const call = (name: string, args: Record<string, unknown>) => callConfirmed(tools.get(name), args, ctx);
const first = (name: string, args: Record<string, unknown>) => tools.get(name).handler(args, ctx);
const BASE: Array<[string, string, string]> = [[BOARD, ME, "admin"], [BOARD, ANA, "admin"], [BOARD, BRUNO, "executor"], [OTHER_BOARD, BRUNO, "moderator"], [OTHER_BOARD, ANA, "admin"]];

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres"; });
afterEach(() => { vi.restoreAllMocks(); delete process.env.SOMA_MCP_CONFIRMATION_SECRET; });

describe("MCP-23 — add_board_member só inclui", () => {
  it("nenhum handler de participação usa upsert", () => {
    const index = readFileSync("src/lib/mcp/tools/boards/index.ts", "utf8");
    const src = index.slice(index.indexOf("export const addBoardMemberTool"), index.indexOf("// board_statuses guarda")) + readFileSync("src/lib/mcp/tools/boards/membership.ts", "utf8");
    expect(src).toContain("removeBoardMemberTool");
    expect(src).not.toMatch(/\.upsert\(/);
  });

  it("inclui quem ainda não participa, registra quem incluiu e nomeia o quadro e a pessoa", async () => {
    const w = world(BASE);
    const r = await call("add_board_member", { board_id: BOARD, user_id: CARLA, role: "executor" });
    expect(sc(r)).toMatchObject({ success: true, operation: "create", effect: "confirmed", already_member: false, board: { id: BOARD, name: "Quadro fictício" }, person: { user_id: CARLA } });
    expect(sc(r).member).toMatchObject({ board_id: BOARD, user_id: CARLA, role: "executor", added_by: ME });
    expect(w.writes).toEqual(["board_members.insert"]);
  });

  it("quem já participa com o mesmo papel: estado já aplicado, sem confirmação e sem gravação", async () => {
    const w = world(BASE); const before = w.links();
    const r = await first("add_board_member", { board_id: BOARD, user_id: BRUNO, role: "executor" });
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", already_member: true, member: { role: "executor" } });
    expect(w.writes).toEqual([]); expect(w.links()).toEqual(before);
  });

  it.each(["admin", "moderator", "requester"])("quem já participa como agente não vira %s: recusa, papel preservado", async (role) => {
    const w = world(BASE); const before = w.links();
    const r = await first("add_board_member", { board_id: BOARD, user_id: BRUNO, role });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "CONFLICT", effect: "none" });
    expect(sc(r).detail).toMatch(/como agente/);
    expect(sc(r).confirmation).toBeUndefined();
    expect(w.writes).toEqual([]); expect(w.links()).toEqual(before);
  });

  it("inclusão simultânea: se outra chamada incluiu antes, o vínculo único recusa e o papel dela fica", async () => {
    const w = world(BASE, { beforeWrite: (db) => db.board_members.push({ id: uid(900), board_id: BOARD, user_id: CARLA, role: "requester", added_by: ANA, joined_at: "2026-12-29T10:00:01Z" }) });
    const r = await call("add_board_member", { board_id: BOARD, user_id: CARLA, role: "admin" });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "CONFLICT", effect: "none" });
    expect(w.writes).toEqual(["board_members.insert"]); // a inserção recusada; nenhuma alteração depois
    expect(w.links()).toContain("X:4:requester");
  });

  it("pessoa de fora da equipe do quadro recebe a recusa de pessoa inexistente", async () => {
    const w = world(BASE);
    const outside = await first("add_board_member", { board_id: BOARD, user_id: FORA, role: "executor" });
    const missing = await first("add_board_member", { board_id: BOARD, user_id: uid(999), role: "executor" });
    for (const r of [outside, missing]) expect(sc(r)).toMatchObject({ success: false, domain_code: "NOT_FOUND", effect: "none" });
    expect(sc(outside).detail).toBe(sc(missing).detail);
    expect(w.writes).toEqual([]);
  });

  it("integrante externo entra como solicitante e a resposta avisa o papel efetivo", async () => {
    world(BASE);
    const r = await call("add_board_member", { board_id: BOARD, user_id: EXTERNO, role: "executor" });
    expect(sc(r)).toMatchObject({ success: true, member: { role: "requester" } });
    expect(sc(r).warnings.join(" ")).toMatch(/solicitante/);
  });
});

describe("MCP-23 — update_board_member_role só troca papel de quem participa", () => {
  it("não inclui ninguém: pessoa sem vínculo é recusada sem gravação", async () => {
    const w = world(BASE);
    const r = await first("update_board_member_role", { board_id: BOARD, user_id: CARLA, role: "executor" });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "NOT_FOUND", effect: "none" });
    expect(w.writes).toEqual([]);
  });

  it("troca com a condição do papel lido e devolve o papel anterior", async () => {
    const w = world(BASE);
    const r = await call("update_board_member_role", { board_id: BOARD, user_id: BRUNO, role: "moderator" });
    expect(sc(r)).toMatchObject({ success: true, effect: "confirmed", previous_role: "executor", member: { role: "moderator" }, board: { id: BOARD }, person: { user_id: BRUNO } });
    expect(w.writes).toEqual(["board_members.update"]);
    expect(w.links()).toContain("Y:3:moderator"); // o vínculo da pessoa em outro quadro não muda
  });

  it("mesmo papel: estado já aplicado, sem confirmação", async () => {
    const w = world(BASE);
    expect(sc(await first("update_board_member_role", { board_id: BOARD, user_id: BRUNO, role: "executor" }))).toMatchObject({ success: true, effect: "already_applied" });
    expect(w.writes).toEqual([]);
  });

  it("alteração concorrente que chegou antes: conflito, e a versão mais recente fica", async () => {
    const w = world(BASE, { beforeWrite: (db) => { db.board_members.find((r: Member) => r.board_id === BOARD && r.user_id === BRUNO)!.role = "requester"; } });
    const r = await call("update_board_member_role", { board_id: BOARD, user_id: BRUNO, role: "moderator" });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "CONFLICT", effect: "none" });
    expect(w.links()).toContain("X:3:requester");
  });

  it("só quem pode muda papel: coordenador, agente e solicitante são recusados antes de qualquer gravação", async () => {
    for (const role of ["moderator", "executor", "requester"]) {
      const w = world([[BOARD, ME, role], [BOARD, ANA, "admin"], [BOARD, BRUNO, "executor"]]);
      const r = await first("update_board_member_role", { board_id: BOARD, user_id: BRUNO, role: "admin" });
      expect(sc(r).domain_code, role).toBe("PERMISSION_DENIED");
      expect(w.writes, role).toEqual([]);
    }
    const w = world(BASE);
    expect(sc(await first("update_board_member_role", { board_id: BOARD, user_id: ME, role: "executor" })).domain_code).toBe("PERMISSION_DENIED"); // nem o próprio papel
    expect(w.writes).toEqual([]);
  });
});

describe("MCP-23 — último administrador", () => {
  it("rebaixar um administrador passa pela função do banco, com o papel esperado", async () => {
    const w = world(BASE);
    const r = await call("update_board_member_role", { board_id: BOARD, user_id: ANA, role: "executor" });
    expect(sc(r)).toMatchObject({ success: true, previous_role: "admin", member: { role: "executor" } });
    expect(w.writes).toEqual(["rpc:mcp_change_board_member"]);
    expect(w.rpcArgs[0]).toEqual({ p_board_id: BOARD, p_user_id: ANA, p_expected_role: "admin", p_new_role: "executor" });
  });

  it.each([["update_board_member_role", { role: "executor" }], ["remove_board_member", {}]])("%s do único administrador: recusa antes de pedir confirmação", async (name, extra) => {
    const w = world([[BOARD, ANA, "admin"], [BOARD, BRUNO, "executor"]], { teamManager: true }); // quem pede é gestão da equipe, fora do quadro
    const before = w.links();
    const r = await first(name, { board_id: BOARD, user_id: ANA, ...extra });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "PERMISSION_DENIED", effect: "none" });
    expect(sc(r).detail).toMatch(/sem administrador/);
    expect(sc(r).confirmation).toBeUndefined();
    expect(w.writes).toEqual([]); expect(w.links()).toEqual(before);
  });

  it("duas alterações concorrentes: a que chega depois é desfeita pelo banco e o quadro mantém um administrador", async () => {
    // Enquanto esta chamada rebaixa Ana, outra já rebaixou a conta que pede: sobraria zero administrador.
    const w = world(BASE, { teamManager: true, beforeWrite: (db) => { db.board_members.find((r: Member) => r.board_id === BOARD && r.user_id === ME)!.role = "executor"; } });
    const r = await call("update_board_member_role", { board_id: BOARD, user_id: ANA, role: "executor" });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "PERMISSION_DENIED", effect: "none" });
    expect(w.links().filter((l) => /^X:.:admin$/.test(l))).toEqual(["X:2:admin"]);
  });

  it("sem a função instalada, rebaixar ou retirar administrador responde UNSUPPORTED e nada muda", async () => {
    for (const [name, extra] of [["update_board_member_role", { role: "executor" }], ["remove_board_member", {}]] as const) {
      const w = world(BASE, { guard: "missing" }); const before = w.links();
      const r = await call(name, { board_id: BOARD, user_id: ANA, ...extra });
      expect(sc(r), name).toMatchObject({ success: false, domain_code: "UNSUPPORTED", effect: "none" });
      expect(w.links()).toEqual(before);
    }
  });

  it("quem não é administrador segue sem a função: troca e retirada diretas, com a condição do papel", async () => {
    const w = world(BASE, { guard: "missing" });
    expect(sc(await call("update_board_member_role", { board_id: BOARD, user_id: BRUNO, role: "requester" })).success).toBe(true);
    expect(sc(await call("remove_board_member", { board_id: BOARD, user_id: BRUNO })).success).toBe(true);
    expect(w.writes).toEqual(["board_members.update", "board_members.delete"]);
  });
});

describe("MCP-23 — remove_board_member retira só o vínculo", () => {
  it("a confirmação nomeia o quadro e a pessoa; a retirada preserva a conta, a equipe e os outros quadros", async () => {
    const w = world(BASE);
    const profiles = JSON.stringify(w.db.profiles), team = JSON.stringify(w.db.team_members);
    const ask = await first("remove_board_member", { board_id: BOARD, user_id: BRUNO });
    expect(sc(ask)).toMatchObject({ domain_code: "CONFIRMATION_REQUIRED", confirmation: { target: { id: BOARD, label: "Quadro fictício", member_user_id: BRUNO, member_name: "Pessoa 3" } } });
    expect(sc(ask).confirmation.reach).toMatch(/outros quadros dela não mudam/);
    expect(w.writes).toEqual([]);
    const r = await first("remove_board_member", { board_id: BOARD, user_id: BRUNO, confirmation_token: sc(ask).confirmation.token });
    expect(sc(r)).toMatchObject({ success: true, operation: "delete", deleted_id: BRUNO, effect: "confirmed", removed_role: "executor", scope: "board_membership", board: { id: BOARD, name: "Quadro fictício" }, person: { user_id: BRUNO, full_name: "Pessoa 3" } });
    expect(w.links()).toEqual(["X:1:admin", "X:2:admin", "Y:2:admin", "Y:3:moderator"]);
    expect(JSON.stringify(w.db.profiles)).toBe(profiles); expect(JSON.stringify(w.db.team_members)).toBe(team);
  });

  it("repetir não confirma uma nova remoção, nem com o código antigo", async () => {
    const w = world(BASE);
    const ask = await first("remove_board_member", { board_id: BOARD, user_id: BRUNO });
    const token = sc(ask).confirmation.token;
    expect(sc(await first("remove_board_member", { board_id: BOARD, user_id: BRUNO, confirmation_token: token })).success).toBe(true);
    for (const args of [{}, { confirmation_token: token }]) {
      const again = await first("remove_board_member", { board_id: BOARD, user_id: BRUNO, ...args });
      expect(sc(again)).toMatchObject({ success: false, domain_code: "NOT_FOUND", effect: "none" });
      expect(sc(again).deleted_id).toBeUndefined(); expect(sc(again).confirmation).toBeUndefined();
    }
    expect(w.writes).toEqual(["board_members.delete"]);
  });

  it("a confirmação de uma pessoa ou de um quadro não serve para outro", async () => {
    const w = world([...BASE, [BOARD, CARLA, "executor"], [OTHER_BOARD, ME, "admin"]]);
    const token = sc(await first("remove_board_member", { board_id: BOARD, user_id: BRUNO })).confirmation.token;
    for (const args of [{ board_id: BOARD, user_id: CARLA }, { board_id: OTHER_BOARD, user_id: BRUNO }]) {
      expect(sc(await first("remove_board_member", { ...args, confirmation_token: token })).domain_code).toBe("CONFIRMATION_REQUIRED");
    }
    expect(w.writes).toEqual([]);
  });

  it("papel trocado entre a leitura e a retirada: conflito, o vínculo fica como a alteração mais recente deixou", async () => {
    const w = world(BASE, { beforeWrite: (db) => { db.board_members.find((r: Member) => r.board_id === BOARD && r.user_id === BRUNO)!.role = "moderator"; } });
    const r = await call("remove_board_member", { board_id: BOARD, user_id: BRUNO });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "CONFLICT", effect: "none" });
    expect(w.links()).toContain("X:3:moderator");
  });
});
