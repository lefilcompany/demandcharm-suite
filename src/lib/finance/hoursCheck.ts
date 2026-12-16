/**
 * Conferência das horas de um projeto (demanda 03 da reunião de 16/12/2026): do que foi registrado nas
 * demandas até o que entrou no projeto, com o que precisa de correção na origem. Nada aqui inventa ou
 * corrige horas — só mostra de onde cada número vem. Espelha os campos de `get_project_hours_diagnostics`.
 */
export type IssueType = "running" | "future_end" | "long" | "invalid_start" | "zero";

export interface HoursIssue {
  type: IssueType; entry_id: string; demand_id: string; title: string; board_name: string; user_name: string;
  started_at: string; ended_at: string | null; raw_hours: number; counted_hours: number;
}
export interface HoursTotals {
  demands: number; demands_with_hours: number; entries: number; first_entry: string | null; last_entry: string | null;
  raw_hours: number; counted_hours: number; capped_hours: number; overlap_hours: number;
  project_hours: number; pending_hours: number; other_hours: number;
}
export interface HoursBoard {
  board_id: string; name: string; linked: boolean; other_projects: string[]; demands: number; demands_with_hours: number;
  entries: number; first_entry: string | null; counted_hours: number; project_hours: number; pending_hours: number;
}
export interface HoursMonth { competence: string; raw_hours: number; counted_hours: number; project_hours: number; pending_hours: number }
export interface HoursDiagnostics {
  can_manage: boolean; totals: HoursTotals; months: HoursMonth[]; boards: HoursBoard[];
  issue_counts: Partial<Record<IssueType, number>>; issues: HoursIssue[];
  without_hours: { count: number; sample: { demand_id: string; title: string; board_name: string; created_at: string }[] };
}

const n = (v: unknown) => Number(v) || 0;

export const ISSUE_ORDER: IssueType[] = ["running", "future_end", "long", "invalid_start", "zero"];
export const ISSUE_LABEL: Record<IssueType, { tag: string; one: string; many: string; hint: string }> = {
  running: { tag: "Timer ligado", one: "timer ligado há mais de 16 h", many: "timers ligados há mais de 16 h",
    hint: "Continua contando até 16 h por dia enquanto não for parado. Pare o timer na demanda." },
  future_end: { tag: "Fim no futuro", one: "apontamento com fim no futuro", many: "apontamentos com fim no futuro",
    hint: "Conta só até hoje, como um timer ligado. Corrija a data de fim na demanda." },
  long: { tag: "Mais de 16 h seguidas", one: "apontamento com mais de 16 h seguidas", many: "apontamentos com mais de 16 h seguidas",
    hint: "Provável timer esquecido: conta no máximo 16 h por dia." },
  invalid_start: { tag: "Data inválida", one: "apontamento com data de início inválida", many: "apontamentos com data de início inválida",
    hint: "Início antes de 2020 ou no futuro: fica fora das horas até a data ser corrigida." },
  zero: { tag: "Sem duração", one: "apontamento sem duração", many: "apontamentos sem duração",
    hint: "Início e fim iguais: não soma horas." },
};

/** Resumo curto do que precisa de correção, na ordem de impacto. */
export function issueChips(counts: Partial<Record<IssueType, number>> | null | undefined): { type: IssueType; count: number; text: string }[] {
  return ISSUE_ORDER.filter((t) => n(counts?.[t]) > 0).map((t) => {
    const c = n(counts?.[t]);
    return { type: t, count: c, text: `${c} ${c === 1 ? ISSUE_LABEL[t].one : ISSUE_LABEL[t].many}` };
  });
}

export interface ReconRow { key: string; label: string; hours: number; sign: "" | "−" | "="; hint?: string }
/** Do registrado ao contado, e do contado ao destino. As duas contas precisam fechar (`reconciles`). */
export function reconciliation(t: HoursTotals): { capture: ReconRow[]; destination: ReconRow[] } {
  return {
    capture: [
      { key: "raw", label: "Registrado nas demandas", hours: n(t.raw_hours), sign: "", hint: "Tempo corrido de todos os apontamentos, do início ao fim (ou até agora, nos timers ligados)." },
      { key: "overlap", label: "Timers da mesma pessoa ao mesmo tempo", hours: n(t.overlap_hours), sign: "−", hint: "O trecho em comum conta uma vez só, dividido entre as demandas." },
      { key: "capped", label: "Acima de 16 h por dia", hours: n(t.capped_hours), sign: "−", hint: "Cada timer e cada pessoa contam no máximo 16 h por dia." },
      { key: "counted", label: "Horas contadas", hours: n(t.counted_hours), sign: "=" },
    ],
    destination: [
      { key: "project", label: "Neste projeto", hours: n(t.project_hours), sign: "" },
      { key: "pending", label: "Aguardando destino", hours: n(t.pending_hours), sign: "", hint: "Demandas de quadro compartilhado, ainda sem projeto escolhido." },
      { key: "other", label: "Em outros projetos", hours: n(t.other_hours), sign: "", hint: "Demandas destes quadros que pertencem a outro projeto." },
    ],
  };
}

/** As horas contadas saem do registrado e se dividem entre os destinos, sem sobra nem duplicidade. */
export function reconciles(t: HoursTotals): boolean {
  const tol = 0.05 + n(t.raw_hours) * 0.0005; // arredondamentos de 4 casas por apontamento
  return Math.abs(n(t.raw_hours) - n(t.overlap_hours) - n(t.capped_hours) - n(t.counted_hours)) <= tol
    && Math.abs(n(t.counted_hours) - n(t.project_hours) - n(t.pending_hours) - n(t.other_hours)) <= tol;
}

const FLAGGED: IssueType[] = ["running", "future_end", "long"];
/** Horas contadas que vêm de apontamentos sinalizados como provável erro de registro. */
export const flaggedHours = (issues: HoursIssue[] | null | undefined) =>
  Math.round((issues ?? []).filter((i) => FLAGGED.includes(i.type)).reduce((a, i) => a + n(i.counted_hours), 0) * 100) / 100;

/** Situação das horas do projeto: separa dado ausente de zero de verdade. */
export type HoursState = "no_board" | "no_entries" | "all_pending" | "ok";
export function hoursState(d: Pick<HoursDiagnostics, "boards" | "totals">): HoursState {
  if (!d.boards.some((b) => b.linked) && n(d.totals.demands) === 0) return "no_board";
  if (n(d.totals.entries) === 0) return "no_entries";
  if (n(d.totals.project_hours) === 0 && n(d.totals.pending_hours) > 0) return "all_pending";
  return "ok";
}
export const HOURS_STATE_TEXT: Record<Exclude<HoursState, "ok">, { title: string; text: string }> = {
  no_board: { title: "Sem quadro vinculado", text: "Não há de onde vir horas: o zero aqui é dado ausente, não trabalho que não aconteceu. Vincule o quadro do projeto." },
  no_entries: { title: "Nenhuma hora registrada na origem", text: "Os quadros estão vinculados, mas as demandas deles não têm nenhum apontamento de horas." },
  all_pending: { title: "Horas aguardando destino", text: "Há horas registradas, mas nenhuma entrou neste projeto porque o quadro também pertence a outros projetos. Escolha abaixo as demandas que são deste projeto." },
};
