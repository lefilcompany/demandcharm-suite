// Pró-bono (1.0-10): sem receita comercial, custos e horas mantidos; verba de marketing só para comparação.
export type RevenueAlert = null | "Faturamento não configurado";

/** Pró-bono never gets a missing-revenue alert; a commercial project with cost and no revenue does. */
export function revenueAlert(p: { proBono?: boolean | null; gross: number }): RevenueAlert {
  if (p.proBono) return null;
  return p.gross <= 0 ? "Faturamento não configurado" : null;
}

export interface BudgetUsage { budget: number | null; cost: number; used: number | null; balance: number | null; over: boolean }

/** Custo × verba de marketing. Sem verba informada → percentuais indisponíveis. */
export function budgetUsage(cost: number, budget: number | null | undefined): BudgetUsage {
  const c = Math.max(0, Math.round(cost * 100) / 100);
  if (budget == null || !Number.isFinite(budget) || budget <= 0) return { budget: budget ?? null, cost: c, used: null, balance: null, over: false };
  const balance = Math.round((budget - c) * 100) / 100;
  return { budget, cost: c, used: c / budget, balance, over: balance < 0 };
}
