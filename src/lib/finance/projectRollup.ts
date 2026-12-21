// Project x month rollup as returned by get_project_finance_overview; formulas come from engine.ts.
import { computeFinance, type FinanceResult } from "./engine";

export interface ProjectMonth {
  project_id: string;
  competence: string;
  period_status: string;
  board_ids: string[];
  tax_rate: number;
  variable_rate: number;
  margin_target: number;
  gross: number;
  tax: number;
  variable_costs: number;
  direct_expenses: number;
  alloc_fixed: number;
  alloc_operational: number;
  alloc_admin: number;
  /** Custos direcionados à performance; ausente em fechamentos anteriores à funcionalidade. */
  alloc_performance?: number | string | null;
  alloc_performance_details?: PerformanceAllocationDetail[] | null;
  performance_active_days?: number | null;
  team_cost: number;
  hours: number;
  hours_without_cost: number;
  people_without_cost: number;
  /** Situação do rateio no mês (demanda 07); ausente em fechamentos antigos. */
  alloc_status?: string | null;
  alloc_reason?: string | null;
  alloc_missing_types?: string[] | null;
  active_days?: number | null;
  days_in_month?: number | null;
  /** Presença dos dados (demanda 04): quantos lançamentos e pessoas existem; ausente em fechamentos antigos. */
  project_name?: string | null;
  revenue_entries?: number | null;
  direct_entries?: number | null;
  people_allocated?: number | null;
  is_pro_bono?: boolean | null;
  has_adjustments?: boolean;
  adjustments?: ProjectAdjustment[];
}

export interface PerformanceAllocationDetail {
  cost_id: string;
  cost_name: string;
  source_amount: number;
  performance_id: string;
  performance_name: string;
  performance_amount: number;
  project_id: string;
  project_name: string;
  days: number;
  total_days: number;
  amount: number;
  competence?: string;
}

export interface ProjectAdjustment {
  id: string; board_id: string; board_name: string | null; target: string; amount: number;
  reason: string; author: string | null; created_at: string;
}

const cents = (v: number) => Math.round(v * 100) / 100;

/**
 * Meta de margem de um conjunto de meses (um projeto em vários meses, uma performance, um cliente, a operação):
 * média das metas de cada mês ponderada pela receita líquida — Σ (meta × líquida) ÷ Σ líquida. Assim, bater a meta em
 * cada projeto equivale a bater a meta consolidada, e a ordem da lista nunca decide qual meta aparece.
 * Sem receita líquida positiva no período, vale a meta do mês mais recente.
 */
export function weightedMarginTarget(months: { gross: number | string; tax: number | string; margin_target: number | string }[], fallback = 0.4): number {
  let weight = 0, acc = 0;
  for (const m of months) {
    const net = Math.round(Number(m.gross ?? 0) * 100) - Math.round(Number(m.tax ?? 0) * 100);
    if (net > 0) { weight += net; acc += net * Number(m.margin_target); }
  }
  if (weight > 0) return Math.round((acc / weight) * 1e6) / 1e6;
  return months.length ? Number(months[months.length - 1].margin_target) : fallback;
}

/** Sum months (cent-exact) into one input set; target = net-revenue-weighted target of the months. */
export function sumMonths(months: ProjectMonth[]) {
  const s = (k: keyof ProjectMonth) => cents(months.reduce((a, m) => a + Math.round(Number(m[k] ?? 0) * 100), 0) / 100);
  return {
    gross: s("gross"), tax: s("tax"), variable: s("variable_costs"), direct: s("direct_expenses"),
    fixed: s("alloc_fixed"), operational: s("alloc_operational"), admin: s("alloc_admin"), performance: s("alloc_performance"),
    teamCost: s("team_cost"), hours: s("hours"), hoursWithoutCost: s("hours_without_cost"),
    marginTarget: weightedMarginTarget(months),
  };
}

/** Variable costs (% of revenue) are treated as direct expenses in the shared engine. */
export function projectResult(months: ProjectMonth[], opts?: { proBono?: boolean }): FinanceResult & { totals: ReturnType<typeof sumMonths> } {
  const t = sumMonths(months);
  const r = computeFinance({
    gross: t.gross, tax: t.tax, teamCost: t.teamCost, directExpenses: cents(t.direct + t.variable),
    fixedAlloc: t.fixed, operationalAlloc: t.operational, adminAlloc: t.admin, performanceAlloc: t.performance, marginTarget: t.marginTarget, proBono: opts?.proBono,
  });
  return { ...r, totals: t };
}

/**
 * Para onde vai o faturamento: impostos, equipe, diretas + variáveis, rateio indireto (custos gerais + custos por
 * performance) e resultado. As fatias somam o faturamento sempre que o resultado é positivo — o cartão de
 * "Por projeto" e a DRE mostram o mesmo rateio.
 */
export function revenueComposition(r: ReturnType<typeof projectResult>) {
  const t = r.totals;
  const c = (v: number) => Math.round(v * 100);
  return {
    taxes: Math.max(0, c(t.gross) - c(r.netRevenue)) / 100,
    team: t.teamCost,
    direct: (c(t.direct) + c(t.variable)) / 100,
    indirect: (c(t.fixed) + c(t.operational) + c(t.admin) + c(t.performance)) / 100,
    result: Math.max(0, r.result),
  };
}

/** Settings in effect for a month: the latest row whose valid_from <= month. */
export function settingsFor<T extends { valid_from: string }>(rows: T[], month: string): T | null {
  const m = `${month.substring(0, 7)}-01`;
  return [...rows].filter((r) => r.valid_from.substring(0, 10) <= m).sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0] ?? null;
}
