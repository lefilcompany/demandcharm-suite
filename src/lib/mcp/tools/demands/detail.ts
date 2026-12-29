/**
 * MCP-26 — detalhe e histórico de prazo verificáveis (`get_demand`, `demand_deadline_history`).
 *
 * Três situações que antes se confundiam ficam separadas na resposta:
 *  - a demanda não existe ou não está visível → recusa única (NOT_FOUND), decidida no handler;
 *  - a demanda foi lida, mas uma leitura auxiliar falhou ou não é visível para a conta → o campo vai como
 *    `null`, com situação "unavailable"/"not_visible", aviso e `partial: true`. Nunca lista vazia nem zero;
 *  - a demanda foi lida e a leitura auxiliar respondeu vazio → ausência confirmada ("none").
 *
 * Tudo aqui é cálculo puro sobre o que foi lido; as consultas ficam no handler.
 */
import { deadlineDay } from "./deadline";

type ReadResult = { data: unknown; error: unknown };
type AssigneeRow = { user_id: string; is_primary: boolean | null } & Record<string, unknown>;

export type AssigneesStatus = "ok" | "no_responsible" | "none" | "unavailable";

export const ASSIGNEES_UNAVAILABLE =
  "Responsável e participantes indisponíveis nesta consulta (assignees: null): a leitura não respondeu ou não é visível para esta conta. Isso não significa que a demanda esteja sem responsável.";
export const NO_RESPONSIBLE =
  "A demanda tem participantes, mas nenhum está marcado como responsável (responsible: null).";

/**
 * Situação das pessoas da demanda. `assignedTo` é a coluna da própria demanda: se ela aponta alguém e a
 * leitura dos vínculos voltou vazia, a ausência não está confirmada (as regras de acesso podem ter ocultado
 * os vínculos), então a resposta é "indisponível", não "nenhum".
 */
export function assigneeState(read: ReadResult, assignedTo: string | null | undefined) {
  const list = !read.error && Array.isArray(read.data) ? (read.data as AssigneeRow[]) : null;
  if (!list || (list.length === 0 && assignedTo)) {
    return { assignees: null, responsible: null, status: "unavailable" as AssigneesStatus, warnings: [ASSIGNEES_UNAVAILABLE], partial: true };
  }
  const responsible = list.find((a) => a.is_primary === true) ?? null;
  if (list.length === 0) return { assignees: list, responsible, status: "none" as AssigneesStatus, warnings: [], partial: false };
  if (!responsible) return { assignees: list, responsible, status: "no_responsible" as AssigneesStatus, warnings: [NO_RESPONSIBLE], partial: false };
  return { assignees: list, responsible, status: "ok" as AssigneesStatus, warnings: [], partial: false };
}

/** Teto de eventos lidos de uma demanda (o maior histórico real tem poucos eventos; o teto só evita resposta sem limite). */
export const HISTORY_LIMIT = 500;

type ChangeRow = {
  id: string; previous_due_date: string | null; new_due_date: string | null;
  reason: string | null; changed_by: string | null; created_at: string;
};
export type HistoryStatus = "ok" | "none" | "not_visible" | "unavailable";
/** O que a conta pode ler do histórico: `member` lê; `not_member` não lê (a regra do banco é participar do quadro); `unknown` = conferência falhou. */
export type HistoryAccess = "member" | "not_member" | "unknown";

export const HISTORY_NOT_VISIBLE =
  "Histórico de prazo não visível para esta conta (changes: null): só quem participa do quadro lê os eventos. Isso não significa que o prazo nunca tenha mudado.";
export const HISTORY_UNAVAILABLE =
  "Não foi possível confirmar o histórico de prazo (changes: null). Isso não significa que o prazo nunca tenha mudado.";

const kindOf = (c: ChangeRow) => (c.previous_due_date === null ? "first_deadline" : c.new_due_date === null ? "removed" : "reschedule");

/**
 * Histórico de prazo na ordem em que aconteceu (o handler ordena por data e ID) e as conferências entre
 * os eventos e os prazos guardados na demanda. `total` é a contagem do banco sem o teto de leitura.
 */
export function historyView(
  demand: { due_date: string | null; original_due_date: string | null },
  rows: ChangeRow[], total: number | null, access: HistoryAccess,
) {
  const original = deadlineDay(demand.original_due_date);
  const current = deadlineDay(demand.due_date);
  if (rows.length === 0 && access !== "member") {
    const hidden = access === "not_member";
    return {
      status: (hidden ? "not_visible" : "unavailable") as HistoryStatus, changes: null, event_count: null, reschedule_count: null,
      unjustified_count: null, checks: { events_chain_consistent: null, original_matches_first_event: null, current_matches_last_event: null },
      warnings: [hidden ? HISTORY_NOT_VISIBLE : HISTORY_UNAVAILABLE], partial: true,
    };
  }
  const changes = rows.map((c) => ({ ...c, kind: kindOf(c), justified: !!c.reason?.trim() }));
  const truncated = total !== null && total > rows.length;
  const first = changes[0], last = changes[changes.length - 1];
  const checks = {
    // cada evento parte do prazo em que o anterior terminou (na ordem devolvida)
    events_chain_consistent: changes.every((c, i) => i === 0 || deadlineDay(c.previous_due_date) === deadlineDay(changes[i - 1].new_due_date)),
    // sem evento, o prazo original só confere se ainda é o prazo atual
    original_matches_first_event: first ? deadlineDay(first.previous_due_date ?? first.new_due_date) === original : original === current,
    current_matches_last_event: truncated ? null : last ? deadlineDay(last.new_due_date) === current : original === current,
  };
  const warnings: string[] = [];
  if (truncated) warnings.push(`O histórico tem ${total} eventos e só os ${rows.length} primeiros foram lidos; reschedule_count e a conferência do prazo atual não estão disponíveis.`);
  if (!checks.events_chain_consistent) warnings.push("Os eventos não se encadeiam na ordem de registro (o prazo anterior de um evento não é o prazo novo do evento antes dele): mudanças simultâneas podem ter sido registradas fora da ordem em que aconteceram. Use previous_due_date e new_due_date de cada evento para reconstituir a sequência.");
  if (checks.original_matches_first_event === false) warnings.push("O prazo original guardado na demanda não confere com o primeiro evento registrado (o histórico pode ter começado depois da primeira mudança).");
  if (checks.current_matches_last_event === false) warnings.push("O prazo atual da demanda não confere com o último evento registrado: houve mudança de prazo sem evento visível, ou a ordem de registro não é a ordem real.");
  const reschedules = changes.filter((c) => c.kind !== "first_deadline");
  return {
    status: (changes.length ? "ok" : "none") as HistoryStatus, changes,
    event_count: total ?? changes.length,
    reschedule_count: truncated ? null : reschedules.length,
    unjustified_count: truncated ? null : reschedules.filter((c) => !c.justified).length,
    checks, warnings, partial: truncated,
  };
}
