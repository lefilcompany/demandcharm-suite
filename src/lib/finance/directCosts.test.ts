import { describe, it, expect } from "vitest";
import { legacyCategory, totalsByCategory, validateDirectCost } from "./directCosts";
import { computeDre } from "./dre";

const ok = { category: "viagens" as const, description: "Passagem", amount: 500, competence: "2026-11-01" };

describe("directCosts", () => {
  it("each category totals separately and the lines add up to the total", () => {
    const r = totalsByCategory([
      { direct_category: "tecnologia", amount: 100.1 }, { direct_category: "viagens", amount: 200.2 },
      { direct_category: "eventos", amount: 50 }, { direct_category: "materiais", amount: 0.3 }, { direct_category: "xyz", amount: 10 },
    ]);
    expect(r.byCategory.tecnologia).toBe(100.1);
    expect(r.byCategory.viagens).toBe(200.2);
    expect(r.byCategory.outros).toBe(10);
    expect(Object.values(r.byCategory).reduce((a, b) => a + b, 0)).toBeCloseTo(r.total, 10);
  });
  it("legacy free-text categories are mapped", () => {
    expect(legacyCategory("Tecnologia")).toBe("tecnologia");
    expect(legacyCategory("third_party")).toBe("terceiros");
    expect(legacyCategory("direct")).toBe("outros");
  });
  it("third parties need a supplier and technology a kind; closed months refuse entries", () => {
    expect(validateDirectCost({ ...ok, category: "terceiros" })).toMatch(/fornecedor/);
    expect(validateDirectCost({ ...ok, category: "tecnologia" })).toMatch(/tipo/);
    expect(validateDirectCost(ok, ["2026-11-01"])).toMatch(/fechado/);
    expect(validateDirectCost(ok)).toBeNull();
  });
  it("DRE shows each category on its own line and personnel is unchanged", () => {
    const m: any = { competence: "2026-11-01", gross: 10000, tax: 0, variable_costs: 0, alloc_fixed: 0, alloc_operational: 0, alloc_admin: 0,
      team_cost: 3000, team_cost_dedicated: 1000, direct_expenses: 1000, direct_tech: 100, direct_third: 200, direct_travel: 300,
      direct_events: 150, direct_materials: 50, direct_other: 200 };
    const d = computeDre([m]).values;
    expect([d.tech, d.third, d.travel, d.events, d.materials, d.otherDirect]).toEqual([100, 200, 300, 150, 50, 200]);
    expect(d.staffDedicated + d.staffShared).toBe(3000);
    expect(d.directResult).toBe(10000 - 3000 - 1000);
  });
});
