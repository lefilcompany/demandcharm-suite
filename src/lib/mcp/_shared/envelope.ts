/**
 * Standard MCP response envelope for SoMA+ (see SoMA+ descritivo §20 and §24).
 * Every tool returns { content:[text], structuredContent:{ source, generated_at, open_url?, warnings, ...payload } }.
 */

import type { ToolContext } from "@lovable.dev/mcp-js";

export type EnvelopeExtras = {
  open_url?: string | null;
  warnings?: string[];
};

function envelope(payload: Record<string, unknown>, extras: EnvelopeExtras = {}) {
  return {
    source: "soma" as const,
    generated_at: new Date().toISOString(),
    open_url: extras.open_url ?? null,
    warnings: extras.warnings ?? [],
    // Dado parcial é sempre declarado; a ferramenta que souber que cortou ou perdeu parte envia `partial: true`.
    partial: false,
    ...payload,
  };
}

export function ok(payload: Record<string, unknown>, extras: EnvelopeExtras = {}) {
  const data = envelope(payload, extras);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data,
  };
}

export function okList<T>(key: string, items: T[], extras: EnvelopeExtras = {}) {
  return ok({ [key]: items, count: items.length }, extras);
}

export function okCreated(payload: Record<string, unknown>, extras: EnvelopeExtras = {}) {
  return ok({ success: true, operation: "create", ...payload }, extras);
}

/**
 * `effect` declara o que aconteceu: "confirmed" (a linha afetada voltou do banco) ou
 * "already_applied" (o estado pedido já valia; nada foi gravado). Só chame depois de
 * conferir a linha com `affectedRow`/`applyState` (ver ./effect).
 */
export function okUpdated(payload: Record<string, unknown>, extras: EnvelopeExtras = {}) {
  return ok({ success: true, operation: "update", effect: "confirmed", ...payload }, extras);
}

export function okDeleted(id: string, extras: EnvelopeExtras = {}, payload: Record<string, unknown> = {}) {
  return ok({ success: true, operation: "delete", deleted_id: id, effect: "confirmed", ...payload }, extras);
}

export type ErrorCode =
  | "PERMISSION_DENIED"
  | "NOT_FOUND"
  | "VALIDATION"
  | "PLAN_LIMIT"
  | "DB_ERROR"
  | "AUTH_EXPIRED"
  | "TIMEOUT"
  | "PARTIAL_RESULT"
  | "UNSUPPORTED"
  | "CONFLICT"
  | "CONFIRMATION_REQUIRED"
  | "INTERNAL_ERROR";

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  PERMISSION_DENIED: "Você não tem permissão para esta ação neste contexto.",
  NOT_FOUND: "O recurso não existe mais ou não está visível para sua conta.",
  VALIDATION: "Uma informação está inválida ou incompleta.",
  PLAN_LIMIT: "O limite do plano ou do quadro foi atingido.",
  DB_ERROR: "O SoMA+ não conseguiu concluir a operação.",
  AUTH_EXPIRED: "A conexão precisa ser renovada.",
  TIMEOUT: "A resposta demorou mais que o esperado.",
  PARTIAL_RESULT: "Parte das ações foi concluída.",
  UNSUPPORTED: "Esta operação ainda não está disponível pelo MCP.",
  CONFLICT: "O pedido conflita com uma gravação anterior.",
  CONFIRMATION_REQUIRED: "Esta ação precisa da confirmação da pessoa antes de ser executada.",
  INTERNAL_ERROR: "O SoMA+ encontrou uma falha inesperada ao montar a resposta.",
};

