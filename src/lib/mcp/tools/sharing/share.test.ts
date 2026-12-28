import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemandShareTokenTool, listDemandShareTokensTool } from "./index";
import { sb } from "../../_shared/supabase";
import { RESTRICTED_TOOLS } from "../../_shared/restrictions";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-12 — criação e exposição de links públicos de demanda.
 *
 * Banco em memória com as regras do produto: a coluna `token` é obrigatória e o banco não a
 * gera; só quem participa do quadro grava um link; a pessoa só enxerga as demandas dos seus
 * quadros. O segredo do link só pode aparecer na resposta de criação.
 */

const USER = "10000000-0000-4000-8000-000000000121";
const BOARD = "b0000012-0000-4000-8000-000000000001";
const TEAM = "70000012-0000-4000-8000-000000000001";
const VISIBLE = "d0000012-0000-4000-8000-000000000001";
const OTHER = "d0000012-0000-4000-8000-000000000002";
const INVISIBLE = "d0000012-0000-4000-8000-000000000003";
const MISSING = "d0000012-0000-4000-8000-000000000404";
const NOW = "2026-12-28T15:00:00.000Z";
const OLD_SECRET = "SEGREDO-ANTIGO-SINTETICO-0123456789abcdef";

const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;
const run = (tool: any, input: any) => tool.handler(input, ctx);
const create = (extra: any = {}) => run(createDemandShareTokenTool, { demand_id: VISIBLE, confirm_public_access: true, expires_in: "7d", ...extra });

type Link = { id: string; demand_id: string; token: string; created_by: string; created_at: string; expires_at: string | null; is_active: boolean; auto_join_board: boolean };
type Opts = { boardRole?: string | null; teamRole?: string | null; insertError?: (row: any) => { code?: string; message: string; details?: string }; insertReturnsNothing?: boolean; failList?: boolean };

function mockDb(links: Link[] = [], opts: Opts = {}) {
  const demands = [
    { id: VISIBLE, title: "Demanda fictícia A", board_id: BOARD, team_id: TEAM, visible: true },
    { id: OTHER, title: "Demanda fictícia B", board_id: BOARD, team_id: TEAM, visible: true },
    { id: INVISIBLE, title: "Demanda de outra equipe", board_id: "b0000012-0000-4000-8000-000000000009", team_id: TEAM, visible: false },
  ];
  const tables: Record<string, any[]> = {
    demands, demand_share_tokens: links,
    board_members: opts.boardRole === null ? [] : [{ board_id: BOARD, user_id: USER, role: opts.boardRole ?? "executor" }],
    team_members: opts.teamRole ? [{ team_id: TEAM, user_id: USER, role: opts.teamRole }] : [],
  };
  const calls: Array<{ target: string; steps: any[][] }> = [];
  const inserted: Link[] = [];
  let seq = 0;

  const resolve = (call: (typeof calls)[number]) => {
    const rows = tables[call.target];
    if (!rows) throw new Error(`Tabela não prevista: ${call.target}`);
    const op = call.steps.find(([k]) => ["update", "delete", "insert", "upsert"].includes(k))?.[0] ?? "select";
    const selectArg = call.steps.find(([k]) => k === "select")?.[1] as string | undefined;
    const single = call.steps.some(([k]) => k === "maybeSingle");
    const project = (r: any) => {
      const { visible: _v, ...rest } = r;
      if (!selectArg || selectArg === "*") return { ...rest };
      return Object.fromEntries(selectArg.split(",").map((c) => c.trim()).map((c) => [c, rest[c]]));
    };
    if (op === "insert") {
      if (call.target !== "demand_share_tokens") throw new Error(`Gravação não prevista em ${call.target}`);
      const row = call.steps.find(([k]) => k === "insert")![1];
      if (row.token == null) return { data: null, error: { code: "23502", message: 'null value in column "token" of relation "demand_share_tokens" violates not-null constraint' } };
      if (opts.insertError) return { data: null, error: opts.insertError(row) };
      if (opts.insertReturnsNothing) return { data: single ? null : [], error: null };
      const link: Link = { id: `e0000012-0000-4000-8000-${String(++seq).padStart(12, "0")}`, created_at: NOW, is_active: true, expires_at: null, auto_join_board: false, ...row };
      links.push(link); inserted.push(link);
      return { data: single ? project(link) : [project(link)], error: null };
    }
    if (op !== "select") throw new Error(`Gravação não prevista: ${op}`);
    if (opts.failList && call.target === "demand_share_tokens") return { data: null, error: { code: "XX000", message: "falha simulada" } };
    let match = rows.filter((r: any) => r.visible !== false);
    for (const [k, col, val] of call.steps) if (k === "eq") match = match.filter((r: any) => r[col] === val);
    const out = match.map(project);
    return { data: single ? out[0] ?? null : out, error: null };
  };

  const from = (target: string) => {
    const call = { target, steps: [] as any[][] };
    calls.push(call);
    const chain: any = new Proxy({}, {
      get(_t, key) {
        if (key === "then") return (res: any, rej: any) => Promise.resolve().then(() => resolve(call)).then(res, rej);
        return (...a: any[]) => { call.steps.push([key, ...a]); return chain; };
      },
    });
    return chain;
  };
  vi.mocked(sb).mockReturnValue({ from, rpc: (n: string) => { throw new Error(`Função não prevista: ${n}`); } } as any);
  return { links, inserted, calls };
}

