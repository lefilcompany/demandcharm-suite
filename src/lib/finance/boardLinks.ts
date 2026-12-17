/** Regras puras do vínculo quadro ↔ projeto (histórico, pendências e mensagens). */
export interface BoardLink {
  id: string; board_id: string; board_name: string; valid_from: string; valid_to: string | null; other_projects: string[];
  /** Histórico que o vínculo traz: o vínculo vale para o quadro inteiro, sem mês de início. */
  demands?: number; entries?: number; first_entry?: string | null; last_entry?: string | null; board_created?: string;
}
export interface BoardLinksInfo {
  can_manage: boolean; finance_enabled: boolean; has_staff: boolean; project_start: string; last_closed: string | null;
  links: BoardLink[]; boards: { id: string; name: string }[];
}
export interface PendingDemand {
  demand_id: string; title: string; board_id: string; board_name: string; hours: number;
  reason: "MULTIPLE_PROJECTS" | "NO_PROJECT"; candidates: { id: string; name: string }[];
  /** Meses com horas aguardando destino (a escolha vale para a demanda inteira). */
  months?: number; first_month?: string; last_month?: string;
}

const mmyy = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;

/** Vínculo em vigor hoje (sem fim ou com fim ainda não passado). Desvincular remove o vínculo, então o fim só existe em dados antigos. */
export const isOpenLink = (l: Pick<BoardLink, "valid_to">, todayISO: string) => !l.valid_to || l.valid_to.substring(0, 10) >= todayISO.substring(0, 10);

export type LinkError = "ALREADY_LINKED" | "NO_BOARD" | null;
/** Vincular não pede mês: só recusa quadro não escolhido ou já vinculado a este projeto. */
export function linkError(boardId: string, info: Pick<BoardLinksInfo, "links">): LinkError {
  if (!boardId) return "NO_BOARD";
  if (info.links.some((l) => l.board_id === boardId && !l.valid_to)) return "ALREADY_LINKED";
  return null;
}

/** O que o vínculo traz para o projeto: sempre o histórico inteiro do quadro. */
export function linkHistoryText(l: Pick<BoardLink, "demands" | "entries" | "first_entry">): string {
  const entries = Number(l.entries) || 0;
  if (entries === 0) return l.demands ? `Histórico completo · ${l.demands} demanda(s), nenhuma hora registrada ainda` : "Histórico completo · quadro sem demandas";
  const since = l.first_entry ? ` desde ${mmyy(l.first_entry)}` : "";
  return `Histórico completo · ${entries} apontamento(s)${since}`;
}

/** Período das horas pendentes de uma demanda, ex.: "03/2026 a 11/2026". */
export function pendingPeriod(d: Pick<PendingDemand, "first_month" | "last_month">): string {
  if (!d.first_month) return "";
  const a = mmyy(d.first_month), b = d.last_month ? mmyy(d.last_month) : a;
  return a === b ? a : `${a} a ${b}`;
}

export const REASON_LABEL: Record<PendingDemand["reason"], string> = {
  MULTIPLE_PROJECTS: "Quadro em mais de um projeto",
  NO_PROJECT: "Sem projeto definido",
};

const MESSAGES: Record<string, string> = {
  FORBIDDEN_SOURCE: "Você não tem permissão no projeto em que estas demandas estão hoje.",
  MIXED_BOARDS: "Escolha demandas de um único quadro.",
  NO_DEMANDS: "Escolha ao menos uma demanda.",
  FORBIDDEN: "Você não tem permissão para alterar os quadros deste projeto.",
  PERIOD_CLOSED: "Este mês já está fechado e não pode ser alterado.",
  ALREADY_LINKED: "Este quadro já está vinculado ao projeto.",
  PROJECT_BOARD_OVERLAP: "Este quadro já está vinculado ao projeto.",
  NOT_LINKED: "Este quadro não está mais vinculado ao projeto.",
  BOARD_NOT_LINKED: "O quadro desta demanda não está vinculado a esse projeto.",
  INVALID_PROJECT: "O projeto escolhido não pertence a esta equipe.",
  INVALID_BOARD: "O quadro escolhido não pertence a esta equipe.",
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
    const g = m.get(r.board_id) ?? { board_id: r.board_id, board_name: r.board_name, hours: 0, reason: r.reason, candidates: [], demands: [] };
    g.hours = Math.round((g.hours + (Number(r.hours) || 0)) * 100) / 100;
    for (const c of r.candidates) if (!g.candidates.some((x) => x.id === c.id)) g.candidates.push(c);
    if (r.reason === "MULTIPLE_PROJECTS") g.reason = r.reason;
    g.demands.push(r);
    m.set(r.board_id, g);
  }
  return [...m.values()].map((g) => ({ ...g, candidates: [...g.candidates].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")) }));
}
