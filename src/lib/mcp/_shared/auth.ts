/**
 * MCP-19 — identidade e limites do token, em três camadas.
 *
 *   1. HTTP (SDK, antes de qualquer ferramenta): assinatura pela chave pública do emissor, emissor,
 *      destinatário (`aud`), validade, tipo, algoritmo, cliente OAuth e escopos exigidos.
 *      Falha → 401 `invalid_token`; escopo insuficiente → 403 `insufficient_scope`.
 *   2. Ferramenta (`withIdentity`, abaixo): o que o SDK não confere — papel do token no banco, conta
 *      anônima, formato do `sub` e, quando configurada, a lista de clientes permitidos.
 *   3. Dados (API de dados do mesmo projeto): confere o token de novo e aplica as políticas por linha.
 *
 * O token nunca é trocado por outro com mais privilégio: é repassado só à API de dados do próprio
 * projeto (`sb`), que é do mesmo emissor e aceita o mesmo destinatário.
 */
import { auth } from "@lovable.dev/mcp-js";
import type { ToolContext } from "@lovable.dev/mcp-js";
import { err } from "./envelope";
import { runtimeEnv } from "./env";

/** Destinatário que o emissor do projeto grava em todo token de conta: é do projeto inteiro, não deste servidor. */
export const TOKEN_AUDIENCE = "authenticated";

/**
 * Escopos exigidos na camada HTTP. Vazio de propósito: o emissor do projeto hoje só anuncia escopos
 * de identidade (openid, profile, email, phone, offline_access) e não emite um escopo próprio do
 * MCP. Exigir um escopo que o emissor não concede derrubaria todo acesso legítimo com 403.
 * Quando o emissor passar a conceder um escopo do MCP, ele entra aqui (docs/mcp/MCP-19-*.md).
 */
export const REQUIRED_SCOPES: readonly string[] = [];

/** Só chaves assimétricas publicadas pelo emissor; segredo compartilhado (HS*) nunca é aceito. */
export const TOKEN_ALGORITHMS = ["ES256", "RS256"] as const;

export function issuerOf(projectRef: string): string {
  return `https://${projectRef}.supabase.co/auth/v1`;
}

/** Configuração única da validação do token; `index.ts` e os testes usam a mesma. */
export function mcpAuth(projectRef: string, overrides: { requiredScopes?: readonly string[] } = {}) {
  const requiredScopes = overrides.requiredScopes ?? REQUIRED_SCOPES;
  return auth.oauth.issuer({
    issuer: issuerOf(projectRef),
    acceptedAudiences: TOKEN_AUDIENCE,
    // `aud` precisa vir preenchido e bater: a alternativa pelo campo `resource` não é usada por este emissor.
    acceptResourceClaim: false,
    // Token de sessão copiado do navegador não tem cliente OAuth e é recusado.
    requireOAuthClientClaim: true,
    algorithms: [...TOKEN_ALGORITHMS],
    ...(requiredScopes.length > 0 ? { requiredScopes: [...requiredScopes] } : {}),
  });
}

/**
 * Lista opcional de clientes OAuth permitidos (IDs separados por vírgula). Sem o segredo, vale
 * qualquer cliente registrado no emissor do projeto, como hoje. Quem define a lista: responsável
 * técnico a definir.
 */
export const ALLOWED_CLIENTS_ENV = "SOMA_MCP_ALLOWED_CLIENTS";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECONNECT = ["Reconectar o cliente MCP e aprovar o acesso na tela de consentimento do SoMA+"];

export function allowedClients(value: string | undefined = runtimeEnv(ALLOWED_CLIENTS_ENV)): Set<string> | null {
  const ids = (value ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  return ids.length > 0 ? new Set(ids) : null;
}

/**
 * Confere a identidade já verificada pela camada HTTP. Devolve o erro de negócio ou `null`.
 * Nenhuma mensagem traz o token, o cliente ou qualquer dado do token.
 */
export function identityProblem(ctx: ToolContext, clients: Set<string> | null = allowedClients()) {
  const denied = (message: string, recovery = RECONNECT) => err("PERMISSION_DENIED", message, { recovery });
  if (!ctx?.isAuthenticated?.() || !ctx.getToken?.()) {
    return denied("Autenticação necessária: conecte-se ao SoMA+ via OAuth para usar esta ferramenta.");
  }
  const claims = ctx.getClaims?.() as Record<string, unknown> | undefined;
  const sub = ctx.getUserId?.();
  if (!claims || !sub || !UUID.test(sub)) {
    return denied("A credencial não identifica uma conta do SoMA+.");
  }
  // Só o papel de conta comum roda com as políticas por linha da pessoa; qualquer outro é recusado.
  if (claims.role !== "authenticated") {
    return denied("Esta credencial não é de uma conta de pessoa do SoMA+ e não pode usar o MCP.");
  }
  if (claims.is_anonymous === true) {
    return denied("Contas anônimas não usam o MCP do SoMA+.");
  }
  const clientId = ctx.getClientId?.();
  if (!clientId) {
    return denied("A credencial não foi emitida para um cliente OAuth.");
  }
  if (clients && !clients.has(clientId)) {
    return denied("Este aplicativo não está entre os clientes permitidos para o MCP do SoMA+.", [
      "Pedir ao responsável pelo SoMA+ a liberação do aplicativo",
    ]);
  }
  return null;
}

/** Envolve o handler; a decisão é tomada a cada chamada, nunca na carga do módulo. */
export function withIdentity<T extends { name: string; handler: (...args: any[]) => any }>(tool: T): T {
  const original = tool.handler;
  const handler = ((args: unknown, ctx: ToolContext, ...rest: unknown[]) => {
    const problem = identityProblem(ctx);
    return problem ?? original(args, ctx, ...rest);
  }) as T["handler"];
  return { ...tool, handler };
}
