import { describe, it, expect } from "vitest";
import { rollupByClient, reconcileClients, NO_CLIENT } from "./clientRollup";
import type { ProjectMonth } from "./projectRollup";

const m = (gross: number, team: number): ProjectMonth => ({ project_id: "x", competence: "2026-01-01", period_status: "open", board_ids: [], tax_rate: 0.1, variable_rate: 0, margin_target: 0.4,
  gross, tax: gross * 0.1, variable_costs: 0, direct_expenses: 0, alloc_fixed: 0, alloc_operational: 0, alloc_admin: 0, team_cost: team, hours: 10, hours_without_cost: 0, people_without_cost: 0 });
const clients = [{ id: "c2", name: "Zeta" }, { id: "c1", name: "Alfa" }, { id: "c3", name: "Sem projetos" }];
const projects = [
  { project_id: "a", name: "A", client_id: "c1", active: true, months: [m(1000, 300), m(1000, 300)] },
  { project_id: "b", name: "B", client_id: "c1", active: false, months: [m(500, 100)] },
  { project_id: "c", name: "C", client_id: "c2", active: true, months: [m(200, 400)] },
  { project_id: "d", name: "D", client_id: null, active: true, months: [m(100, 0)] },
  { project_id: "e", name: "E", client_id: "deleted", active: true, months: [m(50, 0)] },
];

describe("rollupByClient", () => {
  const out = rollupByClient(projects, clients);
  it("consolidates several projects of the same client", () => {
    const c1 = out.find((g) => g.id === "c1")!;
    expect(c1.projectCount).toBe(2); expect(c1.r.gross).toBe(2500); expect(c1.r.totals.teamCost).toBe(700);
  });
  it("each project counts once; unknown or missing client goes to Sem cliente, last", () => {
    expect(out.reduce((a, g) => a + g.projectCount, 0)).toBe(5);
    expect(out.map((g) => g.id)).toEqual(["c1", "c2", NO_CLIENT]);
    expect(out[2].r.gross).toBe(150);
  });
  it("sum of clients matches the team total (no duplication)", () => {
    const rec = reconcileClients(out, projects);
    expect(rec.ok).toBe(true); expect(rec.total.gross).toBe(2850);
  });
});
