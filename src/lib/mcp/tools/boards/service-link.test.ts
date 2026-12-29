import { beforeEach, describe, expect, it, vi } from "vitest";
import mcp from "../../index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-24 — vínculo de serviço com quadro: omissão, alteração e remoção explícita do limite mensal.
 * Banco fictício em memória, com as regras da tabela real: limite obrigatório com padrão 0 (= sem limite)
 * e vínculo único por quadro e serviço. A ferramenta roda como no servidor (permissão e contrato).
 */
const uid = (n: number) => `a0c00024-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = uid(1), TEAM = uid(10), OTHER_TEAM = uid(11), BOARD = uid(20), SVC = uid(30), SVC2 = uid(31), FOREIGN = uid(32);
const tool = ((mcp as any).tools as any[]).find((t) => t.name === "attach_service_to_board");
const ctx = { isAuthenticated: () => true, getUserId: () => ME, getToken: () => "sessao-sintetica", getClientId: () => "cliente-de-teste", getClaims: () => ({ role: "authenticated", sub: ME }) } as any;
const sc = (r: any) => r?.structuredContent ?? {};
type Link = { id: string; board_id: string; service_id: string; monthly_limit: number; created_at: string };

function world(links: Array<[string, number]>, opts: { role?: string; beforeWrite?: (db: Record<string, any[]>) => void } = {}) {
  let seq = 500;
  const link = (service_id: string, monthly_limit: number): Link => ({ id: uid(seq++), board_id: BOARD, service_id, monthly_limit, created_at: "2026-12-29T10:00:00Z" });
  const db: Record<string, any[]> = {
    boards: [{ id: BOARD, name: "Quadro fictício", team_id: TEAM }],
    board_members: [{ board_id: BOARD, user_id: ME, role: opts.role ?? "admin" }],
    services: [{ id: SVC, name: "Serviço A", team_id: TEAM, is_folder: false, is_active: true }, { id: SVC2, name: "Serviço B", team_id: TEAM, is_folder: false, is_active: true },
      { id: FOREIGN, name: "Serviço de outra equipe", team_id: OTHER_TEAM, is_folder: false, is_active: true }],
    board_services: links.map(([s, l]) => link(s, l)),
  };
  const writes: Array<[string, unknown]> = [];
  const make = (table: string) => {
    const steps: Array<[string, ...any[]]> = [];
    const run = () => {
      const single = steps.some(([k]) => k === "maybeSingle");
      const match = (r: any) => steps.filter(([k]) => k === "eq").every(([, col, val]) => r[col] === val);
      const out = (rows: any[]) => ({ data: single ? rows[0] ?? null : rows, error: null });
      const op = steps.find(([k]) => ["insert", "update", "delete", "upsert"].includes(k));
      if (!op) return out(db[table].filter(match));
      writes.push([`${table}.${op[0]}`, op[1]]);
      const hook = opts.beforeWrite; opts.beforeWrite = undefined; hook?.(db);
      if (op[0] === "insert") {
        const v = op[1];
        if (v.monthly_limit === null) return { data: null, error: { code: "23502", message: "null value in column violates not-null constraint" } };
        if (db[table].some((r) => r.board_id === v.board_id && r.service_id === v.service_id)) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        const created = link(v.service_id, v.monthly_limit ?? 0); db[table].push(created); return out([created]);
      }
      const hit = db[table].filter(match);
      if (op[0] === "update") hit.forEach((r) => Object.assign(r, op[1]));
      return out(hit);
    };
    const builder: any = new Proxy({}, { get: (_t, name: string) => name === "then" ? (res: (v: unknown) => void) => res(run()) : (...a: any[]) => { steps.push([name, ...a]); return builder; } });
    return builder;
  };
  vi.mocked(sb).mockReturnValue({ from: make, rpc: () => ({ then: (res: (v: unknown) => void) => res({ data: false, error: null }) }) } as any);
  const limit = (service = SVC) => db.board_services.find((l: Link) => l.service_id === service)?.monthly_limit;
  return { db, writes, limit };
}
const call = (args: Record<string, unknown>) => tool.handler({ board_id: BOARD, service_id: SVC, ...args }, ctx);

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("MCP-24 — limite mensal no vínculo: omissão, alteração e remoção explícita", () => {
  it("1. reassociar SEM monthly_limit preserva o valor anterior e não grava", async () => {
    const w = world([[SVC, 12]]);
    const r = await call({});
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", already_attached: true, limit_change: "kept", previous_monthly_limit: 12, unlimited: false, attachment: { monthly_limit: 12 } });
    expect(w.writes).toEqual([]); expect(w.limit()).toBe(12);
  });

  it("2. um valor informado altera o limite, só a partir do valor lido", async () => {
    const w = world([[SVC, 12]]);
    const r = await call({ monthly_limit: 20 });
    expect(sc(r)).toMatchObject({ success: true, effect: "confirmed", limit_change: "changed", previous_monthly_limit: 12, attachment: { monthly_limit: 20 } });
    expect(w.writes).toEqual([["board_services.update", { monthly_limit: 20 }]]); expect(w.limit()).toBe(20);
  });

  it("3. só a remoção explícita (monthly_limit: null) limpa o limite", async () => {
    const w = world([[SVC, 12]]);
    const r = await call({ monthly_limit: null });
    expect(sc(r)).toMatchObject({ success: true, effect: "confirmed", limit_change: "removed", previous_monthly_limit: 12, unlimited: true, attachment: { monthly_limit: 0 } });
    expect(w.limit()).toBe(0);
  });

  it("0 não apaga um limite existente: recusa e orienta a remoção explícita", async () => {
    const w = world([[SVC, 12]]);
    const r = await call({ monthly_limit: 0 });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "VALIDATION", effect: "none" });
    expect(sc(r).guidance.join(" ")).toMatch(/monthly_limit: null/);
    expect(w.writes).toEqual([]); expect(w.limit()).toBe(12);
  });

  it("remoção permitida só a quem gerencia o quadro: agente e solicitante são recusados antes de gravar", async () => {
    for (const role of ["executor", "requester"]) {
      const w = world([[SVC, 12]], { role });
      expect(sc(await call({ monthly_limit: null })).domain_code, role).toBe("PERMISSION_DENIED");
      expect(w.writes).toEqual([]); expect(w.limit()).toBe(12);
    }
  });

  it("vínculo novo sem monthly_limit: a coluna nem é enviada (fica o padrão do banco, sem limite)", async () => {
    const w = world([[SVC2, 5]]);
    const r = await call({});
    expect(sc(r)).toMatchObject({ success: true, operation: "create", effect: "confirmed", already_attached: false, limit_change: "created", previous_monthly_limit: null, unlimited: true });
    expect(w.writes).toEqual([["board_services.insert", { board_id: BOARD, service_id: SVC }]]);
    expect(w.limit(SVC2)).toBe(5); // o outro vínculo do quadro não muda
    expect(sc(r).warnings).toEqual([]);
  });

  it("vínculo novo com valor grava o valor; o primeiro vínculo do quadro avisa a restrição que passa a valer", async () => {
    const w = world([]);
    const r = await call({ monthly_limit: 8 });
    expect(sc(r)).toMatchObject({ success: true, limit_change: "created", attachment: { monthly_limit: 8 }, board: { id: BOARD }, service: { id: SVC, name: "Serviço A" } });
    expect(sc(r).warnings.join(" ")).toMatch(/primeiro serviço vinculado/);
    expect(w.writes[0][0]).toBe("board_services.insert");
  });

  it("nunca usa upsert nem envia limite nulo ao banco", async () => {
    for (const args of [{}, { monthly_limit: null }, { monthly_limit: 3 }]) {
      for (const start of [[] as Array<[string, number]>, [[SVC, 12]] as Array<[string, number]>]) {
        const w = world(start); await call(args);
        expect(w.writes.some(([c]) => c.endsWith(".upsert"))).toBe(false);
        expect(w.writes.some(([, v]) => (v as any)?.monthly_limit === null)).toBe(false);
      }
    }
  });

  it("alteração concorrente que chegou antes: conflito, e o valor mais recente fica", async () => {
    const w = world([[SVC, 12]], { beforeWrite: (db) => { db.board_services[0].monthly_limit = 30; } });
    const r = await call({ monthly_limit: null });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "CONFLICT", effect: "none" });
    expect(w.limit()).toBe(30);
  });

  it("vínculo criado por outra chamada no meio: segue como existente e preserva o limite dela", async () => {
    const w = world([[SVC2, 0]], { beforeWrite: (db) => db.board_services.push({ id: uid(900), board_id: BOARD, service_id: SVC, monthly_limit: 7, created_at: "2026-12-29T10:00:01Z" }) });
    const r = await call({});
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", limit_change: "kept", previous_monthly_limit: 7 });
    expect(w.limit()).toBe(7);
  });

  it("serviço de outra equipe recebe a recusa de serviço inexistente, sem gravação", async () => {
    const w = world([]);
    const foreign = await call({ service_id: FOREIGN }); const missing = await call({ service_id: uid(999) });
    for (const r of [foreign, missing]) expect(sc(r)).toMatchObject({ success: false, domain_code: "NOT_FOUND", effect: "none" });
    expect(sc(foreign).detail).toBe(sc(missing).detail);
    expect(w.writes).toEqual([]);
  });
});
