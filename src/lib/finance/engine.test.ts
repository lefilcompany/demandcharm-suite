import { describe, it, expect } from "vitest";
import { computeFinance, costPerHour, marginGoalState, minimumPrice, resultLegendTones, resultTone, taxFor } from "./engine";

describe("finance engine", () => {
  it("applies 21% tax on gross", () => {
    expect(taxFor(10000, 0.21)).toBeCloseTo(2100);
  });

  it("computes result and margin from the documented formulas", () => {
    const r = computeFinance({ gross: 10000, tax: 2100, teamCost: 3000, directExpenses: 500, fixedAlloc: 200, operationalAlloc: 100, adminAlloc: 100, marginTarget: 0.4 });
    expect(r.netRevenue).toBe(7900);
    expect(r.contributionMargin).toBe(4400);
    expect(r.totalCost).toBe(3900);
    expect(r.result).toBe(4000);
    expect(r.margin).toBeCloseTo(4000 / 7900);
    expect(r.status).toBe("rentavel");
  });

  it("flags margin below the 40% target as atenção with deviation in p.p.", () => {
    const r = computeFinance({ gross: 10000, tax: 2100, teamCost: 5000, directExpenses: 0, marginTarget: 0.4 });
    expect(r.margin).toBeCloseTo(2900 / 7900);
    expect(r.deviationPp).toBeCloseTo((2900 / 7900 - 0.4) * 100);
    expect(r.status).toBe("atencao");
  });

  it("does not divide by zero when gross is zero", () => {
    const r = computeFinance({ gross: 0, tax: 0, teamCost: 1000, directExpenses: 0, marginTarget: 0.4 });
    expect(r.margin).toBeNull();
    expect(r.result).toBe(-1000);
    expect(r.status).toBe("prejuizo");
  });

  it("returns sem dados when there is nothing", () => {
    expect(computeFinance({ gross: 0, tax: 0, teamCost: 0, directExpenses: 0, marginTarget: 0.4 }).status).toBe("sem_dados");
  });

  it("negative result is prejuízo", () => {
    expect(computeFinance({ gross: 1000, tax: 210, teamCost: 900, directExpenses: 0, marginTarget: 0.4 }).status).toBe("prejuizo");
  });

  it("cost per hour and minimum price", () => {
    expect(costPerHour(7000, 140)).toBe(50);
    expect(costPerHour(7000, 0)).toBeNull();
    expect(minimumPrice(3900, 0.21, 0, 0.4)).toBeCloseTo(3900 / (0.79 * 0.6));
    expect(minimumPrice(1000, 0.5, 0.3, 0.4)).toBeNull();
  });

  it("result colour: red when negative, green when positive, neutral at zero", () => {
    expect(resultTone(-23416.67)).toBe("text-destructive");
    expect(resultTone(0.01)).toBe("text-success");
    expect(resultTone(0)).toBe("");
  });

  it("result legend shows only the colours the bars actually have", () => {
    expect(resultLegendTones([-100, -50])).toEqual([{ label: "Resultado (prejuízo)", color: "hsl(var(--destructive))" }]);
    expect(resultLegendTones([10, 0])).toEqual([{ label: "Resultado (lucro)", color: "hsl(var(--success))" }]);
    expect(resultLegendTones([-1, 2]).map((t) => t.label)).toEqual(["Resultado (prejuízo)", "Resultado (lucro)"]);
    expect(resultLegendTones([0])).toEqual([{ label: "Resultado", color: "hsl(var(--muted-foreground))" }]);
    expect(resultLegendTones([])).toEqual([{ label: "Resultado", color: "hsl(var(--muted-foreground))" }]);
  });

  it("margin goal: empty bar and prejudice copy below zero", () => {
    const s = marginGoalState(-2.81, 0.4);
    expect(s.tone).toBe("destructive");
    expect(s.progress).toBe(0);
    expect(s.text).toContain("Prejuízo");
    expect(s.text).toContain("Faltam 321 p.p.");
  });

  it("margin goal: partial bar below target, full bar when reached", () => {
    const below = marginGoalState(0.29, 0.4);
    expect(below.tone).toBe("primary");
    expect(below.progress).toBeCloseTo(0.725);
    expect(below.text).toContain("Faltam 11 p.p.");
    const ok = marginGoalState(0.52, 0.4);
    expect(ok.tone).toBe("success");
    expect(ok.progress).toBe(1);
    expect(ok.text).toContain("Meta de lucro batida");
    expect(ok.text).toContain("12 p.p. acima");
  });

  it("margin goal: no revenue explains why there is no margin", () => {
    const s = marginGoalState(null, 0.4);
    expect(s.tone).toBe("muted");
    expect(s.progress).toBe(0);
    expect(s.text).toContain("Margem indisponível");
  });
});
