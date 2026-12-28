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
  create_demand: { issue: "MCP-09", reason: "A etapa padrão e a atribuição de responsáveis ainda não são gravadas de forma atômica." },
  assign_demand: { issue: "MCP-09", reason: "A troca de responsável pode deixar a demanda sem responsável principal se falhar no meio." },
  update_demand: { issue: "MCP-10", reason: "A edição ainda confirma sucesso sem linha alterada e permite mudar prazo sem justificativa." },
  delete_demand: { issue: "MCP-08", reason: "A exclusão ainda confirma sucesso sem comprovar a linha removida." },
  respond_to_request: { issue: "MCP-11", reason: "A aprovação ainda não segue o fluxo da aplicação e pode aprovar sem criar a demanda." },
  create_demand_share_token: { issue: "MCP-12", reason: "A criação de links públicos ainda não foi validada (token, expiração e confirmação)." },
  delete_attachment: { issue: "MCP-13", reason: "A exclusão de anexos ainda omite falhas do armazenamento." },
};

export const RELEASE_ENV = "SOMA_MCP_RELEASED_TOOLS";

function readReleaseEnv(): string | undefined {
  return typeof process !== "undefined" ? process.env?.[RELEASE_ENV] : undefined;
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
  if (!(tool.name in RESTRICTED_TOOLS)) return tool;
  const original = tool.handler;
  const handler = ((...args: any[]) =>
    activeRestrictions().has(tool.name) ? restrictedResponse(tool.name) : original(...args)) as T["handler"];
  return { ...tool, handler };
}
