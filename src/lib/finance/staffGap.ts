// Pessoal incompleto (demanda 11): meses em que há pessoa alocada no projeto sem custo em vigor (`people_without_cost`
// de `_finance_project_month_live`). O custo dela entra como zero, então o resultado precisa ser sinalizado, nunca estimado.
import { formatMonthList } from "./allocStatus";

export interface StaffGapInput { competence: string; people_without_cost?: number | string | null }

/** Distinct `YYYY-MM` months with at least one allocated person without a cost in force. */
export function staffGapMonths(months: StaffGapInput[]): string[] {
  return [...new Set(months.filter((m) => Number(m.people_without_cost ?? 0) > 0).map((m) => m.competence.substring(0, 7)))].sort();
}

export function staffGapBadge(months: StaffGapInput[]): string | null {
  const n = staffGapMonths(months).length;
  return n ? `pessoal incompleto em ${n} ${n === 1 ? "mês" : "meses"}` : null;
}

export function staffGapText(months: StaffGapInput[]): string | null {
  const list = staffGapMonths(months);
  return list.length ? formatMonthList(list) : null;
}
