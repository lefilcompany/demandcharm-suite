import { describe, it, expect } from "vitest";
import { computeDre, type DreMonth } from "./dre";
import { projectResult } from "./projectRollup";

const base: DreMonth = {
  project_id: "p", competence: "2026-11-01", period_status: "open", board_ids: ["b"], tax_rate: 0.1, variable_rate: 0.05,
  margin_target: 0.4, gross: 10000, tax: 1000, variable_costs: 500, direct_expenses: 900, alloc_fixed: 300, alloc_operational: 200,
  alloc_admin: 100, team_cost: 4000, hours: 160, hours_without_cost: 0, people_without_cost: 0,
  team_cost_dedicated: 3000, team_cost_shared: 1000, people_dedicated: 1, people_shared: 2,
  direct_tech: 400, direct_third: 300, direct_other: 200,
};

describe("computeDre", () => {
  it("fecha os subtotais e bate com o resultado do motor (lucro)", () => {
    const d = computeDre([base]);
    expect(d.values.net).toBe(9000);
    expect(d.values.directResult).toBe(9000 - 3000 - 1000 - 500 - 400 - 300 - 200);
    expect(d.values.managerialResult).toBe(3600 - 600);
    expect(d.values.managerialResult).toBe(projectResult([base]).result);
    expect(d.managerialMargin).toBeCloseTo(0.3);
  });
  it("prejuízo mantém sinal e margem negativa", () => {
    const d = computeDre([{ ...base, gross: 1000, tax: 100, variable_costs: 50 }]);
    expect(d.values.managerialResult).toBeLessThan(0);
    expect(d.managerialMargin!).toBeLessThan(0);
  });
  it("receita zero: margens indisponíveis", () => {
    const d = computeDre([{ ...base, gross: 0, tax: 0, variable_costs: 0 }]);
    expect(d.directMargin).toBeNull();
    expect(d.managerialMargin).toBeNull();
  });
  it("mês sem detalhamento cai em dedicado/outros sem perder valor", () => {
    const { team_cost_dedicated, direct_other, ...old } = base;
    const d = computeDre([old as DreMonth]);
    expect(d.values.staffDedicated).toBe(4000);
    expect(d.values.otherDirect).toBe(900);
    expect(d.undetailedMonths).toBe(1);
    expect(d.values.managerialResult).toBe(projectResult([base]).result);
  });
});
