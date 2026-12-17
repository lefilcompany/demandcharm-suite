import { describe, expect, it } from "vitest";
import { executiveSummary, type OperationMonth } from "./executiveSummary";
import type { PerfProjectInput } from "./performanceRollup";
import type { ProjectMonth } from "./projectRollup";
const month = (gross = 1000): ProjectMonth => ({ project_id: "a", competence: "2026-01-01", period_status: "open", board_ids: ["shared-board"], tax_rate: .1, variable_rate: 0, margin_target: .4,
  gross, tax: gross / 10, variable_costs: 0, direct_expenses: 100, alloc_fixed: 50, alloc_operational: 25, alloc_admin: 25, team_cost: 200, hours: 10, hours_without_cost: 0, people_without_cost: 0 });
const project: PerfProjectInput = { project_id: "a", name: "A", active: true, performance_id: "p", months: [month()] };
const perfs = [{ id: "p", name: "Conteúdo", color: "primary" }];
const outside: OperationMonth = { competence: "2026-01-01", closed: false, available: true,
  outside: { gross: 200, tax: 20, direct_expenses: 30, team_cost: 0, allocated_expenses: 40 }, adjustments: [] };
describe("executive summary 1.0-12", () => {
  it("DRE matches projects and performances even with a shared board", () => {
    const r = executiveSummary([project, { ...project, project_id: "b", performance_id: null }], perfs, []);
    expect(r.check.ok).toBe(true); expect(r.projectsResult.gross).toBe(2000);
    expect(r.dre.values.directResult).toBe(1200); expect(r.dre.values.managerialResult).toBe(1000);
    expect(r.operation.result).toBe(1000);
  });
  it("revenue without a project is added only to operation, never to projects or performances", () => {
    const r = executiveSummary([project], perfs, [outside]);
    expect(r.projectsResult.gross).toBe(1000); expect(r.check.total.gross).toBe(1000);
    expect(r.operation.gross).toBe(1200); expect(r.operation.result).toBe(610);
  });
  it("attributed adjustments already in project amounts are never added twice", () => {
    const r = executiveSummary([project], perfs, [{ ...outside, outside: null, adjustments: [{ id: "adj", board_id: "b", target: "gross", amount: 100, reason: "Correção", attributed: true }] }]);
    expect(r.operation.gross).toBe(1000); expect(r.adjustments).toHaveLength(1);
  });
  it("unattributed adjustment goes to operation exactly once", () => {
    const a = { id: "adj", board_id: "b", target: "direct_expenses", amount: 10, reason: "Correção", attributed: false };
    const r = executiveSummary([project], perfs, [{ ...outside, outside: null, adjustments: [a, a] }]);
    expect(r.outside.direct_expenses).toBe(10); expect(r.operation.result).toBe(490);
  });
  it("zero revenue has no invented margin", () => {
    const r = executiveSummary([{ ...project, months: [month(0)] }], perfs, []);
    expect(r.operation.margin).toBeNull(); expect(r.operation.result).toBe(-400);
  });
  it("pro-bono keeps R$ 5.000 of personnel as investment without revenue, tax or real indirect allocation", () => {
    const proBonoMonth = { ...month(0), tax: 0, direct_expenses: 0, alloc_fixed: 0, alloc_operational: 0, alloc_admin: 0, team_cost: 5000 };
    const r = executiveSummary([{ ...project, proBono: true, months: [proBonoMonth] }], perfs, []);
    expect(r.projectsResult.gross).toBe(0);
    expect(r.projectsResult.totals.tax).toBe(0);
    expect(r.projectsResult.result).toBe(-5000);
    expect(r.operation.result).toBe(-5000);
    expect(r.operation.margin).toBeNull();
  });
  it("monthly chart equals period operation", () => {
    const r = executiveSummary([project], perfs, [outside]);
    expect(r.monthly[0].gross).toBe(r.operation.gross); expect(r.monthly[0].result).toBe(r.operation.result);
    expect(r.monthly[0].cost).toBe(590);
  });
  it("legacy closed outside values are not guessed", () => {
    const r = executiveSummary([project], perfs, [{ ...outside, closed: true, available: false, outside: null }]);
    expect(r.incompleteMonths).toEqual(["2026-01-01"]); expect(r.operation.gross).toBe(1000);
  });
  it("rejects duplicate project inputs instead of counting revenue twice", () => {
    expect(() => executiveSummary([project, project], perfs, [])).toThrow("DUPLICATE_PROJECT");
  });
  it("keeps signed cent residues instead of losing or double counting them", () => {
    const r = executiveSummary([project], perfs, [{ ...outside, outside: { gross: 0, tax: 0, team_cost: 0, direct_expenses: 0, allocated_expenses: -0.01 } }]);
    expect(r.outside.allocated_expenses).toBe(-0.01);
    expect(r.operation.result).toBe(500.01);
    expect(r.monthly[0].result).toBe(500.01);
  });
});