const link = (over: Partial<Link>): Link => ({
  id: "e0000012-0000-4000-8000-0000000000a1", demand_id: VISIBLE, token: OLD_SECRET, created_by: USER,
  created_at: "2026-12-01T12:00:00.000Z", expires_at: null, is_active: true, auto_join_board: false, ...over,
});
const strip = (r: any) => {
  const { generated_at: _g, ...rest } = r.structuredContent ?? {};
  return { isError: r.isError === true, text: r.content?.[0]?.text, ...rest };
};
const count = (text: string, part: string) => text.split(part).length - 1;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe("MCP-12 — create_demand_share_token", () => {
  it("a rota saiu da trava P0 nesta issue", () => {
    expect(Object.keys(RESTRICTED_TOOLS)).not.toContain("create_demand_share_token");
  });

  it("sem a confirmação do alcance público nada é consultado nem criado", async () => {
    const db = mockDb();
    const r = await run(createDemandShareTokenTool, { demand_id: VISIBLE, expires_in: "7d" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/confirm_public_access/);
    expect(db.calls).toEqual([]);
  });

  it("a validade precisa ser informada, uma só e no futuro", async () => {
    const db = mockDb();
    const none = await run(createDemandShareTokenTool, { demand_id: VISIBLE, confirm_public_access: true });
    const both = await create({ expires_at: "2027-01-10T12:00:00Z" });
    const past = await create({ expires_in: undefined, expires_at: "2026-12-01T12:00:00Z" });
    for (const r of [none, both, past]) expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.calls).toEqual([]);
  });

  it("gera o segredo no servidor, aplica a validade pedida e revela o link só nesta resposta", async () => {
    const db = mockDb();
    const r = await create();
    expect(r.isError).not.toBe(true);
    const row = db.inserted[0];
    expect(row.token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(row).toMatchObject({ demand_id: VISIBLE, created_by: USER, expires_at: "2027-01-04T15:00:00.000Z", auto_join_board: false });
    expect(r.structuredContent).toMatchObject({ success: true, effect: "confirmed" });
    expect(r.structuredContent.share_url.endsWith(`/shared/${row.token}`)).toBe(true);
    expect(r.structuredContent.token).toEqual({
      id: row.id, demand_id: VISIBLE, created_by: USER, created_at: NOW, expires_at: "2027-01-04T15:00:00.000Z",
      is_active: true, auto_join_board: false, state: "active",
    });
    // O segredo aparece uma única vez na resposta estruturada: dentro do link.
    expect(count(JSON.stringify(r.structuredContent), row.token)).toBe(1);
    expect(r.structuredContent.warnings.join(" ")).toMatch(/sem login/i);
  });

  it("cada validade do produto vira a data certa; 'never' só quando pedido de forma explícita", async () => {
    const expected: Record<string, string | null> = {
      "1h": "2026-12-28T16:00:00.000Z", "24h": "2026-12-29T15:00:00.000Z", "7d": "2027-01-04T15:00:00.000Z", "30d": "2027-01-27T15:00:00.000Z", never: null,
    };
    for (const [option, date] of Object.entries(expected)) {
      const db = mockDb();
      const r = await create({ expires_in: option });
      expect(db.inserted[0].expires_at).toBe(date);
      expect(r.structuredContent.token.expires_at).toBe(date);
    }
    const db = mockDb();
    await create({ expires_in: undefined, expires_at: "2027-03-01T12:00:00-03:00" });
    expect(db.inserted[0].expires_at).toBe("2027-03-01T15:00:00.000Z");
  });

  it("segredos são diferentes a cada emissão", async () => {
    const a = mockDb(); await create();
    const b = mockDb(); await create();
    expect(a.inserted[0].token).not.toBe(b.inserted[0].token);
  });

  it("com um link ativo a emissão é recusada, sem revelar o segredo existente", async () => {
    const db = mockDb([link({})]);
    const r = await create();
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/revoke_demand_share_token/);
    expect(JSON.stringify(r)).not.toContain(OLD_SECRET);
    expect(db.inserted).toEqual([]);
  });

  it("link expirado ou revogado não impede uma nova emissão", async () => {
    const db = mockDb([link({ expires_at: "2026-12-10T12:00:00.000Z" }), link({ id: "e0000012-0000-4000-8000-0000000000a2", is_active: false })]);
    const r = await create();
    expect(r.structuredContent).toMatchObject({ success: true, effect: "confirmed" });
    expect(db.inserted).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain(OLD_SECRET);
  });

  it("o ingresso automático vem desligado e só liga com confirmação específica", async () => {
    const off = mockDb([], { boardRole: "moderator" });
    await create();
    expect(off.inserted[0].auto_join_board).toBe(false);

    const noConfirm = mockDb([], { boardRole: "moderator" });
    const r = await create({ auto_join_board: true });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/confirm_auto_join/);
    expect(noConfirm.inserted).toEqual([]);

    const onlyConfirm = mockDb([], { boardRole: "moderator" });
    await create({ confirm_auto_join: true });
    expect(onlyConfirm.inserted[0].auto_join_board).toBe(false);

    const on = mockDb([], { boardRole: "moderator" });
    const ok = await create({ auto_join_board: true, confirm_auto_join: true });
    expect(on.inserted[0].auto_join_board).toBe(true);
    expect(ok.structuredContent.token.auto_join_board).toBe(true);
    expect(ok.structuredContent.warnings.join(" ")).toMatch(/quadro/i);
  });

  it("papel sem permissão não liga o ingresso automático e nada é emitido", async () => {
    for (const role of ["executor", "requester"]) {
      const db = mockDb([], { boardRole: role });
      const r = await create({ auto_join_board: true, confirm_auto_join: true });
      expect(r.structuredContent).toMatchObject({ success: false, error_code: "PERMISSION_DENIED" });
      expect(db.inserted).toEqual([]);
    }
    const teamAdmin = mockDb([], { boardRole: "executor", teamRole: "admin" });
    await create({ auto_join_board: true, confirm_auto_join: true });
    expect(teamAdmin.inserted[0].auto_join_board).toBe(true);
  });

  it("demanda invisível e inexistente recebem a mesma resposta e nenhum link é emitido", async () => {
    const db = mockDb();
    const hidden = await create({ demand_id: INVISIBLE });
    const absent = await create({ demand_id: MISSING });
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(db.inserted).toEqual([]);
    expect(db.calls.some((c) => c.steps.some(([k]) => k === "insert"))).toBe(false);
  });

  it("papel sem permissão de gravação não emite link e a resposta não traz o segredo", async () => {
    let secret = "";
    const db = mockDb([], { insertError: (row) => { secret = row.token; return { code: "42501", message: 'new row violates row-level security policy for table "demand_share_tokens"' }; } });
    const r = await create();
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "PERMISSION_DENIED" });
    expect(secret).not.toBe("");
    expect(JSON.stringify(r)).not.toContain(secret);
    expect(db.links).toEqual([]);
  });

  it("erro do banco que cita o segredo sai com o valor ocultado", async () => {
    let secret = "";
    mockDb([], { insertError: (row) => { secret = row.token; return { code: "23505", message: `duplicate key value: Key (token)=(${row.token}) already exists`, details: `Key (token)=(${row.token})` }; } });
    const r = await create();
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).not.toContain(secret);
  });

  it("gravação sem linha de volta não anuncia link criado", async () => {
    mockDb([], { insertReturnsNothing: true });
    const r = await create();
    expect(r.isError).toBe(true);
    expect(r.structuredContent.success).toBe(false);
    expect(r.structuredContent.share_url).toBeUndefined();
  });
});

