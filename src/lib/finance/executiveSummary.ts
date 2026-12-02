import { computeDre, type DreMonth } from "./dre";
import { computeFinance } from "./engine";
import { projectResult } from "./projectRollup";
import { reconcile, rollupByPerformance, type PerfInfo, type PerfProjectInput } from "./performanceRollup";

export interface OutsideAmounts {
  gross: number; tax: number; direct_expenses: number; team_cost: number; allocated_expenses: number;
  sources?: { id: string; kind: string; description: string; amount: number }[];
}
export interface OperationAdjustment {
  id: string; board_id: string; target: string; amount: number; reason: string; attributed: boolean;
}
export interface OperationMonth {
  competence: string; closed: boolean; available: boolean; outside: OutsideAmounts | null; adjustments: OperationAdjustment[];
}
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const zero = (): OutsideAmounts => ({ gross: 0, tax: 0, direct_expenses: 0, team_cost: 0, allocated_expenses: 0 });
const targets = new Set(["gross", "tax", "direct_expenses", "team_cost", "allocated_expenses"]);

/** Project months already include attributed closing adjustments. Never add those again. */
export function executiveSummary(projects: PerfProjectInput[], performances: PerfInfo[], outsideMonths: OperationMonth[]) {
  if (new Set(projects.map((p) => p.project_id)).size !== projects.length) throw new Error("DUPLICATE_PROJECT");
  const months = projects.flatMap((p) => p.months);
  const projectsResult = projectResult(months);
  const dre = computeDre(months as DreMonth[]);
  const groups = rollupByPerformance(projects, performances);
  const check = reconcile(groups, projects);
  const adjustmentIds = new Set<string>();
  const outside = zero();
  const adjustments: (OperationAdjustment & { competence: string })[] = [];
  const resolvedMonths = outsideMonths.map((m) => {
    const values = zero();
    for (const key of Object.keys(values) as (keyof Omit<OutsideAmounts, "sources">)[]) values[key] = cents(m.outside?.[key]) / 100;
    for (const a of m.adjustments ?? []) {
      if (adjustmentIds.has(a.id)) continue;
      adjustmentIds.add(a.id);
      adjustments.push({ ...a, competence: m.competence });
      if (!a.attributed && targets.has(a.target)) {
        const k = a.target as keyof Omit<OutsideAmounts, "sources">;
        values[k] = (cents(values[k]) + cents(a.amount)) / 100;
      }
    }
    for (const key of Object.keys(outside) as (keyof Omit<OutsideAmounts, "sources">)[]) outside[key] = (cents(outside[key]) + cents(values[key])) / 100;
    return { ...m, values };
  });
  const operation = computeFinance({
    gross: (cents(projectsResult.gross) + cents(outside.gross)) / 100,
    tax: (cents(projectsResult.tax) + cents(outside.tax)) / 100,
    teamCost: (cents(projectsResult.totals.teamCost) + cents(outside.team_cost)) / 100,
    directExpenses: (cents(projectsResult.totals.direct) + cents(projectsResult.totals.variable) + cents(outside.direct_expenses)) / 100,
    operationalAlloc: (cents(dre.values.indirect) + cents(outside.allocated_expenses)) / 100,
    marginTarget: projectsResult.totals.marginTarget,
  });
  const keys = [...new Set([...months.map((m) => m.competence.substring(0, 7)), ...outsideMonths.map((m) => m.competence.substring(0, 7))])].sort();
  const monthly = keys.map((key) => {
    const r = projectResult(months.filter((m) => m.competence.substring(0, 7) === key));
    const o = resolvedMonths.find((m) => m.competence.substring(0, 7) === key)?.values ?? zero();
    return { competence: key, gross: (cents(r.gross) + cents(o.gross)) / 100,
      cost: (cents(r.totalCost) + cents(r.tax) + cents(o.tax) + cents(o.direct_expenses) + cents(o.team_cost) + cents(o.allocated_expenses)) / 100,
      result: (cents(r.result) + cents(o.gross) - cents(o.tax) - cents(o.direct_expenses) - cents(o.team_cost) - cents(o.allocated_expenses)) / 100 };
  });
  return { projectsResult, dre, groups, check, outside, operation, monthly, adjustments,
    incompleteMonths: outsideMonths.filter((m) => !m.available).map((m) => m.competence),
    hasOutside: Object.values(outside).some((v) => v !== 0),
    sources: outsideMonths.flatMap((m) => (m.outside?.sources ?? []).map((s) => ({ ...s, competence: m.competence }))),
  };
}