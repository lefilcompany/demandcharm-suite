import { computeFinance, minimumPrice, type FinanceResult } from "./engine";

// Pricing simulator (1.0-13). One pure function; every cost enters exactly once:
// personnel (team_cost) · other direct costs (tech/third/other) · indirect share (shared_costs)
// · taxes and variable costs as % of the price actually charged (after discount).
export interface ScenarioInputs {
  /** list price, before discount */
  gross: number;
  /** 0..<1, applied to the list price */
  discount_pct: number;
  tax_rate: number;
  variable_rate: number;
  margin_target: number;
  team_cost: number;
  planned_hours: number;
  direct_tech: number;
  direct_third: number;
  direct_other: number;
  /** legacy total of direct costs; kept = tech + third + other */
  direct_expenses: number;
  shared_costs: number;
}

export interface Scenario extends ScenarioInputs {
  id: string;
  team_id: string;
  board_id: string;
  name: string;
  client_label: string;
  competence: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export const MAX_COMPARISON = 3;

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Other direct costs (no personnel). Legacy rows without categories fall back to direct_expenses. */
export function otherDirectCosts(i: Pick<ScenarioInputs, "direct_tech" | "direct_third" | "direct_other" | "direct_expenses">): number {
  const cats = n(i.direct_tech) + n(i.direct_third) + n(i.direct_other);
  return cats > 0 ? cats : n(i.direct_expenses);
}

export interface SimulationResult extends FinanceResult {
  listPrice: number;
  discount: number;
  /** price actually charged = list × (1 − discount) */
  price: number;
  variableCost: number;
  otherDirect: number;
  /** personnel + other direct + variable */
  directCosts: number;
  indirect: number;
  /** personnel + other direct + indirect (R$ costs that don't scale with price) */
  fixedCost: number;
  /** price that reaches the margin target on net revenue; null when not viable */
  minimum: number | null;
  /** list price so that the team's max discount still lands on the minimum */
  listForMaxDiscount: number | null;
  /** largest discount on the list price that still reaches the minimum; null when unknown */
  discountRoom: number | null;
  belowMinimum: boolean;
  overMaxDiscount: boolean;
}

export function simulatePricing(i: ScenarioInputs, maxDiscount = 0): SimulationResult {
  const listPrice = n(i.gross);
  const d = Math.min(Math.max(n(i.discount_pct), 0), 0.9999);
  const price = listPrice * (1 - d);
  const discount = listPrice - price;
  const variableCost = price * n(i.variable_rate);
  const otherDirect = otherDirectCosts(i);
  const indirect = n(i.shared_costs);
  const fixedCost = n(i.team_cost) + otherDirect + indirect;
  const fin = computeFinance({ gross: price, tax: price * n(i.tax_rate), teamCost: n(i.team_cost),
    directExpenses: otherDirect + variableCost, operationalAlloc: indirect, marginTarget: n(i.margin_target) });
  const minimum = minimumPrice(fixedCost, n(i.tax_rate), n(i.variable_rate), n(i.margin_target));
  const listForMaxDiscount = minimum === null ? null : maxDiscount > 0 && maxDiscount < 1 ? minimum / (1 - maxDiscount) : minimum;
  const discountRoom = minimum === null || listPrice <= 0 ? null : Math.max(0, 1 - minimum / listPrice);
  return { ...fin, listPrice, discount, price, variableCost, otherDirect, directCosts: n(i.team_cost) + otherDirect + variableCost,
    indirect, fixedCost, minimum, listForMaxDiscount, discountRoom,
    belowMinimum: minimum !== null && price > 0 && price + 0.005 < minimum,
    overMaxDiscount: maxDiscount > 0 && d > maxDiscount + 1e-9 };
}

export type TeamCostRow = { cost_type: string; monthly_amount: number; valid_from: string };

/** Suggested indirect share for a new project: team costs in force in the month ÷ (active non-pro-bono projects + 1). */
export function suggestIndirectShare(rows: TeamCostRow[], month: string, activeProjects: number): number {
  const m = month.substring(0, 10);
  const latest = new Map<string, TeamCostRow>();
  for (const r of rows) {
    if (r.valid_from.substring(0, 10) > m) continue;
    const cur = latest.get(r.cost_type);
    if (!cur || r.valid_from > cur.valid_from) latest.set(r.cost_type, r);
  }
  const total = [...latest.values()].reduce((s, r) => s + n(r.monthly_amount), 0);
  return Math.round((total / (Math.max(0, activeProjects) + 1)) * 100) / 100;
}

export function validScenario(i: ScenarioInputs): boolean {
  return [i.gross, i.team_cost, i.direct_tech, i.direct_third, i.direct_other, i.shared_costs].map((v) => Number(v ?? 0)).every((v) => Number.isFinite(v) && v >= 0 && v < 1e12)
    && Number.isFinite(i.planned_hours) && i.planned_hours >= 0 && i.planned_hours < 1e9
    && [i.tax_rate, i.variable_rate, i.margin_target].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
    && n(i.discount_pct) >= 0 && n(i.discount_pct) < 1;
}

export function toggleComparison(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((v) => v !== id) : ids.length < MAX_COMPARISON ? [...ids, id] : ids;
}

// User-provided spreadsheet cells must not be interpreted as formulas.
export function scenarioCsv(scenarios: (Scenario & { board_name?: string })[]): string {
  const cell = (v: string | number) => typeof v === "number" ? v.toFixed(2).replace(".", ",")
    : `"${(/^[=+@\-\t\r]/.test(v) ? "'" + v : v).replace(/"/g, '""')}"`;
  const head = ["Cenário", "Cliente", "Quadro", "Competência", "Preço de tabela", "Desconto %", "Preço final", "Impostos %", "Variáveis %", "Meta %", "Horas", "Pessoal", "Tecnologia", "Terceiros", "Outros diretos", "Rateio indireto", "Receita líquida", "Resultado direto", "Margem direta %", "Resultado gerencial", "Margem gerencial %", "Preço mínimo"];
  return "\ufeff" + [head.map(cell).join(";"), ...scenarios.map((s) => {
    const r = simulatePricing(s);
    return [s.name, s.client_label, s.board_name ?? "", s.competence.substring(0, 7), r.listPrice, n(s.discount_pct) * 100, r.price, s.tax_rate * 100,
      s.variable_rate * 100, s.margin_target * 100, s.planned_hours, s.team_cost, n(s.direct_tech), n(s.direct_third), r.otherDirect - n(s.direct_tech) - n(s.direct_third), r.indirect,
      r.netRevenue, r.directResult, r.directMargin === null ? "" : r.directMargin * 100, r.result, r.margin === null ? "" : r.margin * 100, r.minimum ?? ""].map(cell).join(";");
  })].join("\n");
}

export type InfeasibleReason = "full_discount" | "margin_ge_100" | "rates_consume_revenue" | "no_costs";

/** Why the scenario has no meaningful minimum price / proposal; null when fine. */
export function infeasibleReason(i: ScenarioInputs): InfeasibleReason | null {
  if (n(i.discount_pct) >= 1) return "full_discount";
  if (n(i.margin_target) >= 1) return "margin_ge_100";
  if ((1 - n(i.tax_rate)) * (1 - n(i.margin_target)) - n(i.variable_rate) <= 0) return "rates_consume_revenue";
  if (n(i.team_cost) + otherDirectCosts(i) + n(i.shared_costs) <= 0) return "no_costs";
  return null;
}

export const INFEASIBLE_LABEL: Record<InfeasibleReason, string> = {
  full_discount: "Desconto de 100%: não sobra preço para cobrir custos.",
  margin_ge_100: "Meta de margem de 100% ou mais é impossível: a margem é uma parte da receita líquida.",
  rates_consume_revenue: "Impostos, custos variáveis e meta consomem toda a receita. Não há preço mínimo viável com essas premissas.",
  no_costs: "Nenhum custo informado: o preço mínimo de R$ 0 não significa nada. Informe pessoal, custos diretos ou rateio.",
};

/** Effect of the discount vs. charging the list price: only taxes and variables move with the price. */
export function discountEffect(i: ScenarioInputs) {
  const a = simulatePricing({ ...i, discount_pct: 0 });
  const b = simulatePricing(i);
  const r = (v: number) => Math.round(v * 100) / 100;
  return {
    revenue: r(b.price - a.price), tax: r(b.tax - a.tax), variable: r(b.variableCost - a.variableCost),
    result: r(b.result - a.result),
    marginPp: a.margin != null && b.margin != null ? (b.margin - a.margin) * 100 : null,
  };
}
