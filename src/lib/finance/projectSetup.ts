/** Lista de projetos do Painel Financeiro: destaques de contrato e de configuração pendente. Linhas vêm da RPC `get_team_projects_setup`. */
export const EXPIRING_DAYS = 60;

export interface ProjectSetupRow {
  project_id: string; name: string; color: string | null; status: string; finance_enabled: boolean; is_pro_bono: boolean;
  performance_name: string | null; client_name: string | null; boards: number; staff: number;
  has_revenue: boolean; contract_end: string | null; can_open: boolean;
}

export type ContractState = "none" | "ok" | "expiring" | "expired";
export type SetupIssue = "finance_off" | "no_contract" | "no_staff";
export type DirectoryFilter = "all" | "expiring" | "expired" | "unconfigured";

export const ISSUE_LABEL: Record<SetupIssue, string> = {
  finance_off: "Financeiro desligado",
  no_contract: "Sem faturamento",
  no_staff: "Sem pessoas alocadas",
};

const utc = (iso: string) => { const [y, m, d] = iso.substring(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d); };

/** Dias corridos de hoje até o fim do contrato (0 = termina hoje, negativo = já terminou). */
export const daysUntil = (endISO: string, todayISO: string) => Math.round((utc(endISO) - utc(todayISO)) / 86400000);

/** Situação do último contrato. Projeto inativo nunca é destacado: o contrato dele já foi tratado ao inativar. */
export function contractState(row: Pick<ProjectSetupRow, "contract_end" | "status">, todayISO: string, windowDays = EXPIRING_DAYS): ContractState {
  if (!row.contract_end) return "none";
  if (row.status === "inactive") return "ok";
  const d = daysUntil(row.contract_end, todayISO);
  return d < 0 ? "expired" : d <= windowDays ? "expiring" : "ok";
}

/** O que falta para o projeto ter números no painel. Pró-bono não precisa de faturamento. */
export function setupIssues(row: Pick<ProjectSetupRow, "finance_enabled" | "has_revenue" | "is_pro_bono" | "staff">): SetupIssue[] {
  const out: SetupIssue[] = [];
  if (!row.finance_enabled) out.push("finance_off");
  if (!row.has_revenue && !row.is_pro_bono) out.push("no_contract");
  if (!(Number(row.staff) > 0)) out.push("no_staff");
  return out;
}

export function matchesFilter(row: ProjectSetupRow, filter: DirectoryFilter, todayISO: string, windowDays = EXPIRING_DAYS): boolean {
  if (filter === "all") return true;
  if (filter === "unconfigured") return setupIssues(row).length > 0;
  return contractState(row, todayISO, windowDays) === filter;
}

export function directoryCounts(rows: ProjectSetupRow[], todayISO: string, windowDays = EXPIRING_DAYS): Record<DirectoryFilter, number> {
  const c = (f: DirectoryFilter) => rows.filter((r) => matchesFilter(r, f, todayISO, windowDays)).length;
  return { all: rows.length, expiring: c("expiring"), expired: c("expired"), unconfigured: c("unconfigured") };
}

/** Quem precisa de atenção vem primeiro: vencido, a vencer (mais próximo antes), sem configuração e, por fim, o resto por nome. */
export function sortDirectory(rows: ProjectSetupRow[], todayISO: string, windowDays = EXPIRING_DAYS): ProjectSetupRow[] {
  const rank = (r: ProjectSetupRow) => {
    const s = contractState(r, todayISO, windowDays);
    return s === "expired" ? 0 : s === "expiring" ? 1 : setupIssues(r).length ? 2 : 3;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b)
    || (rank(a) <= 1 ? (a.contract_end ?? "").localeCompare(b.contract_end ?? "") : 0)
    || a.name.localeCompare(b.name, "pt-BR"));
}
