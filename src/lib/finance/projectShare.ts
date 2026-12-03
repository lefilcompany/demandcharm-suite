/**
 * Mirror of `_finance_team_cost_share`: each team cost is split across the eligible projects of the month
 * (finance project, not pro-bono) proportionally to the days each was active; cent residue goes to the largest
 * share so the parts always add up to the source cost; with no eligible project the cost stays "unallocated".
 */
export type TeamCostType = "fixa" | "operacional" | "administrativa";
export const TEAM_COST_TYPES: TeamCostType[] = ["fixa", "operacional", "administrativa"];
export const TEAM_COST_LABEL: Record<TeamCostType, string> = { fixa: "Custo fixo", operacional: "Custo operacional", administrativa: "Custo administrativo" };
export const TEAM_COST_HINT: Record<TeamCostType, string> = {
  fixa: "Aluguel, internet, energia, contas fixas.",
  operacional: "Ferramentas, softwares e insumos da operação.",
  administrativa: "Contabilidade, jurídico, administrativo (sem imposto de NF).",
};

const cents = (v: number) => Math.round(v * 100) / 100;

export function shareAmount(total: number, activeProjects: number): number {
  if (!activeProjects || activeProjects <= 0) return 0;
  return cents(total / activeProjects);
}

export interface ShareProject { id: string; name: string; days: number; proBono?: boolean }
export interface ShareResult { parts: { id: string; name: string; days: number; amount: number }[]; distributed: number; unallocated: number }

/** Split one cost by active days; pro-bono and zero-day projects get nothing. */
export function splitByDays(total: number, projects: ShareProject[]): ShareResult {
  const elig = projects.filter((p) => !p.proBono && p.days > 0);
  const base = elig.reduce((s, p) => s + p.days, 0);
  if (base === 0) return { parts: [], distributed: 0, unallocated: cents(total) };
  const parts = elig.map((p) => ({ id: p.id, name: p.name, days: p.days, amount: cents((total * p.days) / base) }));
  const largest = [...parts].sort((a, b) => b.days - a.days || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))[0];
  largest.amount = cents(largest.amount + cents(total) - cents(parts.reduce((s, p) => s + p.amount, 0)));
  return { parts, distributed: cents(parts.reduce((s, p) => s + p.amount, 0)), unallocated: 0 };
}

export function shareAll(costs: Record<TeamCostType, number>, activeProjects: number) {
  const parts = TEAM_COST_TYPES.map((t) => ({ type: t, total: costs[t] ?? 0, perProject: shareAmount(costs[t] ?? 0, activeProjects) }));
  return { parts, totalPerProject: cents(parts.reduce((s, p) => s + p.perProject, 0)) };
}

export type CostVersion = { validFrom: string; amount: number };
/** Mirror of RPC `finance_convert_shared_expense` (1.0-17): a one-month legacy shared
 * expense becomes a team cost only in its month — a version at the month (in force + amount)
 * and, unless one exists, a version next month restoring the previous value. */
export function convertSharedExpense(versions: CostVersion[], month: string, amount: number): CostVersion[] {
  const m = `${month.substring(0, 7)}-01`;
  const d = new Date(`${m}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1);
  const next = d.toISOString().substring(0, 10);
  const inForce = (at: string) => [...versions].filter((v) => v.validFrom <= at).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]?.amount ?? 0;
  const cur = inForce(m); const after = inForce(next);
  const out = versions.filter((v) => v.validFrom !== m);
  out.push({ validFrom: m, amount: Math.round((cur + amount) * 100) / 100 });
  if (!versions.some((v) => v.validFrom === next)) out.push({ validFrom: next, amount: after });
  return out.sort((a, b) => a.validFrom.localeCompare(b.validFrom));
}
