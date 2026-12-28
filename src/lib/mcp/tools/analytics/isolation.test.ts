import { afterEach, describe, expect, it, vi } from "vitest";
import { boardSummaryStatsTool, overdueDemandsTool, dueSoonDemandsTool, getOperationalSnapshotTool } from "./index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-14 — isolamento do resumo entre equipes.
 *
 * As funções de resumo do banco são SECURITY DEFINER. O MCP não pode depender só delas: o quadro
 * pedido pelo ID é lido antes com as políticas da conta, e um quadro invisível recebe a mesma
 * recusa de um inexistente, sem que nenhuma função de resumo seja chamada.
 */
const OWN = "b0000014-0000-4000-8000-000000000001";
const OTHER_TEAM = "b0000014-0000-4000-8000-000000000002";
const MISSING = "b0000014-0000-4000-8000-000000000404";
const ctx = { isAuthenticated: () => true, getUserId: () => "10000000-0000-4000-8000-000000000141", getToken: () => "token-sintetico" } as any;

function mockDb() {
  const calls: string[] = [];
  // A conta só enxerga OWN; OTHER_TEAM existe no banco, mas as políticas não o devolvem.
  const visible = [{ id: OWN, team_id: "70000014-0000-4000-8000-000000000001", created_at: "2026-01-01" }];
  const chainFor = (target: string, result: () => any) => {
    const steps: any[][] = [];
    const chain: any = new Proxy({}, {
      get(_t, key) {
        if (key === "then") return (res: any, rej: any) => Promise.resolve().then(() => result.call(null)).then(res, rej);
        return (...a: any[]) => { steps.push([key, ...a]); return chain; };
      },
    });
    (chain as any).__steps = steps;
    return { chain, steps };
  };
  const from = (table: string) => {
    calls.push(table);
    if (table !== "boards") throw new Error(`Leitura não prevista: ${table}`);
    const c = chainFor(table, () => {
      let rows = visible as any[];
      for (const [op, col, val] of c.steps) if (op === "eq") rows = rows.filter((r) => r[col] === val);
      return { data: rows.map((r) => ({ id: r.id })), error: null };
    });
    return c.chain;
  };
  const rpc = (name: string) => { calls.push(`rpc/${name}`); throw new Error(`Função de resumo chamada sem o quadro estar visível: ${name}`); };
  vi.mocked(sb).mockReturnValue({ from, rpc } as any);
  return { calls };
}
const strip = (r: any) => { const { generated_at: _g, ...rest } = r.structuredContent ?? {}; return { isError: r.isError === true, text: r.content?.[0]?.text, ...rest }; };

afterEach(() => vi.clearAllMocks());

describe("MCP-14 — resumo de quadro de outra equipe", () => {
  const cases: Array<[string, any]> = [
    ["board_summary_stats", boardSummaryStatsTool],
    ["overdue_demands", overdueDemandsTool],
    ["due_soon_demands", dueSoonDemandsTool],
    ["get_operational_snapshot", getOperationalSnapshotTool],
  ];
  for (const [name, tool] of cases) {
    it(`${name}: quadro invisível e quadro inexistente recebem a mesma recusa, sem chamar o resumo`, async () => {
      const db = mockDb();
      const hidden = await tool.handler({ board_id: OTHER_TEAM }, ctx);
      const absent = await tool.handler({ board_id: MISSING }, ctx);
      expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND" });
      expect(strip(hidden)).toEqual(strip(absent));
      expect(db.calls).toEqual(["boards", "boards"]);
      expect(JSON.stringify(hidden.structuredContent)).not.toContain(OTHER_TEAM);
    });
  }
});