const DEFAULT_RECOVERY: Record<ErrorCode, string[]> = {
  PERMISSION_DENIED: ["Criar uma solicitação", "Escolher outro quadro", "Pedir acesso ao administrador"],
  NOT_FOUND: ["Pesquisar novamente", "Atualizar o vínculo do projeto"],
  VALIDATION: ["Revisar os campos informados"],
  PLAN_LIMIT: ["Arquivar recursos", "Ajustar plano", "Escolher outro quadro"],
  DB_ERROR: ["Não repetir a mesma chamada", "Informar o request_id ao suporte do SoMA+"],
  AUTH_EXPIRED: ["Reconectar a integração"],
  TIMEOUT: ["Consultar o resultado antes de repetir"],
  PARTIAL_RESULT: ["Retomar apenas as ações que falharam"],
  UNSUPPORTED: ["Usar a interface do SoMA+"],
  CONFLICT: ["Usar uma idempotency_key nova para uma ação diferente"],
  CONFIRMATION_REQUIRED: ["Mostrar à pessoa o alvo e o alcance e pedir a confirmação dela"],
  INTERNAL_ERROR: ["Consultar o estado atual antes de repetir", "Informar o request_id ao suporte do SoMA+"],
};

export const ERROR_CODES = Object.keys(DEFAULT_MESSAGES) as ErrorCode[];
/** Mensagem geral de cada código, usada quando o detalhe não pode ser mostrado. */
export const DEFAULT_ERROR_TEXT: Readonly<Record<ErrorCode, string>> = DEFAULT_MESSAGES;
const RETRY_RECOVERY = ["Tentar novamente em instantes"];

