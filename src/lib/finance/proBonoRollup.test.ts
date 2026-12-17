import { describe, it, expect } from "vitest";
import { rollupProBono, cumulative, type ProBonoProjectInput } from "./proBonoRollup";

const month = (competence: string, o: Record<string, number>) => ({
  project_id: "x", competence, period_status: "open", board_ids: [], tax_rate: 0, variable_rate: 0, margin_target: 0,
  gross: 5000, tax: 0, variable_costs: 0, direct_expenses: 0, alloc_fixed: 0, alloc_operational: 0, alloc_admin: 0,
  team_cost: 0, hours: 0, hours_without_cost: 0, people_without_cost: 0, ...o,
}) as any;
const p = (id: string, perf: string | null, months: any[], applicable: Record<string, number>, budget: number | null = null): ProBonoProjectInput =>
  ({ project_id: id, name: id, performance_id: perf, months, applicable, budget, reason: null, source: null });

const perfs = [{ id: "A", name: "Comunidade", color: "#000" }];

describe("investimento pró-bono", () => {
  const a = p("a", "A", [month("2026-01-01", { team_cost: 1000, team_cost_dedicated: 400, direct_expenses: 200 })], { "2026-01": 300 }, 2000);
  const b = p("b", null, [month("2026-02-01", { team_cost: 500 })], { "2026-02": 100 });
  const r = rollupProBono([a, b], perfs);

  it("soma pessoal, custos diretos e rateio aplicável; receita nunca entra", () => {
    expect(r.rows[0].totals).toEqual({ dedicated: 400, shared: 600, otherDirect: 200, performance: 0, applicable: 300, investment: 1500 });
  });
  it("custo real da performance entra no investimento sem alterar o rateio geral hipotético", () => {
    const project = p("a", "A", [month("2026-01-01", { team_cost: 1000, alloc_performance: 250 })], { "2026-01": 300 });
    const totals = rollupProBono([project], perfs).total;
    expect(totals.performance).toBe(250);
    expect(totals.applicable).toBe(300);
    expect(totals.investment).toBe(1550);
  });
  it("cada projeto conta numa única performance e sem performance tem grupo próprio", () => {
    expect(r.groups.map((g) => [g.id, g.projects.length])).toEqual([["A", 1], ["__none__", 1]]);
  });
  it("total bate com a soma dos projetos e o saldo usa a verba", () => {
    expect(r.total.investment).toBe(2100);
    expect(r.balance).toBe(-100);
  });
  it("acumulado cresce mês a mês", () => {
    expect(cumulative([a, b], ["2026-01", "2026-02"]).map((x) => x.cumulative)).toEqual([1500, 2100]);
  });
});
