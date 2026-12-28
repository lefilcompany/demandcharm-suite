import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ToolContext } from "@lovable.dev/mcp-js";
import type { Database } from "../../../integrations/supabase/types";

type Json = Database["public"]["Tables"]["demands"]["Row"]["aeiou_origin"];

/**
 * Funções preparadas em migração ainda não instalada (docs/mcp/sql/MCP-09-*.sql e MCP-18-*.sql). Os tipos gerados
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
  /** docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql */
  mcp_idempotent_write: {
    Args: { p_team_id: string; p_operation: string; p_args: Json; p_idempotency_key?: string; p_request_hash?: string };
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

/**
 * Supabase client autenticado como o usuário do token OAuth verificado.
 * O token é encaminhado para que o RLS rode como esse usuário.
 */
export function sb(ctx: ToolContext): Db {
  const token = ctx?.getToken?.();
  return createClient<McpDatabase>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY!,
    {
      global: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
}

// Re-export for backwards compatibility with older tool files.
export { ok, err, fromPgError, requireAuth } from "./envelope";
