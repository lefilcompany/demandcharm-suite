/**
 * Regra única de prazo das demandas no MCP (MCP-10), espelho do aplicativo:
 *
 *  - o prazo é obrigatório: uma demanda que tem prazo não pode ficar sem;
 *  - mudar um prazo existente exige justificativa e passa pela função de negócio
 *    `reschedule_demand`, que registra a mudança no histórico;
 *  - o prazo inicial (`original_due_date`) é congelado pelo banco e nunca é enviado;
 *  - a mesma data do prazo atual não é mudança;
 *  - demanda sem prazo recebe o primeiro prazo por edição comum, sem justificativa.
 *
 * A decisão é tomada antes de qualquer gravação, então uma recusa nunca altera
 * os outros campos do mesmo pedido.
 */
import type { Db } from "../../_shared/supabase";
import { jsonObject } from "../../_shared/json";
import { err, fromPgError } from "../../_shared/envelope";
import { noEffect } from "../../_shared/effect";

export const MIN_REASON = 3;

/** Dia do prazo (AAAA-MM-DD). O banco guarda o fim do dia em UTC, então o recorte do texto basta. */
export const deadlineDay = (value: string | null | undefined): string | null =>
  value ? String(value).substring(0, 10) : null;

export type DeadlineDecision =
  | { kind: "keep" }
  | { kind: "first"; due_date: string }
  | { kind: "reschedule"; due_date: string; reason: string }
  | { kind: "refuse"; response: ReturnType<typeof err> };

const KEPT = "Nada foi alterado, nem os outros campos deste pedido.";

export function decideDeadline(
  current: string | null | undefined,
  requested: string | null | undefined,
  reason: string | null | undefined,
): DeadlineDecision {
  if (requested === undefined) return { kind: "keep" };
  const currentDay = deadlineDay(current);
  const requestedDay = deadlineDay(requested);
  if (requestedDay === currentDay) return { kind: "keep" };
  if (!requestedDay) {
    return {
      kind: "refuse",
      response: err("VALIDATION", `O prazo é obrigatório e não pode ser removido. ${KEPT}`, {
        recovery: ["Informar uma nova data com due_date_reason", "Usar reschedule_demand"],
      }),
    };
  }
  if (!currentDay) return { kind: "first", due_date: requestedDay };
  const text = (reason ?? "").trim();
  if (text.length < MIN_REASON) {
    return {
      kind: "refuse",
      response: err(
        "VALIDATION",
        `Mudar o prazo exige justificativa. Informe due_date_reason (mínimo de ${MIN_REASON} caracteres) junto com due_date, ou use reschedule_demand. ${KEPT}`,
        { recovery: ["Repetir com due_date_reason", "Usar reschedule_demand com reason", "Repetir sem due_date para editar só os outros campos"] },
      ),
    };
  }
  return { kind: "reschedule", due_date: requestedDay, reason: text };
}

/** Recusa de um pedido que mistura mudança de prazo justificada com outros campos. */
export function mixedDeadlineRefusal() {
  return err(
    "VALIDATION",
    `A mudança de prazo é registrada no histórico por uma operação própria e não pode ser gravada junto com outros campos. Faça duas chamadas: uma só com due_date e due_date_reason (ou reschedule_demand) e outra com os demais campos. ${KEPT}`,
    { recovery: ["Enviar só due_date e due_date_reason", "Enviar os outros campos em outra chamada"] },
  );
}

/** Caminho único para mudar um prazo existente: a função de negócio, com a justificativa. */
export async function callReschedule(
  client: Db,
  input: { demand_id: string; new_due_date: string; reason: string },
): Promise<{ result: Record<string, any> } | { response: ReturnType<typeof err> }> {
  const { data, error } = await client.rpc("reschedule_demand", {
    p_demand_id: input.demand_id, p_new_due_date: input.new_due_date, p_reason: input.reason,
  });
  if (error) {
    const message = error.message ?? "";
    // Inexistente e sem permissão recebem a mesma recusa, para não revelar se a demanda existe.
    if (/n[ãa]o encontrada|sem permiss[ãa]o/i.test(message)) return { response: noEffect("a demanda") };
    if (/justificativa/i.test(message)) return { response: err("VALIDATION", `${message}. O prazo não foi alterado.`) };
    return { response: fromPgError(error) };
  }
  const result = jsonObject(data);
  if (!result) return { response: noEffect("a demanda") };
  return { result };
}
