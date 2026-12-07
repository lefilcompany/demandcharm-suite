import { describe, expect, it } from "vitest";
import { compareMonth, metricTotals, sumByMonth, totals, variance, type ActualMonth } from "./planVsActual";
import type { ProjectMonth } from "./projectRollup";

const pm = (over: Partial<ProjectMonth> = {}): ProjectMonth => ({
  project_id: "p", competence: "2026-11-01", period_status: "open", board_ids: [], tax_rate: 0.1, variable_rate: 0, margin_target: 0.4,
  gross: 10000, tax: 1000, variable_costs: 0, direct_expenses: 0, alloc_fixed: 500, alloc_operational: 0, alloc_admin: 0,
  team_cost: 4000, hours: 100, hours_without_cost: 0, people_without_cost: 0, ...over,
});
const am = (over: Partial<ActualMonth> = {}): ActualMonth => ({ project_id: "p", competence: "2026-11-01", is_future: false, gross_realized: 0, hours_realized: 0, ...over });

describe("planned × realized", () => {
  it("started month without realized installment is not launched, never zero", () => {
    const r = compareMonth(pm(), am({ gross_realized: null, hours_realized: 80 }));
    expect(r.planned.gross).toBe(10000);
    expect(r.realized!.gross).toBeNull();
    expect(r.realized!.result).toBeNull();
    expect(r.realized!.margin).toBeNull();
    expect(r.realized!.hours).toBe(80);
  });
  it("missing actual row is not launched, not zero", () => {
    const r = compareMonth(pm(), undefined);
    expect(r.realized!.gross).toBeNull();
    expect(r.realized!.hours).toBeNull();
  });
  it("a launched zero stays zero", () => {
    const r = compareMonth(pm(), am({ gross_realized: 0, hours_realized: 0 }));
    expect(r.realized!.gross).toBe(0);
    expect(r.realized!.result).toBe(-4500);
    expect(r.realized!.hours).toBe(0);
  });
  it("metric totals use only launched months on both sides", () => {
    const a = compareMonth(pm(), am({ gross_realized: 8000 }));
    const b = compareMonth(pm({ competence: "2026-12-01" }), am({ competence: "2026-12-01", gross_realized: null }));
    const t = metricTotals(sumByMonth([a, b]), "gross");
    expect(t).toEqual({ planned: 10000, realized: 8000, monthsLaunched: 1, monthsStarted: 2 });
    expect(metricTotals([b], "gross").realized).toBeNull();
  });
  it("future month has no realized side even with forecast contract", () => {
    const r = compareMonth(pm({ competence: "2027-03-01" }), am({ competence: "2027-03-01", is_future: true, gross_realized: 0 }));
    expect(r.realized).toBeNull();
    expect(totals([r]).realized).toBeNull();
  });
  it("realized revenue uses its own tax", () => {
    const r = compareMonth(pm(), am({ gross_realized: 6000 }));
    expect(r.realized!.tax).toBe(600);
    expect(r.realized!.result).toBe(6000 - 600 - 4500);
  });
  it("totals compare realized only against months already started", () => {
    const a = compareMonth(pm(), am({ gross_realized: 10000 }));
    const b = compareMonth(pm({ competence: "2027-01-01" }), am({ competence: "2027-01-01", is_future: true }));
    const t = totals(sumByMonth([a, b]));
    expect(t.planned.gross).toBe(20000);
    expect(t.plannedToDate.gross).toBe(10000);
    expect(t.realized!.gross).toBe(10000);
  });
  it("variance has no percent when planned is zero", () => {
    expect(variance(0, 100)).toEqual({ diff: 100, pct: null });
    expect(variance(200, 150)).toEqual({ diff: -50, pct: -0.25 });
    expect(variance(200, null)).toEqual({ diff: null, pct: null });
  });
});
