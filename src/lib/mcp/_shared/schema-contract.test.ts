import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { definedOnly, PRIORITY_DB } from "./zod-common";
import { jsonObject } from "./json";
import { sb } from "./supabase";
import { listServicesTool } from "../tools/services";
import { getPlanLimitsTool } from "../tools/teams";
import { createRecurringDemandTool } from "../tools/recurring";
import { calculateNextRunDate } from "../../recurrence";

vi.mock("./supabase", () => ({ sb: vi.fn() }));

const ctx = { isAuthenticated: () => true, getUserId: () => "10000000-0000-4000-8000-000000000001", getToken: () => "token-sintetico" } as any;
const ID = "a0c00002-0000-4000-8000-0000000000a1";

/** Cliente falso que registra cada chamada da cadeia e resolve com `result`. */
function recorder(result: { data: unknown; error: unknown } = { data: [], error: null }) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: any = new Proxy({}, {
    get: (_t, name: string) => {
      if (name === "then") return (res: (v: unknown) => void) => res(result);
      return (...args: unknown[]) => { calls.push([name, ...args]); return builder; };
    },
  });
  vi.mocked(sb).mockReturnValue(builder);
  return calls;
}

describe("MCP-15 — consultas presas ao esquema", () => {
  it("inventário das consultas: nenhuma projeção recusada pelo esquema, dinâmica ou sem tipo", () => {
    // Lê as fontes com o compilador e os tipos gerados; sai com código 1 se houver divergência.
    const out = execFileSync("node", ["e2e/mcp/contrato-esquema.mjs"], { encoding: "utf8" });
    expect(out).toMatch(/projeções \d+ · gravações \d+ · funções \d+/);
  }, 120_000);

  it("list_services: ID de pasta usa igualdade; só nulo usa `is`", async () => {
    let calls = recorder();
    await listServicesTool.handler({ team_id: ID, parent_id: ID } as any, ctx);
    expect(calls).toContainEqual(["eq", "parent_id", ID]);
    expect(calls.some(([n]) => n === "is")).toBe(false);

    calls = recorder();
    await listServicesTool.handler({ team_id: ID, parent_id: null } as any, ctx);
    expect(calls).toContainEqual(["is", "parent_id", null]);

    calls = recorder();
    await listServicesTool.handler({ team_id: ID } as any, ctx);
    expect(calls.some(([n, col]) => col === "parent_id" && (n === "is" || n === "eq"))).toBe(false);
  });

  it("get_plan_limits: lê a coluna que existe (max_members) e mantém o nome do contrato", async () => {
    const calls = recorder({ data: { id: ID }, error: null });
    await getPlanLimitsTool.handler({ team_id: ID } as any, ctx);
    const projection = String(calls.find(([n, p]) => n === "select" && String(p).includes("plans("))?.[1]);
    expect(projection).toContain("max_team_members:max_members");
    expect(projection).not.toMatch(/[ (,]max_team_members[,)]/);
  });

  it("create_recurring_demand: grava próxima execução, prioridade do banco e autor", async () => {
    const calls = recorder({ data: { id: ID }, error: null });
    const res: any = await createRecurringDemandTool.handler({
      team_id: ID, board_id: ID, status_id: ID, title: "Relatório", frequency: "daily", start_date: "2099-03-02", priority: "high",
    } as any, ctx);
    const row = calls.find(([n]) => n === "insert")?.[1] as Record<string, unknown>;
    expect(row.next_run_date).toBe(calculateNextRunDate("daily", "2099-03-02"));
    expect(row.next_run_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(row.priority).toBe("alta");
    expect(row.created_by).toBe(ctx.getUserId());
    expect(row.is_active).toBe(true);
    expect(res.structuredContent.success).toBe(true);
  });

  it("definedOnly remove só o que não foi informado e preserva nulo", () => {
    expect(definedOnly({ a: 1, b: undefined, c: null, d: "" })).toEqual({ a: 1, c: null, d: "" });
  });

  it("jsonObject aceita só objeto", () => {
    expect(jsonObject({ a: 1 })).toEqual({ a: 1 });
    for (const v of [null, undefined, "x", 3, true, [1]]) expect(jsonObject(v as any)).toBeNull();
  });

  it("prioridade do contrato tem valor do banco para cada opção", () => {
    expect(PRIORITY_DB).toEqual({ low: "baixa", medium: "média", high: "alta", urgent: "urgente" });
  });
});
