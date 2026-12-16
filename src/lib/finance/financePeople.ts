/** Quem aparece como pessoa no Painel Financeiro e a saída de pessoas de projetos encerrados. */

/** Externos do cliente (ex.: solicitantes do cliente) ficam fora do financeiro; continuam na equipe e nos quadros. Espelha `get_finance_people`. */
export const showsInFinance = (memberKind: string | null | undefined) => (memberKind ?? "internal") !== "client_external";

/** Vínculo efetivo no mês: o perfil financeiro vigente tem prioridade; sem ele, vale o tipo de membro da equipe. Espelha `_finance_member_kind`. */
export const effectiveMemberKind = (memberKind: string | null | undefined, financeProfileKind?: string | null) =>
  financeProfileKind ?? memberKind ?? null;

/**
 * Quem entra no custo de pessoal de um projeto: o vínculo efetivo precisa ser interno.
 * O papel na equipe (inclusive "solicitante") não importa — externo é definido só pelo tipo. Espelha `_finance_project_staffing`.
 */
export const countsInProjectCost = (memberKind: string | null | undefined, financeProfileKind?: string | null) =>
  effectiveMemberKind(memberKind, financeProfileKind) === "internal";

/** Só projeto inativo (encerrado) permite retirar pessoas com data de saída; espelha `finance_remove_project_member`. */
export const canRemoveFromProject = (status: string | null | undefined, canManage: boolean) => canManage && status === "inactive";

export type ExitDateError = "REQUIRED" | "FUTURE" | null;
/** A saída não pode ficar no futuro. Datas no formato AAAA-MM-DD. */
export function exitDateError(leftOn: string, todayISO: string): ExitDateError {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(leftOn)) return "REQUIRED";
  return leftOn > todayISO.substring(0, 10) ? "FUTURE" : null;
}

/** O custo da pessoa conta no projeto até o mês da saída, inclusive (mês no formato AAAA-MM). Espelha `_finance_project_staffing`. */
export const countsInMonth = (leftOn: string, month: string) => month.substring(0, 7) <= leftOn.substring(0, 7);

export const brDate = (iso: string) => { const [y, m, d] = iso.substring(0, 10).split("-"); return `${d}/${m}/${y}`; };
