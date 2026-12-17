// Investimento pró-bono (1.0-16): custos diretos + rateio aplicável (parte hipotética dos custos gerais,
// calculada só nesta visão — os outros projetos não mudam). Receita nunca entra.
import type { ProjectMonth } from "./projectRollup";
import { budgetUsage, type BudgetUsage } from "./proBono";
import { NO_PERFORMANCE, type PerfInfo } from "./performanceRollup";

type M = ProjectMonth & { team_cost_dedicated?: number | null };
export interface ProBonoProjectInput {
  project_id: string; name: string; performance_id: string | null; months: M[];
  applicable: Record<string, number>; // competence YYYY-MM → rateio aplicável
  budget: number | null; reason: string | null; source: string | null;
}
export interface ProBonoTotals { dedicated: number; shared: number; otherDirect: number; performance: number; applicable: number; investment: number }

const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const r = (cents: number) => cents / 100;

export function projectTotals(p: ProBonoProjectInput): ProBonoTotals {
  let ded = 0, team = 0, other = 0, performance = 0, app = 0;
  for (const m of p.months) {
    ded += c(m.team_cost_dedicated); team += c(m.team_cost);
    other += c(m.direct_expenses) + c(m.variable_costs);
    performance += c(m.alloc_performance);
    app += c(p.applicable[m.competence.substring(0, 7)]);
  }
  return { dedicated: r(ded), shared: r(team - ded), otherDirect: r(other), performance: r(performance), applicable: r(app), investment: r(team + other + performance + app) };
}

const add = (a: ProBonoTotals, b: ProBonoTotals): ProBonoTotals => ({
  dedicated: r(c(a.dedicated) + c(b.dedicated)), shared: r(c(a.shared) + c(b.shared)), otherDirect: r(c(a.otherDirect) + c(b.otherDirect)),
  performance: r(c(a.performance) + c(b.performance)), applicable: r(c(a.applicable) + c(b.applicable)), investment: r(c(a.investment) + c(b.investment)),
});
export const ZERO: ProBonoTotals = { dedicated: 0, shared: 0, otherDirect: 0, performance: 0, applicable: 0, investment: 0 };

export function rollupProBono(projects: ProBonoProjectInput[], perfs: PerfInfo[]) {
  const rows = projects.map((p) => {
    const t = projectTotals(p);
    return { ...p, totals: t, usage: budgetUsage(t.investment, p.budget) as BudgetUsage };
  });
  const known = new Set(perfs.map((p) => p.id));
  const key = (p: ProBonoProjectInput) => (p.performance_id && known.has(p.performance_id) ? p.performance_id : NO_PERFORMANCE);
  const groups = [...perfs.map((p) => ({ id: p.id, name: p.name, color: p.color })), { id: NO_PERFORMANCE, name: "Sem performance", color: "" }]
    .map((g) => {
      const list = rows.filter((p) => key(p) === g.id);
      return { ...g, projects: list, totals: list.reduce((a, p) => add(a, p.totals), ZERO) };
    })
    .filter((g) => g.projects.length > 0);
  const total = rows.reduce((a, p) => add(a, p.totals), ZERO);
  const budget = r(rows.reduce((a, p) => a + c(p.budget ?? 0), 0));
  return { rows, groups, total, budget, balance: r(c(budget) - c(total.investment)) };
}

/** Investimento mês a mês e acumulado (todas as competências do período, em ordem). */
export function cumulative(projects: ProBonoProjectInput[], months: string[]) {
  let acc = 0;
  return months.map((month) => {
    let v = 0;
    for (const p of projects) {
      const m = p.months.find((x) => x.competence.substring(0, 7) === month);
      if (m) v += c(m.team_cost) + c(m.direct_expenses) + c(m.variable_costs) + c(m.alloc_performance);
      v += c(p.applicable[month]);
    }
    acc += v;
    return { month, value: r(v), cumulative: r(acc) };
  });
}
