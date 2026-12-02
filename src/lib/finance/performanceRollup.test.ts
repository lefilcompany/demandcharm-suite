import { describe, it, expect } from "vitest";
import { rollupByPerformance, reconcile, NO_PERFORMANCE } from "./performanceRollup";
import type { ProjectMonth } from "./projectRollup";

const m = (gross: number, team: number): ProjectMonth => ({ project_id: "x", competence: "2026-01-01", period_status: "open", board_ids: [], tax_rate: 0.1, variable_rate: 0, margin_target: 0.4,
  gross, tax: gross * 0.1, variable_costs: 0, direct_expenses: 0, alloc_fixed: 0, alloc_operational: 0, alloc_admin: 0, team_cost: team, hours: 10, hours_without_cost: 0, people_without_cost: 0 });
const perfs = [{ id: "p1", name: "Plataformas", color: "#f00" }, { id: "p2", name: "Conteúdo", color: "#0f0" }, { id: "p3", name: "Comunidade", color: "#00f" }];
const projects = [
  { project_id: "a", name: "A", performance_id: "p1", active: true, months: [m(1000, 300)] },
  { project_id: "b", name: "B", performance_id: "p1", active: false, months: [m(500, 100)] },
  { project_id: "c", name: "C", performance_id: "p2", active: true, months: [m(200, 400)] },
  { project_id: "d", name: "D", performance_id: null, active: true, months: [m(100, 0)] },
  { project_id: "e", name: "E", performance_id: "deleted", active: true, months: [m(50, 0)] },
];

describe("rollupByPerformance", () => {
  const out = rollupByPerformance(projects, perfs);
  it("each project counts in one performance", () => {
    expect(out.reduce((a, g) => a + g.projectCount, 0)).toBe(5);
    const p1 = out.find((g) => g.id === "p1")!;
    expect(p1.projectCount).toBe(2); expect(p1.activeCount).toBe(1);
    expect(p1.r.gross).toBe(1500); expect(p1.r.totals.teamCost).toBe(400);
  });
  it("projects without or with an unknown performance go to the legacy group, last", () => {
    const last = out[out.length - 1];
    expect(last.id).toBe(NO_PERFORMANCE); expect(last.legacy).toBe(true); expect(last.r.gross).toBe(150);
  });
  it("performances without projects still appear in team order", () => {
    expect(out.map((g) => g.id)).toEqual(["p1", "p2", "p3", NO_PERFORMANCE]);
    expect(out[2].projectCount).toBe(0); expect(out[2].r.margin).toBeNull();
  });
  it("no legacy group when every project has a performance", () => {
    expect(rollupByPerformance(projects.slice(0, 3), perfs).some((g) => g.legacy)).toBe(false);
  });
  it("group totals reconcile with the team total", () => {
    const rec = reconcile(out, projects);
    expect(rec.ok).toBe(true);
    expect(rec.total.gross).toBe(1850);
  });
});
