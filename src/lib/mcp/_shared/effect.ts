/**
 * Efeito comprovado das gravações unitárias do MCP.
 *
 * Com as políticas por linha, um UPDATE ou DELETE em um alvo que a conta não pode
 * alterar não dá erro: simplesmente não afeta linha nenhuma. Por isso nenhum handler
 * pode anunciar sucesso sem conferir a linha que voltou. O contrato tem três saídas:
 *
 *  - efeito confirmado  → success: true,  effect: "confirmed"
 *  - estado já aplicado → success: true,  effect: "already_applied" (nada foi gravado)
 *  - operação recusada  → success: false, effect: "none" (erro estruturado)
 *
 * A recusa é a mesma para alvo inexistente, invisível ou sem permissão, para que a
 * resposta nunca revele se o recurso existe.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { err, fromPgError } from "./envelope";

export type Effect = "confirmed" | "already_applied";

export function noEffect(resource: string) {
  const out = err(
    "NOT_FOUND",
    `Nenhuma alteração foi feita: ${resource} não existe, não está visível para sua conta ou a ação não é permitida para você.`,
    {
      recovery: ["Conferir o identificador com uma consulta", "Pedir acesso ao administrador do quadro"],
      hint: "Nenhum dado foi alterado. Não repita a chamada automaticamente.",
    },
  );
  return { ...out, structuredContent: { ...out.structuredContent, effect: "none" as const } };
}

/** Linha devolvida por um UPDATE/DELETE ... RETURNING de alvo único; null = nenhum efeito. */
export function affectedRow<T>(data: T | T[] | null | undefined): T | null {
  if (Array.isArray(data)) return data.length ? data[0] : null;
  return data ?? null;
}

type StateResult<T> = { response: ReturnType<typeof noEffect> | ReturnType<typeof fromPgError> } | { row: T; effect: Effect };

/**
 * Mudança de estado idempotente em um alvo único: lê a linha com as políticas da conta,
 * não grava se o estado pedido já vale e, se gravar, exige a linha alterada de volta.
 */
export async function applyState<T = any>(
  client: SupabaseClient,
  opts: {
    table: string;
    match: Record<string, string>;
    patch: Record<string, unknown>;
    isApplied: (row: T) => boolean;
    resource: string;
    select?: string;
  },
): Promise<StateResult<T>> {
  const select = opts.select ?? "*";
  let read: any = client.from(opts.table).select(select);
  for (const [col, val] of Object.entries(opts.match)) read = read.eq(col, val);
  const current = await read.maybeSingle();
  if (current.error) return { response: fromPgError(current.error) };
  if (!current.data) return { response: noEffect(opts.resource) };
  if (opts.isApplied(current.data as T)) return { row: current.data as T, effect: "already_applied" };

  let write: any = client.from(opts.table).update(opts.patch);
  for (const [col, val] of Object.entries(opts.match)) write = write.eq(col, val);
  const changed = await write.select(select).maybeSingle();
  if (changed.error) return { response: fromPgError(changed.error) };
  if (!changed.data) return { response: noEffect(opts.resource) };
  return { row: changed.data as T, effect: "confirmed" };
}
