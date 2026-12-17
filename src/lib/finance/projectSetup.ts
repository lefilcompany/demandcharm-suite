/** Lista de projetos do Painel Financeiro: destaques de contrato e de configuração pendente. Linhas vêm da RPC `get_team_projects_setup`. */
export const EXPIRING_DAYS = 60;
export const DIRECTORY_INITIAL_ROWS = 5;
export const DIRECTORY_LOAD_MORE_ROWS = 15;

/** Paginação progressiva da lista: 5 projetos inicialmente e mais 15 por clique. */
export function directoryPage<T>(rows: T[], visibleCount = DIRECTORY_INITIAL_ROWS) {
  const visibleRows = rows.slice(0, visibleCount);
  return {
    rows: visibleRows,
    remaining: rows.length - visibleRows.length,
    nextCount: visibleCount + DIRECTORY_LOAD_MORE_ROWS,
  };
}

export interface ProjectSetupRow {
  project_id: string; name: string; color: string | null; status: string; finance_enabled: boolean; is_pro_bono: boolean;
  performance_name: string | null; client_name: string | null; boards: number; staff: number;
  has_revenue: boolean; contract_end: string | null; can_open: boolean;
  /** Vigência do projeto (opcional). Ao passar do fim, o projeto é inativado sozinho (`expire_projects_by_validity`). */
  validity_start: string | null; validity_end: string | null; can_manage: boolean;
  /** Modelo de faturamento (16/12/2026): global = projeto sazonal com valor total; monthly = contrato mensal; mixed = os dois. */
  billing_model?: "global" | "monthly" | "mixed" | null; global_total?: number | null;
  monthly_reference?: number | null; monthly_reference_month?: string | null; client_kind?: string | null;
}

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Referência do faturamento na lista: valor global do sazonal e/ou o faturamento bruto mensal. Null quando nada foi lançado. */
export function billingReference(row: Pick<ProjectSetupRow, "billing_model" | "global_total" | "monthly_reference" | "is_pro_bono">): { label: string; value: string }[] | null {
  if (row.is_pro_bono || !row.billing_model) return null;
  const out: { label: string; value: string }[] = [];
  if (row.billing_model !== "monthly") out.push({ label: "Valor global", value: money(Number(row.global_total) || 0) });
  if (row.billing_model !== "global") out.push({ label: "Mensal", value: `${money(Number(row.monthly_reference) || 0)}/mês` });
  return out;
}

export type ContractState = "none" | "ok" | "expiring" | "expired";
export type SetupIssue = "finance_off" | "no_contract" | "no_staff";
export type DirectoryFilter = "all" | "expiring" | "expired" | "unconfigured" | "no_board";

export const ISSUE_LABEL: Record<SetupIssue, string> = {
  finance_off: "Financeiro desligado",
  no_contract: "Sem faturamento",
  no_staff: "Sem pessoas alocadas",
};

const utc = (iso: string) => { const [y, m, d] = iso.substring(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d); };

/** Dias corridos de hoje até o fim do contrato (0 = termina hoje, negativo = já terminou). */
export const daysUntil = (endISO: string, todayISO: string) => Math.round((utc(endISO) - utc(todayISO)) / 86400000);

/** Data que encerra o projeto: a vigência definida ou, sem ela, o último dia do contrato lançado. */
export const projectEnd = (row: Pick<ProjectSetupRow, "contract_end" | "validity_end">) => row.validity_end ?? row.contract_end;

/** Situação da vigência/contrato. Projeto inativo nunca é destacado: o fim dele já foi tratado ao inativar. */
export function contractState(row: Pick<ProjectSetupRow, "contract_end" | "validity_end" | "status">, todayISO: string, windowDays = EXPIRING_DAYS): ContractState {
  const end = projectEnd(row);
  if (!end) return "none";
  if (row.status === "inactive") return "ok";
  const d = daysUntil(end, todayISO);
  return d < 0 ? "expired" : d <= windowDays ? "expiring" : "ok";
}

/** O que falta para o projeto ter números no painel. Pró-bono não precisa de faturamento. */
export function setupIssues(row: Pick<ProjectSetupRow, "finance_enabled" | "has_revenue" | "is_pro_bono" | "staff"> & { status?: string }): SetupIssue[] {
  const out: SetupIssue[] = [];
  if (!row.finance_enabled) out.push("finance_off");
  if (!row.has_revenue && !row.is_pro_bono) out.push("no_contract");
  // Projeto encerrado pode ficar sem ninguém: as pessoas são retiradas do centro de custo.
  if (!(Number(row.staff) > 0) && row.status !== "inactive") out.push("no_staff");
  return out;
}

export function matchesFilter(row: ProjectSetupRow, filter: DirectoryFilter, todayISO: string, windowDays = EXPIRING_DAYS): boolean {
  if (filter === "all") return true;
  if (filter === "unconfigured") return setupIssues(row).length > 0;
  if (filter === "no_board") return !(Number(row.boards) > 0);
  return contractState(row, todayISO, windowDays) === filter;
}

export function directoryCounts(rows: ProjectSetupRow[], todayISO: string, windowDays = EXPIRING_DAYS): Record<DirectoryFilter, number> {
  const c = (f: DirectoryFilter) => rows.filter((r) => matchesFilter(r, f, todayISO, windowDays)).length;
  return { all: rows.length, expiring: c("expiring"), expired: c("expired"), unconfigured: c("unconfigured"), no_board: c("no_board") };
}

/** Quem precisa de atenção vem primeiro: vencido, a vencer (mais próximo antes), sem configuração e, por fim, o resto por nome. */
export function sortDirectory(rows: ProjectSetupRow[], todayISO: string, windowDays = EXPIRING_DAYS): ProjectSetupRow[] {
  const rank = (r: ProjectSetupRow) => {
    const s = contractState(r, todayISO, windowDays);
    return s === "expired" ? 0 : s === "expiring" ? 1 : setupIssues(r).length ? 2 : 3;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b)
    || (rank(a) <= 1 ? (projectEnd(a) ?? "").localeCompare(projectEnd(b) ?? "") : 0)
    || a.name.localeCompare(b.name, "pt-BR"));
}

export type ValidityError = "INVALID_RANGE" | null;
/** Mesma regra do servidor (`set_project_validity`): o fim não pode vir antes do início; os dois são opcionais. */
export function validateValidity(start: string | null, end: string | null): ValidityError {
  return start && end && end.substring(0, 10) < start.substring(0, 10) ? "INVALID_RANGE" : null;
}

/** Espelho de `expire_projects_by_validity`: inativa sozinho só o projeto ativo cuja vigência terminou antes de hoje. */
export function expiresAutomatically(row: Pick<ProjectSetupRow, "status" | "validity_end">, todayISO: string): boolean {
  return row.status !== "inactive" && !!row.validity_end && row.validity_end.substring(0, 10) < todayISO.substring(0, 10);
}
