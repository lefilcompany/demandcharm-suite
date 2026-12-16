/** Vigência de status do projeto (1.0-15), espelho de `_finance_project_active_days` e `set_project_status`. */
export type StatusChange = { status: "active" | "inactive"; effective: string }; // effective = YYYY-MM-DD

const ymd = (s: string) => s.substring(0, 10);

/**
 * Início financeiro do projeto, espelho de `_finance_project_start`: o mais antigo entre o cadastro,
 * o início do primeiro contrato e o início da vigência — contrato retroativo recebe custo desde o seu início.
 */
export function projectStart(createdOn: string, firstContractStart?: string | null, validityStart?: string | null): string {
  return [createdOn, firstContractStart, validityStart].filter((d): d is string => !!d).map(ymd).sort()[0];
}

/** Dias do mês (YYYY-MM) em que o projeto estava ativo; base do rateio dos custos gerais. */
export function activeDaysInMonth(month: string, createdOn: string, history: StatusChange[]): number {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const sorted = [...history].sort((a, b) => ymd(a.effective).localeCompare(ymd(b.effective)));
  let n = 0;
  for (let d = 1; d <= days; d++) {
    const day = `${month}-${String(d).padStart(2, "0")}`;
    if (ymd(createdOn) > day) continue;
    let st: string = "active";
    for (const h of sorted) if (ymd(h.effective) <= day) st = h.status;
    if (st === "active") n++;
  }
  return n;
}

export type EffectiveDateError = "EFFECTIVE_IN_FUTURE" | "PERIOD_CLOSED" | "EFFECTIVE_BEFORE_LAST_CHANGE" | null;

/** Mesma validação do servidor: hoje ou passado, fora de mês fechado e não antes da última mudança. */
export function validateEffectiveDate(date: string, today: string, lastClosedMonth: string | null, lastChange: string | null): EffectiveDateError {
  const d = ymd(date);
  if (d > ymd(today)) return "EFFECTIVE_IN_FUTURE";
  if (lastClosedMonth && d.substring(0, 7) <= lastClosedMonth.substring(0, 7)) return "PERIOD_CLOSED";
  if (lastChange && d < ymd(lastChange)) return "EFFECTIVE_BEFORE_LAST_CHANGE";
  return null;
}

/** Inativo só perde o rateio; receita e pessoal seguem (regra aprovada). */
export function inactiveEffects(activeDays: number) {
  return { receivesIndirect: activeDays > 0, keepsRevenue: true, keepsPersonnel: true };
}

export const EFFECTIVE_ERROR_TEXT: Record<Exclude<EffectiveDateError, null>, string> = {
  EFFECTIVE_IN_FUTURE: "A data não pode ser no futuro.",
  PERIOD_CLOSED: "Esse mês já foi fechado. Escolha uma data num mês aberto.",
  EFFECTIVE_BEFORE_LAST_CHANGE: "A data não pode ser anterior à última mudança de situação.",
};
