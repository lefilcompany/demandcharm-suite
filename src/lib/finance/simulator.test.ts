import { describe, expect, it } from "vitest";
import { simulatePricing, suggestIndirectShare, validScenario, toggleComparison, scenarioCsv, discountEffect, infeasibleReason, type Scenario } from "./simulator";

const input = { gross: 10000, tax_rate: 0.21, variable_rate: 0, margin_target: 0.4, team_cost: 3000, planned_hours: 60, direct_expenses: 500, direct_tech: 0, direct_third: 0, direct_other: 500, discount_pct: 0, shared_costs: 400 };

describe("pricing simulator", () => {
  it("uses the initial demonstrative 21% tax", () => { expect(simulatePricing(input).tax).toBe(2100); });
  it("reaches the 40% net-revenue margin target at the minimum gross price", () => {
    const r = simulatePricing(input);
    expect(r.minimum).toBeCloseTo(3900 / (0.79 * 0.6));
    expect(r.margin).toBeCloseTo(4000 / 7900);
    expect(r.result).toBe(4000);
  });
  it("counts revenue-variable costs exactly once", () => {
    const r = simulatePricing({ ...input, variable_rate: 0.1 });
    expect(r.variableCost).toBe(1000);
    expect(r.totalCost).toBe(4900);
    expect(r.minimum).toBeCloseTo(3900 / (0.79 * 0.6 - 0.1));
    expect(r.result).toBe(3000);
  });
  it("leaves margin unavailable for zero revenue", () => {
    expect(simulatePricing({ ...input, gross: 0 }).margin).toBeNull();
    expect(simulatePricing({ ...input, gross: 0 }).result).toBe(-3900);
  });
  it.each([1, 1.2])("leaves minimum unavailable when denominator is zero or negative (%s)", (tax_rate) => {
    expect(simulatePricing({ ...input, tax_rate }).minimum).toBeNull();
  });
  it("calculates saved assumptions without changing the saved values", () => {
    const saved = Object.freeze({ ...input });
    simulatePricing(saved);
    expect(saved.team_cost).toBe(3000);
    expect(simulatePricing(saved).minimum).toBeCloseTo(3900 / (0.79 * 0.6));
  });
  it("limits comparison to three scenarios", () => {
    expect(toggleComparison(["a", "b", "c"], "d")).toEqual(["a", "b", "c"]);
    expect(toggleComparison(["a", "b", "c"], "b")).toEqual(["a", "c"]);
    expect(toggleComparison(["a", "b"], "c")).toEqual(["a", "b", "c"]);
  });
  it("rejects negative, nonfinite or out-of-range inputs", () => {
    expect(validScenario(input)).toBe(true);
    expect(validScenario({ ...input, team_cost: -1 })).toBe(false);
    expect(validScenario({ ...input, gross: NaN })).toBe(false);
    expect(validScenario({ ...input, tax_rate: 1.1 })).toBe(false);
  });
  it("exports numerical assumptions without enabling spreadsheet formulas", () => {
    const s: Scenario = { ...input, id: "a", team_id: "t", board_id: "b", name: "=1+1", client_label: "Cliente", competence: "2026-10-01", created_by: "u", created_at: "", updated_at: "" };
    const csv = scenarioCsv([{ ...s, board_name: "Projeto" }]);
    expect(csv).toContain('"\'=1+1"');
    expect(csv).toContain("10000,00");
  });

  it("charging exactly the minimum price lands on the margin target", () => {
    const min = simulatePricing(input).minimum!;
    expect(simulatePricing({ ...input, gross: min }).margin).toBeCloseTo(0.4);
  });
  it("a zero discount changes nothing", () => {
    const a = simulatePricing(input), b = simulatePricing({ ...input, discount_pct: 0 });
    expect(b.price).toBe(10000); expect(b.result).toBe(a.result);
  });
  it("applies the discount to the price and recomputes taxes and variables, never the R$ costs", () => {
    const r = simulatePricing({ ...input, variable_rate: 0.1, discount_pct: 0.2 });
    expect(r.price).toBe(8000); expect(r.discount).toBe(2000);
    expect(r.tax).toBe(1680); expect(r.variableCost).toBe(800);
    expect(r.fixedCost).toBe(3900);
    expect(r.result).toBeCloseTo(8000 - 1680 - 800 - 3900);
  });
  it("discount room reaches exactly the minimum price", () => {
    const r = simulatePricing(input);
    const atRoom = simulatePricing({ ...input, discount_pct: r.discountRoom! });
    expect(atRoom.price).toBeCloseTo(r.minimum!);
    expect(atRoom.margin).toBeCloseTo(0.4);
    expect(simulatePricing({ ...input, discount_pct: r.discountRoom! + 0.01 }).belowMinimum).toBe(true);
  });
  it("flags discounts above the team maximum and gives the list price for it", () => {
    const r = simulatePricing({ ...input, discount_pct: 0.15 }, 0.1);
    expect(r.overMaxDiscount).toBe(true);
    expect(r.listForMaxDiscount).toBeCloseTo(r.minimum! / 0.9);
  });
  it("each cost enters once: DRE lines add up to the managerial result", () => {
    const i = { ...input, variable_rate: 0.05, direct_tech: 200, direct_third: 300, direct_other: 100, discount_pct: 0.1 };
    const r = simulatePricing(i);
    expect(r.otherDirect).toBe(600);
    expect(r.directResult).toBeCloseTo(r.netRevenue - 3000 - 600 - r.variableCost);
    expect(r.result).toBeCloseTo(r.directResult - 400);
    expect(r.totalCost).toBeCloseTo(3000 + 600 + r.variableCost + 400);
  });
  it("legacy scenarios without categories keep their direct expenses", () => {
    expect(simulatePricing({ ...input, direct_other: 0 }).otherDirect).toBe(500);
  });
  it("suggests the indirect share from team costs in force ÷ (active projects + 1)", () => {
    const rows = [{ cost_type: "fixed", monthly_amount: 20000, valid_from: "2026-01-01" }, { cost_type: "fixed", monthly_amount: 30000, valid_from: "2026-06-01" },
      { cost_type: "admin", monthly_amount: 10000, valid_from: "2026-01-01" }, { cost_type: "operational", monthly_amount: 99999, valid_from: "2026-12-01" }];
    expect(suggestIndirectShare(rows, "2026-07-01", 3)).toBe(10000);
    expect(suggestIndirectShare(rows, "2026-03-01", 0)).toBe(30000);
    expect(suggestIndirectShare([], "2026-03-01", 2)).toBe(0);
  });
  it("1.1-05: proposal at the minimum hits the target and matches the project minimum-price formula", async () => {
    const { minimumPrice: projectMin } = await import("./pricing");
    const base = { ...input, discount_pct: 0, team_cost: 6000, direct_tech: 0, direct_third: 0, direct_other: 0, direct_expenses: 0, shared_costs: 0, tax_rate: 0.1, variable_rate: 0.05, margin_target: 0.3 };
    const min = simulatePricing(base).minimum!;
    const atMin = simulatePricing({ ...base, gross: min });
    expect(atMin.margin!).toBeCloseTo(0.3, 6);
    const p = projectMin(60, { hourlyCost: 100, taxRate: 0.1, variableRate: 0.05, allocationPct: 0, marginTarget: 0.3, maxDiscount: 0 });
    expect(p.minimumPrice).toBeCloseTo(min, 2);
  });
  it("1.1-05: infeasible parameters are flagged with their reason", () => {
    expect(infeasibleReason({ ...input, margin_target: 1 })).toBe("margin_ge_100");
    expect(infeasibleReason({ ...input, tax_rate: 0.5, variable_rate: 0.3, margin_target: 0.5 })).toBe("rates_consume_revenue");
    expect(infeasibleReason({ ...input, team_cost: 0, direct_tech: 0, direct_third: 0, direct_other: 0, direct_expenses: 0, shared_costs: 0 })).toBe("no_costs");
    expect(infeasibleReason({ ...input, discount_pct: 1 })).toBe("full_discount");
    expect(infeasibleReason(input)).toBeNull();
  });
  it("1.1-05: discount effect moves only revenue, taxes and variables", () => {
    const i = { ...input, gross: 10000, discount_pct: 0.1, tax_rate: 0.1, variable_rate: 0.05 };
    const e = discountEffect(i);
    expect(e.revenue).toBe(-1000);
    expect(e.tax).toBe(-100);
    expect(e.variable).toBe(-50);
    expect(e.result).toBe(-1000 + 100 + 50);
  });
});
