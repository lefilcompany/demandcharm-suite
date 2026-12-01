import { describe, expect, it } from "vitest";
import { reconcileShared } from "./sharedStaff";

const p = (id: string, share: number, actual: number) => ({ project_id: id, name: id, share, dedicated: false, planned_hours: 80, actual_hours: actual });

describe("reconcileShared (1.0-05)", () => {
  it("R$ 6.000 em A e B: R$ 3.000 em cada, soma fecha e horas aparecem ao lado", () => {
    const r = reconcileShared({ competence: "2026-11-01", user_id: "u", name: "Ana", monthly_cost: 6000, projects: [p("A", 0.5, 100), p("B", 0.5, 40)] });
    expect(r.parts.map((x) => x.cost)).toEqual([3000, 3000]);
    expect(r.allocated).toBe(6000);
    expect(r.reconciles).toBe(true);
    expect(r.parts.map((x) => x.actual_hours)).toEqual([100, 40]);
    expect(r.parts[0].cost_per_actual_hour).toBe(30);
  });
  it("divisão por 3 com centavos fecha exatamente no custo", () => {
    const r = reconcileShared({ competence: "2026-11-01", user_id: "u", name: "Ana", monthly_cost: 1000, projects: [p("A", 1 / 3, 0), p("B", 1 / 3, 0), p("C", 1 / 3, 0)] });
    expect(r.allocated).toBe(1000);
    expect(r.reconciles).toBe(true);
  });
  it("horas sem custo cadastrado são sinalizadas e não somam custo", () => {
    const r = reconcileShared({ competence: "2026-11-01", user_id: "u", name: "Bia", monthly_cost: null, projects: [p("A", 0.5, 12), p("B", 0.5, 8)] });
    expect(r.missingCost).toBe(true);
    expect(r.unpricedHours).toBe(20);
    expect(r.allocated).toBe(0);
    expect(r.reconciles).toBe(false);
  });
});
