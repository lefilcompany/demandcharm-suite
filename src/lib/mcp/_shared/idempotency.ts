/**
 * MCP-18 — gravações sem duplicidade.
 *
 * `idempotency_key` identifica uma intenção de gravação. A chave vale por equipe, conta e operação:
 * repetir a mesma chamada (resposta perdida, nova tentativa, duas chamadas simultâneas) produz um único
 * efeito e devolve o mesmo resultado; a mesma chave com outro conteúdo é recusada (CONFLICT).
 *
 * O efeito e o registro da chave acontecem na mesma transação, dentro da função de banco
 * `mcp_idempotent_write` (SECURITY INVOKER: políticas e gatilhos da conta continuam valendo). Reservar a
 * chave em uma chamada e gravar em outra deixaria uma janela em que o efeito existe sem registro, ou o
 * registro sem efeito — por isso nada aqui grava a chave pela API de dados.
 *
 * Sem chave, a gravação segue como antes e a resposta avisa que não há proteção. A origem AEIOU não
 * serve de chave: uma recomendação pode gerar várias ações legítimas.
 */
import { z } from "zod";
import type { Db, Json } from "./supabase";
import { err, fromPgError } from "./envelope";
import { jsonObject } from "./json";
import { stable } from "./pagination";

/** Comandos protegidos nesta leva; a mesma lista existe na função do banco. */
export const IDEMPOTENT_OPERATIONS = [
  "create_demand", "create_demand_with_subdemands", "create_demand_request", "post_comment", "log_time_entry", "create_subtask",
  "create_board", // MCP-22
  "reschedule_demand", // MCP-26
] as const;
export type IdempotentOperation = (typeof IDEMPOTENT_OPERATIONS)[number];

export const RETENTION_DAYS = 7;

export const zIdempotencyKey = z.string().regex(/^[A-Za-z0-9._:-]{8,200}$/, "8 to 200 characters: letters, digits, dot, underscore, colon, hyphen").optional()
  .describe(
    "Client-generated key for this write intent (e.g. a UUID, or <recommendation_id>:<action>). Repeating the call with the same key and the " +
    `same content returns the first result without writing again; the same key with different content is refused. Kept for ${RETENTION_DAYS} days, ` +
    "per team, account and tool. Use a different key for each distinct action, even from the same AEIOU recommendation.",
  );

export const NO_KEY_WARNING =
  "Sem idempotency_key: esta gravação não tem proteção contra repetição. Se a resposta se perder, consulte o resultado antes de repetir; para repetir com segurança, envie uma idempotency_key.";

export type IdempotencyInfo = {
  key: string | null;
  protected: boolean;
  replayed: boolean;
  recorded_at: string | null;
  expires_at: string | null;
};
export const unprotected = (): IdempotencyInfo => ({ key: null, protected: false, replayed: false, recorded_at: null, expires_at: null });

/** Impressão digital do pedido: operação + conteúdo validado, sem a própria chave. Ordem das chaves e campos ausentes não mudam o valor. */
export async function requestHash(operation: IdempotentOperation, input: Record<string, unknown>): Promise<string> {
  const { idempotency_key: _key, ...content } = input;
  const bytes = new TextEncoder().encode(stable({ operation, content }));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

type PgError = { message?: string; code?: string; details?: string };
type Failure = ReturnType<typeof err>;

/** Erros da função: ela é tudo ou nada, então em qualquer falha nada ficou gravado. */
export function writeError(e: PgError, nothing = "Nada foi gravado."): Failure {
  const message = e.message ?? "";
  // Função instalada sem este comando (migração da operação ainda não aplicada): igual a função ausente.
  if (e.code === "PGRST202" || /could not find the function/i.test(message) || message.startsWith("VALIDATION: operação sem proteção de idempotência")) {
    return err("UNSUPPORTED", `A proteção contra repetição ainda não está instalada no banco do SoMA+. ${nothing}`, {
      recovery: ["Repetir sem idempotency_key e sem aeiou_origin composto, ciente de que não há proteção", "Usar a interface do SoMA+"],
    });
  }
  if (message.startsWith("IDEMPOTENCY_CONFLICT:")) {
    return err("CONFLICT", `Esta idempotency_key já foi usada nesta equipe com outro conteúdo. ${nothing}`, {
      recovery: ["Usar uma chave nova para uma ação diferente", "Repetir com o conteúdo original para recuperar o primeiro resultado"],
    });
  }
  const after = (prefix: string) => `${message.slice(prefix.length).trim()}. ${nothing}`.replace(/\.\./g, ".");
  if (message.startsWith("NOT_FOUND:") || e.code === "P0002") return err("NOT_FOUND", `O recurso não existe ou não está visível para sua conta. ${nothing}`);
  if (message.startsWith("VALIDATION:")) return err("VALIDATION", after("VALIDATION:"));
  if (message.startsWith("ASSIGNEE_UNAVAILABLE:")) return err("VALIDATION", after("ASSIGNEE_UNAVAILABLE:"), { recovery: ["Escolher outra pessoa", "Ajustar o prazo da demanda"] });
  if (message.startsWith("PERMISSION_DENIED:")) return err("PERMISSION_DENIED", after("PERMISSION_DENIED:"));
  return fromPgError(e);
}

export type WriteOutcome =
  /** `pg` é a falha original do banco, para o handler que precisa distinguir o motivo (nunca vai na resposta). */
  | { error: Failure; pg?: PgError }
  | { result: { [key: string]: Json | undefined }; idempotency: IdempotencyInfo };

/**
 * Executa um comando protegido em uma transação: efeito + registro da chave. `key` ausente executa sem
 * registro (usado quando só a transação é necessária, como na origem AEIOU das criações compostas).
 */
export async function idempotentWrite(client: Db, spec: {
  teamId: string;
  operation: IdempotentOperation;
  /** Argumentos do efeito, já resolvidos pelo handler (quadro, etapa, prioridade no valor do banco). */
  args: { [key: string]: Json | undefined };
  key: string | undefined;
  /** Entrada validada da ferramenta, para a impressão digital. */
  input: Record<string, unknown>;
}): Promise<WriteOutcome> {
  const hash = spec.key ? await requestHash(spec.operation, spec.input) : undefined;
  const { data, error } = await client.rpc("mcp_idempotent_write", {
    p_team_id: spec.teamId, p_operation: spec.operation, p_args: spec.args,
    ...(spec.key ? { p_idempotency_key: spec.key, p_request_hash: hash } : {}),
  });
  if (error) return { error: writeError(error), pg: error };
  const out = jsonObject(data);
  const result = jsonObject(out?.result);
  if (!out || !result) return { error: err("DB_ERROR", "O banco não devolveu o resultado da gravação; o efeito não foi confirmado. Consulte o estado atual antes de repetir.") };
  const text = (v: Json | undefined) => (typeof v === "string" ? v : null);
  return {
    result,
    idempotency: spec.key
      ? { key: spec.key, protected: true, replayed: out.replayed === true, recorded_at: text(out.recorded_at), expires_at: text(out.expires_at) }
      : unprotected(),
  };
}
