import { describe, it, expect } from "vitest";
import { buildCostHistory, lastUpdatedByCostType } from "./costHistory";
const rows = [
  { cost_type: "fixa" as const, monthly_amount: 12000, valid_from: "2026-01-01", updated_at: "2026-01-02" },
  { cost_type: "fixa" as const, monthly_amount: 15000, valid_from: "2026-04-01", updated_at: "2026-04-01" },
];
describe("buildCostHistory", () => {
  it("uses the value in force each month", () => {
    const h = buildCostHistory(rows, 2026);
    expect(h.months[2].values.fixa).toBe(12000);
    expect(h.months[3].values.fixa).toBe(15000);
    expect(h.yearTotal).toBe(12000 * 3 + 15000 * 9);
  });
  it("records previous value on each change", () => {
    expect(buildCostHistory(rows, 2026).changes[1].previous).toBe(12000);
  });
});

describe("lastUpdatedByCostType", () => {
  it("picks the most recent updated_at per cost type regardless of row order", () => {
    const res = lastUpdatedByCostType([
      { cost_type: "fixa", monthly_amount: 8800, valid_from: "2026-12-01", updated_at: "2026-12-16T18:35:00Z" },
      { cost_type: "fixa", monthly_amount: 8800, valid_from: "2026-01-01", updated_at: "2026-12-16T18:40:00Z" },
      { cost_type: "operacional", monthly_amount: 10000, valid_from: "2026-01-01", updated_at: "2026-12-15T10:00:00Z" },
    ]);
    expect(res.fixa).toBe("2026-12-16T18:40:00Z");
    expect(res.operacional).toBe("2026-12-15T10:00:00Z");
    expect(res.administrativa).toBeUndefined();
  });
});
