import { describe, expect, it } from "vitest";
import { rollupBySegment } from "./segmentRollup";
import { reconcileClients } from "./clientRollup";
import type { ProjectMonth } from "./projectRollup";
const month = (gross: number, people: number): ProjectMonth => ({ project_id: "x", competence: "2026-12-01", period_status: "open", board_ids: [], gross, tax: gross * .1, tax_rate: .1, variable_rate: 0, variable_costs: 0, direct_expenses: 0, alloc_fixed: 0, alloc_operational: 0, alloc_admin: 0, team_cost: people, hours: 0, hours_without_cost: 0, people_without_cost: 0, margin_target: .4 });
const clients = [{ id: "a", name: "Loja", segment: "Varejo" }, { id: "b", name: "Loja 2", segment: " varejo " }, { id: "c", name: "Clínica", segment: "Saúde" }, { id: "d", name: "Sem classificação", segment: null }];
const projects = [
  { project_id: "1", name: "1", client_id: "a", active: true, months: [month(1000, 100)] },
  { project_id: "2", name: "2", client_id: "b", active: false, months: [month(3000, 1700)] },
  { project_id: "3", name: "3", client_id: "c", active: true, months: [month(200, 250)] },
  { project_id: "4", name: "4", client_id: "d", active: true, months: [month(100, 20)] },
  { project_id: "5", name: "5", client_id: null, active: true, months: [month(50, 10)] },
];
describe("rentabilidade por segmento", () => {
  it("agrupa vários clientes do mesmo segmento sem diferenças de caixa ou espaços", () => {
    const group = rollupBySegment(projects, clients).find(g => g.name === "Varejo")!;
    expect(group.projectCount).toBe(2); expect(group.r.gross).toBe(4000);
    expect(group.r.netRevenue).toBe(3600); expect(group.r.result).toBe(1800);
    expect(group.r.margin).toBe(.5);
  });
  it("preserva os valores históricos de projetos hoje inativos", () => {
    expect(rollupBySegment(projects, clients).find(g => g.name === "Varejo")!.activeCount).toBe(1);
    expect(rollupBySegment(projects, clients).find(g => g.name === "Varejo")!.r.totals.teamCost).toBe(1800);
  });
  it("mantém projetos sem cliente ou sem segmento e reconcilia com o total", () => {
    const groups = rollupBySegment(projects, clients);
    expect(groups.find(g => g.none)?.name).toBe("Sem segmento");
    expect(groups.find(g => g.none)?.r.gross).toBe(150);
    expect(reconcileClients(groups, projects).ok).toBe(true);
    expect(groups.reduce((sum,g) => sum + g.projectCount,0)).toBe(5);
  });
  it("sem receita líquida positiva não inventa margem", () => {
    const groups = rollupBySegment([{ ...projects[0], months: [month(0, 100)] }], clients);
    expect(groups[0].r.margin).toBeNull(); expect(groups[0].r.result).toBe(-100);
  });
});
