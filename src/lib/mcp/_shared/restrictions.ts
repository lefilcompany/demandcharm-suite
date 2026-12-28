/**
 * MCP-01 — trava reversível dos fluxos P0 apontados pela revisão de 28/12/2026.
 *
 * Uma ferramenta listada aqui continua no catálogo (mesmo nome, esquema e
 * anotações), mas responde UNSUPPORTED sem tocar no banco até ser validada.
 *
 * Como restaurar uma rota (qualquer uma das duas formas):
 *  1. Definitiva: remover a entrada de RESTRICTED_TOOLS na issue que a corrige
 *     e publicar o app.
 *  2. Sem alterar código: definir o segredo SOMA_MCP_RELEASED_TOOLS com os nomes
 *     separados por vírgula (ou "all"). Nomes desconhecidos são ignorados, então
 *     um erro de digitação nunca libera uma rota.
 */
import { err } from "./envelope";

export type Restriction = { issue: string; reason: string };

export const RESTRICTED_TOOLS: Readonly<Record<string, Restriction>> = {
  archive_board: { issue: "MCP-03", reason: "O produto não possui arquivamento de quadros; a escrita permanece indisponível e nenhum dado deve ser alterado." },
  create_demand: { issue: "MCP-09", reason: "A criação em transação já está no código, mas depende de duas funções de banco ainda não instaladas (docs/mcp/sql/MCP-09-*.sql)." },
  assign_demand: { issue: "MCP-09", reason: "A troca em transação já está no código, mas depende de duas funções de banco ainda não instaladas (docs/mcp/sql/MCP-09-*.sql)." },
};

export const RELEASE_ENV = "SOMA_MCP_RELEASED_TOOLS";

/**
 * MCP-14 — reversão por rota, sem alterar código nem publicar: o segredo
 * SOMA_MCP_SUSPENDED_TOOLS recebe os nomes separados por vírgula (ou "all") e a
 * ferramenta passa a responder UNSUPPORTED sem tocar no banco. Vale para qualquer
 * ferramenta do catálogo e prevalece sobre SOMA_MCP_RELEASED_TOOLS. Para devolver a
 * rota, retirar o nome do segredo.
 */
export const SUSPEND_ENV = "SOMA_MCP_SUSPENDED_TOOLS";

function readEnv(name: string): string | undefined {
  return typeof process !== "undefined" ? process.env?.[name] : undefined;
}
function readReleaseEnv(): string | undefined {
  return readEnv(RELEASE_ENV);
}

/** A ferramenta está suspensa pelo responsável? Nomes desconhecidos não têm efeito. */
export function isSuspended(name: string, value: string | undefined = readEnv(SUSPEND_ENV)): boolean {
  const v = (value ?? "").trim();
  if (!v) return false;
  if (v.toLowerCase() === "all") return true;
  return v.split(",").some((n) => n.trim() === name);
}

export function suspendedResponse(name: string) {
  return err(
    "UNSUPPORTED",
    `Operação suspensa no MCP pelo responsável (${name}).`,
    { recovery: ["Usar a interface do SoMA+"], hint: "Nenhum dado foi alterado. Não repita a chamada automaticamente." },
  );
}

/** Nomes ainda restritos, considerando as liberações informadas. */
export function activeRestrictions(released: string | undefined = readReleaseEnv()): Set<string> {
  const names = new Set(Object.keys(RESTRICTED_TOOLS));
  const value = (released ?? "").trim();
  if (!value) return names;
  if (value.toLowerCase() === "all") return new Set();
  for (const name of value.split(",")) names.delete(name.trim());
  return names;
}

export function restrictedResponse(name: string) {
  const r = RESTRICTED_TOOLS[name];
  return err(
    "UNSUPPORTED",
    `Operação temporariamente restrita no MCP (${r.issue}): ${r.reason}`,
    { recovery: ["Usar a interface do SoMA+"], hint: "Nenhum dado foi alterado. Não repita a chamada automaticamente." },
  );
}

/** Envolve o handler; a decisão é tomada a cada chamada, nunca na carga do módulo. */
export function withRestriction<T extends { name: string; handler: (...args: any[]) => any }>(tool: T): T {
  const original = tool.handler;
  const restricted = tool.name in RESTRICTED_TOOLS;
  const handler = ((...args: any[]) => {
    if (isSuspended(tool.name)) return suspendedResponse(tool.name);
    if (restricted && activeRestrictions().has(tool.name)) return restrictedResponse(tool.name);
    return original(...args);
  }) as T["handler"];
  return { ...tool, handler };
}
