import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext } from "@lovable.dev/mcp-js";
import type { Database } from "../../../integrations/supabase/types";
import { configuredEnv, runtimeEnv } from "./env";

type Json = Database["public"]["Tables"]["demands"]["Row"]["aeiou_origin"];

/**
 * Funções preparadas em migração ainda não instalada (docs/mcp/sql/MCP-09-*.sql). Os tipos gerados
 * não as conhecem, então a assinatura fica declarada aqui, igual à do arquivo da migração. Quando a
 * migração for instalada e os tipos forem gerados de novo, `PendingStillPending` deixa de compilar:
 * é o aviso para apagar a entrada daqui.
 */
type PendingFunctions = {
  create_demand_with_assignees: {
    Args: { p_demand: Json; p_responsible_user_id: string; p_follower_user_ids?: string[] };
    Returns: Json;
  };
  set_demand_responsible: {
    Args: { p_demand_id: string; p_user_id: string };
    Returns: Json;
  };
  // MCP-23: docs/mcp/sql/MCP-23-ultimo-administrador-do-quadro.sql
  mcp_change_board_member: {
    Args: { p_board_id: string; p_user_id: string; p_expected_role: Database["public"]["Enums"]["team_role"]; p_new_role?: Database["public"]["Enums"]["team_role"] };
    Returns: Json;
  };
};
type Installed = keyof PendingFunctions & keyof Database["public"]["Functions"];
/** Só compila enquanto nenhuma função pendente existe nos tipos gerados. */
export const PendingStillPending: [Installed] extends [never] ? true : never = true;

/** Esquema gerado + funções pendentes. Nada mais é acrescentado à mão. */
export type McpDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Functions"> & {
    Functions: Database["public"]["Functions"] & PendingFunctions;
  };
};

/** Cliente do MCP preso ao esquema gerado: tabela, coluna, relação ou parâmetro de função que não existe vira erro de compilação. */
export type Db = SupabaseClient<McpDatabase>;

type Public = McpDatabase["public"];
export type { Json };
export type TableName = keyof Public["Tables"];
export type Row<T extends TableName> = Public["Tables"][T]["Row"];
export type Insert<T extends TableName> = Public["Tables"][T]["Insert"];
export type Update<T extends TableName> = Public["Tables"][T]["Update"];
export type RpcName = keyof Public["Functions"];
export type RpcArgs<F extends RpcName> = Public["Functions"][F]["Args"];
export type RpcReturns<F extends RpcName> = Public["Functions"][F]["Returns"];
export type Enum<E extends keyof Public["Enums"]> = Public["Enums"][E];

function projectUrl(): string {
  const url = configuredEnv(["SUPABASE_URL", "VITE_SUPABASE_URL"]);
  if (!url) throw new Error("SUPABASE_URL não configurada");
  return url;
}

/** Chave pública do projeto. A Edge Function recebe o dicionário SUPABASE_PUBLISHABLE_KEYS e a chave anon antiga. */
function publishableKey(): string {
  const direct = configuredEnv(["SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_PUBLISHABLE_KEY"]);
  if (direct) return direct;
  const keyset = runtimeEnv("SUPABASE_PUBLISHABLE_KEYS");
  if (keyset) {
    try {
      const parsed: unknown = JSON.parse(keyset);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const keys = parsed as Record<string, unknown>;
        const key = [keys.default, ...Object.values(keys)]
          .find((v): v is string => typeof v === "string" && v.trim().startsWith("sb_publishable_"))
          ?.trim();
        if (key) return key;
      }
    } catch {
      // Dicionário malformado pode conviver com a chave antiga válida.
    }
  }
  const legacy = configuredEnv(["SUPABASE_ANON_KEY", "VITE_SUPABASE_ANON_KEY"]);
  if (legacy) return legacy;
  throw new Error("Chave pública do projeto não configurada");
}

/**
 * Cliente da API de dados do próprio projeto, com o token OAuth verificado de quem chama: as
 * políticas por linha rodam como essa pessoa. Sem token verificado não há cliente — nunca há
 * consulta anônima no lugar. O token só é enviado a este endereço.
 */
export function sb(ctx: ToolContext): Db {
  const token = ctx?.getToken?.();
  if (!token) throw new Error("sb exige um token OAuth verificado");
  return createClient<McpDatabase>(projectUrl(), publishableKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Re-export for backwards compatibility with older tool files.
export { ok, err, fromPgError, requireAuth } from "./envelope";