describe("MCP-12 — list_demand_share_tokens", () => {
  const seedLinks = () => [
    link({}),
    link({ id: "e0000012-0000-4000-8000-0000000000a2", token: `${OLD_SECRET}-2`, expires_at: "2026-12-10T12:00:00.000Z" }),
    link({ id: "e0000012-0000-4000-8000-0000000000a3", token: `${OLD_SECRET}-3`, is_active: false, auto_join_board: true }),
    link({ id: "e0000012-0000-4000-8000-0000000000a4", token: `${OLD_SECRET}-4`, demand_id: OTHER }),
  ];

  it("mostra só metadados: ID, datas e estado; o segredo nunca é pedido ao banco", async () => {
    const db = mockDb(seedLinks());
    const r = await run(listDemandShareTokensTool, { demand_id: VISIBLE });
    expect(r.isError).not.toBe(true);
    expect(r.structuredContent.tokens).toHaveLength(3);
    for (const t of r.structuredContent.tokens) {
      expect(Object.keys(t).sort()).toEqual(["auto_join_board", "created_at", "created_by", "demand_id", "expires_at", "id", "is_active", "state"]);
    }
    expect(r.structuredContent.tokens.map((t: any) => t.state)).toEqual(["active", "expired", "revoked"]);
    expect(JSON.stringify(r)).not.toContain(OLD_SECRET);
    const selects = db.calls.filter((c) => c.target === "demand_share_tokens").map((c) => c.steps.find(([k]) => k === "select")![1] as string);
    for (const s of selects) { expect(s).not.toBe("*"); expect(s.split(",").map((c) => c.trim())).not.toContain("token"); }
  });

  it("demanda invisível e inexistente recebem a mesma resposta, sem ler os links", async () => {
    const db = mockDb(seedLinks());
    const hidden = await run(listDemandShareTokensTool, { demand_id: INVISIBLE });
    const absent = await run(listDemandShareTokensTool, { demand_id: MISSING });
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(db.calls.some((c) => c.target === "demand_share_tokens")).toBe(false);
  });

  it("falha na leitura não vira lista vazia", async () => {
    mockDb(seedLinks(), { failList: true });
    const r = await run(listDemandShareTokensTool, { demand_id: VISIBLE });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.tokens).toBeUndefined();
  });
});
