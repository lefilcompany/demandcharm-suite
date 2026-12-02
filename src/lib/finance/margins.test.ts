import { describe, it, expect } from "vitest";
import { computeFinance, computeMargins, minimumPrice } from "./engine";

const base = { teamCost: 0, directExpenses: 0, marginTarget: 0.4 };

describe("1.0-09 margens sobre receita líquida", () => {
  it("lucro: margens direta e gerencial sobre a receita líquida", () => {
    // bruta 10.000, impostos 2.000 → líquida 8.000; diretos 4.000; indiretos 2.000
    const r = computeFinance({ ...base, gross: 10000, tax: 2000, teamCost: 3000, directExpenses: 1000, fixedAlloc: 2000 });
    expect(r.directResult).toBe(4000);
    expect(r.result).toBe(2000);
    expect(r.directMargin).toBeCloseTo(0.5);
    expect(r.margin).toBeCloseTo(0.25);
  });
  it("prejuízo: margem negativa na mesma base", () => {
    const r = computeFinance({ ...base, gross: 10000, tax: 2000, teamCost: 9000, directExpenses: 0, fixedAlloc: 1000 });
    expect(r.directMargin).toBeCloseTo(-0.125);
    expect(r.margin).toBeCloseTo(-0.25);
    expect(r.status).toBe("prejuizo");
  });
  it("receita zero: resultados em reais, margens indisponíveis", () => {
    const r = computeFinance({ ...base, gross: 0, tax: 0, teamCost: 500, directExpenses: 0, fixedAlloc: 100 });
    expect(r.result).toBe(-600);
    expect(r.directMargin).toBeNull();
    expect(r.margin).toBeNull();
  });
  it("receita líquida ≤ 0 (só impostos): margem indisponível", () => {
    expect(computeMargins(0, -10, -20)).toEqual({ base: 0, directMargin: null, managerialMargin: null });
    expect(computeMargins(-5, 1, 1).managerialMargin).toBeNull();
  });
  it("preço mínimo atinge a meta sobre a receita líquida", () => {
    const p = minimumPrice(1000, 0.2, 0.1, 0.4)!;
    const r = computeFinance({ gross: p, tax: p * 0.2, teamCost: 1000, directExpenses: p * 0.1, marginTarget: 0.4 });
    expect(r.margin).toBeCloseTo(0.4);
  });
});
