import { describe, it, expect } from "vitest";
import { minimumPrice } from "./pricing";

const d = { hourlyCost: 100, taxRate: 0.1, variableRate: 0.05, allocationPct: 0.08, marginTarget: 0.17, maxDiscount: 0 };

describe("minimumPrice", () => {
  it("covers labor plus every percentage taken from revenue", () => {
    const r = minimumPrice(60, d); // 6000 / (0.9 × 0.83 − 0.05 − 0.08), meta sobre receita líquida
    expect(r.ok).toBe(true);
    expect(r.laborCost).toBe(6000);
    expect(r.minimumPrice).toBe(9724.47);
  });
  it("list price leaves room for the max discount", () => {
    expect(minimumPrice(60, { ...d, maxDiscount: 0.2 }).listPrice).toBe(12155.59);
  });
  it("no possible price when tax, variables and target consume the revenue", () => {
    expect(minimumPrice(60, { ...d, marginTarget: 0.86 }).ok).toBe(false);
  });
  it("percentages summing over 100% can still be viable by the formula", () => {
    const r = minimumPrice(60, { ...d, taxRate: 0.21, variableRate: 0.05, allocationPct: 0.1, marginTarget: 0.65 });
    expect(r.takeRate).toBeGreaterThan(1);
    expect(r.ok).toBe(true);
    expect(r.minimumPrice).toBe(Math.round(6000 / (0.79 * 0.35 - 0.15) * 100) / 100);
  });
});
