/** Regras puras do vínculo quadro ↔ projeto (datas, pendências e mensagens). */
export interface BoardLink { id: string; board_id: string; board_name: string; valid_from: string; valid_to: string | null; other_projects: string[] }
export interface BoardLinksInfo {
  can_manage: boolean; finance_enabled: boolean; has_staff: boolean; project_start: string; last_closed: string | null;
  links: BoardLink[]; boards: { id: string; name: string }[];
}
export interface PendingDemand {
  demand_id: string; title: string; board_id: string; board_name: string; hours: number;
  reason: "MULTIPLE_PROJECTS" | "NO_PROJECT"; candidates: { id: string; name: string }[];
}

const ym = (iso: string) => iso.substring(0, 7);
export const nextMonth = (month: string) => {
  const y = Number(month.substring(0, 4)), m = Number(month.substring(5, 7));
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/** Vínculo em vigor hoje (sem fim ou com fim ainda não passado). */
export const isOpenLink = (l: Pick<BoardLink, "valid_to">, todayISO: string) => !l.valid_to || l.valid_to.substring(0, 10) >= todayISO.substring(0, 10);

/** Mês sugerido: início do projeto, nunca dentro de mês fechado nem depois do mês atual. */
export function suggestedStart(projectStart: string, lastClosed: string | null, todayISO: string): string {
  let m = ym(projectStart);
  if (lastClosed && m <= ym(lastClosed)) m = nextMonth(ym(lastClosed));
  return m > ym(todayISO) ? ym(todayISO) : m;
}

export type LinkError = "PERIOD_CLOSED" | "ALREADY_LINKED" | "NO_BOARD" | null;
export function linkError(boardId: string, month: string, info: Pick<BoardLinksInfo, "last_closed" | "links">): LinkError {
  if (!boardId) return "NO_BOARD";
  if (info.last_closed && month <= ym(info.last_closed)) return "PERIOD_CLOSED";
  // Um vínculo encerrado ou que começa depois pode ser ajustado; só recusa quando o quadro já conta nesse mês.
  if (info.links.some((l) => l.board_id === boardId && !l.valid_to && ym(l.valid_from) <= month)) return "ALREADY_LINKED";
  return null;
}

/** Vínculo que começa depois do início do projeto: as horas anteriores não entram. */
export const startsAfterProject = (l: Pick<BoardLink, "valid_from">, projectStart: string, lastClosed: string | null, todayISO: string) =>
  ym(l.valid_from) > suggestedStart(projectStart, lastClosed, todayISO);

export type RestartError = "PERIOD_CLOSED" | "NOT_EARLIER" | "EMPTY" | null;
/** Alterar o início de um vínculo só antecipa: o mês novo precisa ser anterior ao atual e estar aberto. */
export function restartError(month: string, validFrom: string, lastClosed: string | null): RestartError {
  if (!month) return "EMPTY";
  if (lastClosed && month <= ym(lastClosed)) return "PERIOD_CLOSED";
  if (month >= ym(validFrom)) return "NOT_EARLIER";
  return null;
}

export type UnlinkError = "BEFORE_START" | "FUTURE" | "EMPTY" | null;
export function unlinkDateError(date: string, validFrom: string, todayISO: string): UnlinkError {
  if (!date) return "EMPTY";
  if (date < validFrom.substring(0, 10)) return "BEFORE_START";
  if (date > todayISO.substring(0, 10)) return "FUTURE";
  return null;
}

export const REASON_LABEL: Record<PendingDemand["reason"], string> = {
  MULTIPLE_PROJECTS: "Quadro em mais de um projeto",
  NO_PROJECT: "Nenhum projeto com financeiro ligado",
};

const MESSAGES: Record<string, string> = {
  FORBIDDEN: "Você não tem permissão para alterar os quadros deste projeto.",
  PERIOD_CLOSED: "Este mês já está fechado. Escolha um mês em aberto.",
  ALREADY_LINKED: "Este quadro já está vinculado ao projeto nesse período.",
  PROJECT_BOARD_OVERLAP: "Este quadro já está vinculado ao projeto nesse período.",
  INVALID_DATE: "A data precisa ficar entre o início do vínculo e hoje.",
  NOT_LINKED: "Este quadro não está mais vinculado ao projeto.",
  BOARD_NOT_LINKED: "O quadro desta demanda não está vinculado a esse projeto no mês.",
  INVALID_PROJECT: "O projeto escolhido está com o financeiro desligado.",
  BEFORE_START: "A data não pode ser anterior ao início do vínculo.",
  FUTURE: "A data não pode ser futura.",
  EMPTY: "Informe a data.",
  NOT_EARLIER: "Escolha um mês anterior ao início atual do vínculo.",
  NO_BOARD: "Escolha um quadro.",
};
/** Mensagem em português para um código de erro do banco ou da validação. */
export const boardLinkMessage = (raw: string | null | undefined) => {
  const code = Object.keys(MESSAGES).find((k) => String(raw ?? "").includes(k));
  return code ? MESSAGES[code] : "Não foi possível concluir. Tente de novo.";
};

/** Agrupa as demandas pendentes por quadro, somando as horas. */
export function groupPending(rows: PendingDemand[]) {
  const m = new Map<string, { board_id: string; board_name: string; hours: number; reason: PendingDemand["reason"]; candidates: PendingDemand["candidates"]; demands: PendingDemand[] }>();
  for (const r of rows) {
    const g = m.get(r.board_id) ?? { board_id: r.board_id, board_name: r.board_name, hours: 0, reason: r.reason, candidates: r.candidates, demands: [] };
    g.hours = Math.round((g.hours + (Number(r.hours) || 0)) * 100) / 100;
    g.demands.push(r);
    m.set(r.board_id, g);
  }
  return [...m.values()];
}