/**
 * Valores reutilizáveis e endereços privados que nunca podem sair em uma mensagem:
 * tokens de sessão, chaves, parâmetros de assinatura, endereços do armazenamento e caminhos de arquivo.
 */
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, "[oculto]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [oculto]"],
  [/\bsb_(secret|publishable)_[A-Za-z0-9_-]+/g, "[oculto]"],
  [/([?&](?:token|apikey|access_token|refresh_token|signature|code)=)[^&\s"']+/gi, "$1[oculto]"],
  [/https?:\/\/[^\s"']*\/(?:storage|auth|rest|functions)\/v1\/[^\s"']*/gi, "[endereço oculto]"],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^\s"',;)]+/gi, "[caminho oculto]"],
];
/** Texto de banco que não é para o usuário: comandos, nomes internos e mensagens do servidor de dados. */
const TECHNICAL = /\b(select\s.+\sfrom|insert\s+into|update\s+\S+\s+set|delete\s+from|relation|column|constraint|violates|syntax error|schema cache|operator does not exist|function\s+[\w.]+\(|pg_\w+|PGRST\d+|permission denied|row-level security|duplicate key|foreign key|null value in|invalid input syntax|could not find|stack depth|deadlock|statement timeout)\b/i;

/** Remove tokens, chaves, endereços assinados e caminhos privados de um texto. */
export function redact(text: string): string {
  let out = text;
  for (const [re, to] of SECRET_PATTERNS) out = out.replace(re, to);
  return out;
}
/** O texto é uma mensagem interna do banco (SQL, nomes de tabela, restrições)? */
export function isTechnical(text: string): boolean {
  return TECHNICAL.test(text);
}

/** Falha passageira (conexão, concorrência, indisponibilidade): repetir depois pode funcionar. */
function isTransient(e: { message?: string; code?: string }): boolean {
  return /^(08|53|57P0[123]|40001|40P01|PGRST00[0-3])/.test(e.code ?? "")
    || /fetch failed|network|econnreset|etimedout|socket hang up|temporarily unavailable|too many connections|\b50[234]\b/i.test(e.message ?? "");
}

/** Texto original de uma falha, guardado fora do JSON só para o registro do servidor (nunca vai na resposta). */
const RAW = Symbol.for("soma.mcp.raw_error");
export function rawErrorOf(result: unknown): string | undefined {
  return result && typeof result === "object" ? (result as Record<symbol, string>)[RAW] : undefined;
}

/**
 * Erro de negócio. Além do texto compatível (`CÓDIGO: detalhe`), o conteúdo estruturado traz:
 *  - `error_code` e `domain_code` — o código do SoMA+ (iguais). `domain_code` é o nome estável: conectores
 *    costumam trocar o código externo por uma taxonomia própria (ex.: INVALID_ARGUMENT);
 *  - `message` (= `user_message`) e `detail`;
 *  - `guidance` (= `recovery_options`) e `hint`;
 *  - `retryable` — só verdadeiro para falha passageira; falha persistente nunca pede repetição;
 *  - `request_id` — preenchido por `withContract` em toda chamada;
 *  - `partial` — verdadeiro quando parte da ação foi concluída.
 */
export function err(
  code: ErrorCode,
  detail?: string,
  extras?: { recovery?: string[]; hint?: string; retryable?: boolean; raw?: string },
) {
  const retryable = extras?.retryable === true;
  const guidance = extras?.recovery ?? (retryable ? RETRY_RECOVERY : DEFAULT_RECOVERY[code]);
  const safeDetail = detail == null ? null : redact(detail);
  const payload = {
    success: false as const,
    error_code: code,
    domain_code: code,
    message: DEFAULT_MESSAGES[code],
    user_message: DEFAULT_MESSAGES[code],
    detail: safeDetail,
    guidance,
    recovery_options: guidance,
    hint: extras?.hint ?? (retryable ? null : "Não repita a mesma chamada automaticamente."),
    retryable,
    request_id: null as string | null,
    partial: code === "PARTIAL_RESULT",
    source: "soma" as const,
    generated_at: new Date().toISOString(),
  };
  const result = {
    content: [{ type: "text" as const, text: `${code}: ${safeDetail ?? DEFAULT_MESSAGES[code]}` }],
    structuredContent: payload,
    isError: true as const,
  };
  if (extras?.raw) Object.defineProperty(result, RAW, { value: extras.raw, enumerable: false });
  return result;
}

/**
 * Falha do banco → erro de negócio. Mensagens escritas para o usuário (regras das funções do SoMA+)
 * passam; mensagens internas do banco (SQL, tabelas, restrições) são trocadas por um texto geral e
 * o original vai só para o registro do servidor, junto do request_id.
 */
export function fromPgError(e: { message?: string; code?: string; details?: string } | null | undefined) {
  if (!e) return err("DB_ERROR", "Falha sem descrição ao acessar os dados.");
  const msg = e.message ?? "";
  const raw = `${e.code ?? "-"} ${msg}`;
  const shown = (fallback: string) => (msg && !isTechnical(msg) ? msg : fallback);
  if (msg.startsWith("PLAN_LIMIT_")) return err("PLAN_LIMIT", msg, { raw });
  if (e.code === "42501" || /permission denied|row-level security/i.test(msg)) {
    return err("PERMISSION_DENIED", "A conta não tem permissão para esta operação. Nada foi alterado.", { raw });
  }
  if (e.code === "PGRST116" || /not found|no rows/i.test(msg)) {
    return err("NOT_FOUND", shown("O recurso não existe ou não está visível para sua conta."), { raw });
  }
  if (e.code === "23505") return err("VALIDATION", "Já existe um registro com esse valor.", { recovery: ["Usar um valor único"], raw });
  if (e.code === "23503") return err("VALIDATION", "Uma referência informada não existe ou não está visível para sua conta.", { recovery: ["Verificar referências"], raw });
  if (e.code === "57014") return err("TIMEOUT", "O banco interrompeu a operação por tempo.", { raw });
  if (isTransient(e)) {
    return err("DB_ERROR", "O SoMA+ está temporariamente indisponível. A operação não foi confirmada.", { retryable: true, raw });
  }
  return err("DB_ERROR", shown("O SoMA+ não conseguiu concluir a operação. A falha é persistente: repetir a mesma chamada não resolve."), { raw });
}

export function requireAuth(ctx: ToolContext) {
  // Servidor MCP autenticado (OAuth 2.1). Sem token válido, nada é exposto.
  if (!ctx?.isAuthenticated?.() || !ctx.getUserId?.()) {
    return err(
      "PERMISSION_DENIED",
      "Autenticação necessária: conecte-se ao SoMA+ via OAuth para usar esta ferramenta.",
      { recovery: ["Reconectar o cliente MCP e aprovar o acesso na tela de consentimento do SoMA+"] },
    );
  }
  return null;
}
