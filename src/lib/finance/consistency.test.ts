import { describe, it, expect } from "vitest";
import { computeDre, type DreMonth } from "./dre";
import { projectResult } from "./projectRollup";
import { computeFinance, computeMargins } from "./engine";

const m: DreMonth = {
  project_id: "p", competence: "2026-11-01", period_status: "open", board_ids: ["b"], tax_rate: 0.1, variable_rate: 0.05,
  margin_target: 0.4, gross: 10000, tax: 1000, variable_costs: 500, direct_expenses: 900, alloc_fixed: 300, alloc_operational: 200,
  alloc_admin: 100, team_cost: 4000, hours: 160, hours_without_cost: 0, people_without_cost: 0,
  team_cost_dedicated: 3000, team_cost_shared: 1000, people_dedicated: 1, people_shared: 2,
  direct_tech: 400, direct_third: 300, direct_other: 200,
};

describe("mesma fórmula em DRE, motor e visão por quadro (1.0-16)", () => {
  it("custos variáveis entram uma única vez e DRE = motor", () => {
    const d = computeDre([m]); const r = projectResult([m]);
    // 10000 − 1000 − 4000 − 900 − 500 (variáveis uma vez) − 600 rateio = 3000
    expect(d.values.managerialResult).toBe(3000);
    expect(r.result).toBe(3000);
    expect(d.managerialMargin).toBeCloseTo(r.margin!, 10);
  });
  it("custo de performance entra uma única vez no rateio do projeto e da DRE", () => {
    const month = { ...m, alloc_performance: 250 } as DreMonth;
    const d = computeDre([month]); const r = projectResult([month]);
    expect(d.generalIndirect).toBe(600);
    expect(d.performanceIndirect).toBe(250);
    expect(d.values.indirect).toBe(850);
    expect(d.values.managerialResult).toBe(2750);
    expect(r.result).toBe(2750);
  });
  it("visão por quadro (direct_expenses já com variáveis) dá o mesmo resultado e margem", () => {
    const board = computeFinance({ gross: 10000, tax: 1000, teamCost: 4000, directExpenses: 900 + 500, operationalAlloc: 600, marginTarget: 0.4 });
    expect(board.result).toBe(3000);
    expect(board.margin).toBeCloseTo(3000 / 9000, 10);
  });
  it("margem do fechamento usa a receita líquida e fica indisponível sem ela", () => {
    expect(computeMargins(9000, 3000, 3000).managerialMargin).toBeCloseTo(1 / 3, 10);
    expect(computeMargins(0, -500, -500).managerialMargin).toBeNull();
  });
});
