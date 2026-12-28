/**
 * MCP-16 — contrato de resposta aplicado a toda ferramenta.
 *
 * `withContract` envolve o handler e garante, em toda chamada:
 *  - um `request_id` (erro: no topo; sucesso: em `meta.request_id`, porque `respond_to_request`
 *    já usa `request_id` para o ID da solicitação);
 *  - sucesso conferido com o contrato de saída da ferramenta (`contracts.ts`) antes de sair;
 *  - falha sempre como erro de negócio completo: `isError`, código, mensagem, orientação,
 *    `request_id` e `retryable` — inclusive quando o handler lança exceção ou devolve nada;
 *  - nenhum token, endereço assinado, caminho privado ou SQL na mensagem.
 *
 * Erros de protocolo (argumento fora do esquema de entrada, ferramenta inexistente, conexão sem
 * autorização) são respondidos pelo servidor MCP antes de chegar aqui e não têm `domain_code`:
 * é assim que se distinguem de um erro de negócio.
 */
import { z } from "zod";
import { DEFAULT_ERROR_TEXT, ERROR_CODES, err, isTechnical, rawErrorOf, redact, type ErrorCode } from "./envelope";

export type ToolResult = {
  content?: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export type OutputContract = {
  /** Família do contrato (forma da resposta). */
  family: string;
  /** Contrato exato do sucesso: chaves de primeiro nível, obrigatórias e opcionais. */
  shape: z.ZodRawShape;
  /** A ferramenta nunca responde com sucesso (operação indisponível no MCP). */
  neverSucceeds?: boolean;
};

/** O que `withContract` precisa de uma ferramenta: contrato de sucesso, contrato de erro e esquema publicado. */
export type ContractSet = {
  success: OutputContract;
  error: z.ZodRawShape;
  errorKeys: string[];
  published: z.ZodRawShape;
};

export function newRequestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Registro do servidor: nunca contém token; o texto original do banco fica só aqui. */
function logFailure(entry: Record<string, unknown>) {
  try {
    console.error(JSON.stringify({ event: "mcp.tool_failure", ...entry }));
  } catch { /* registrar nunca derruba a resposta */ }
}

const isErrorCode = (v: unknown): v is ErrorCode => typeof v === "string" && (ERROR_CODES as string[]).includes(v);
const cleanText = (v: unknown, fallback: string): string => {
  if (typeof v !== "string" || !v.trim()) return fallback;
  const text = redact(v);
  return isTechnical(text) ? fallback : text;
};

/** Qualquer falha vira erro de negócio completo, com o texto compatível `CÓDIGO: detalhe`. */
function finalizeError(tool: string, result: ToolResult, requestId: string, contract?: ContractSet): ToolResult {
  const given = (result.structuredContent ?? {}) as Record<string, unknown>;
  const text = result.content?.find((c) => c.type === "text")?.text ?? "";
  // Resposta de erro montada fora de `err()`: o código vem do texto `CÓDIGO: detalhe`, se houver.
  const fromText = /^([A-Z_]+):\s*(.*)$/s.exec(text);
  const code: ErrorCode = isErrorCode(given.error_code) ? given.error_code
    : fromText && isErrorCode(fromText[1]) ? fromText[1] : "INTERNAL_ERROR";
  const base = err(code).structuredContent;
  const fallback = DEFAULT_ERROR_TEXT[code];
  const detailSource = given.detail ?? (fromText && isErrorCode(fromText[1]) ? fromText[2] : null);
  const detail = detailSource == null ? null : cleanText(detailSource, fallback);
  const guidance = Array.isArray(given.guidance) ? given.guidance
    : Array.isArray(given.recovery_options) ? given.recovery_options : base.guidance;
  // Só os campos do contrato de erro saem; qualquer outro é descartado e registrado.
  const allowed = contract?.errorKeys;
  const extras = allowed ? Object.fromEntries(Object.entries(given).filter(([k]) => allowed.includes(k))) : given;
  const dropped = allowed ? Object.keys(given).filter((k) => !allowed.includes(k)) : [];
  let structured: Record<string, any> = {
    ...base,
    ...extras,
    success: false,
    error_code: code,
    domain_code: code,
    message: cleanText(given.message ?? given.user_message, fallback),
    user_message: cleanText(given.user_message ?? given.message, fallback),
    detail,
    guidance: guidance.map((g) => redact(String(g))),
    recovery_options: guidance.map((g) => redact(String(g))),
    hint: given.hint == null ? base.hint : cleanText(given.hint, base.hint ?? ""),
    retryable: given.retryable === true,
    request_id: requestId,
    partial: given.partial === true || code === "PARTIAL_RESULT",
  };
  // Um campo extra com forma inesperada não pode derrubar a resposta: sai o erro só com os campos padrão.
  if (contract && !z.object(contract.error).strict().safeParse(structured).success) {
    dropped.push(...Object.keys(extras).filter((k) => !(k in base)));
    structured = Object.fromEntries(Object.entries(structured).filter(([k]) => k in base));
  }
  const raw = rawErrorOf(result);
  logFailure({
    request_id: requestId, tool, domain_code: code, retryable: structured.retryable,
    ...(raw ? { raw: redact(raw) } : {}), ...(dropped.length ? { dropped_fields: dropped } : {}),
  });
  return {
    content: [
      { type: "text", text: `${code}: ${detail ?? fallback}` },
      { type: "text", text: `request_id: ${requestId} · retryable: ${structured.retryable} · ${structured.guidance[0] ?? ""}`.trim() },
    ],
    structuredContent: structured,
    isError: true,
  };
}

function internalError(tool: string, requestId: string, detail: string, raw: string, contract?: ContractSet): ToolResult {
  return finalizeError(tool, err("INTERNAL_ERROR", detail, { raw }), requestId, contract);
}

/** Aplica o contrato a um resultado já produzido. Exportado para os testes. */
export function finalize(tool: string, contract: ContractSet | undefined, result: ToolResult | null | undefined, requestId: string): ToolResult {
  if (result == null) {
    return internalError(tool, requestId, "A ferramenta não devolveu resposta. A operação pode ter sido concluída: consulte o estado atual antes de repetir.", "handler returned no result", contract);
  }
  const structured = result.structuredContent;
  if (result.isError === true || structured?.success === false) return finalizeError(tool, result, requestId, contract);
  if (!structured) {
    return internalError(tool, requestId, "A resposta veio sem conteúdo estruturado. A operação pode ter sido concluída: consulte o estado atual antes de repetir.", "success without structuredContent", contract);
  }
  const out = { ...structured, meta: { request_id: requestId } };
  if (contract) {
    const parsed = z.object(contract.success.shape).strict().safeParse(out);
    if (!parsed.success) {
      const where = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.code}`).join("; ");
      return internalError(tool, requestId, "A resposta saiu fora do contrato da ferramenta e foi retida. A operação pode ter sido concluída: consulte o estado atual antes de repetir.", `output contract violation: ${where}`, contract);
    }
  }
  return { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out };
}

/** Envolve o handler: request_id, conferência do contrato e falhas padronizadas. */
export function withContract<T extends { name: string; handler: (...args: any[]) => any }>(
  tool: T,
  contract: ContractSet | undefined,
): T {
  const original = tool.handler;
  const handler = (async (...args: any[]) => {
    const requestId = newRequestId();
    let result: ToolResult | null | undefined;
    try {
      result = await original(...args);
    } catch (e) {
      const raw = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      return internalError(tool.name, requestId, "Falha inesperada ao executar a ferramenta. A operação pode ter sido concluída em parte: consulte o estado atual antes de repetir.", raw, contract);
    }
    return finalize(tool.name, contract, result, requestId);
  }) as T["handler"];
  return contract ? { ...tool, outputSchema: contract.published, handler } : { ...tool, handler };
}
