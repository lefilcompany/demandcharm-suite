/**
 * Banco falso para exercitar os handlers de ponta a ponta nos testes do MCP-16.
 * Qualquer cadeia de consulta resolve com uma linha fictícia: lista quando a consulta é aguardada
 * direto, registro quando termina em single/maybeSingle. Nenhum dado real é usado.
 */
export const USER = "10000000-0000-4000-8000-000000000001";
export const ID = "a0c00002-0000-4000-8000-0000000000a1";

export const fakeCtx = {
  isAuthenticated: () => true,
  getUserId: () => USER,
  getUserEmail: () => "pessoa.ficticia@example.invalid",
  getToken: () => "token-sintetico",
  getClientId: () => "cliente-de-teste",
  getClaims: () => ({ role: "authenticated", sub: USER, client_id: "cliente-de-teste" }),
} as any;

export function fakeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ID, user_id: USER, created_by: USER, uploaded_by: USER, board_id: ID, team_id: ID, demand_id: ID,
    status_id: ID, service_id: ID, parent_demand_id: null, title: "Demanda fictícia", name: "Registro fictício",
    role: "admin", status: "pending", interaction_type: "comment", channel: "general", archived: false, archived_at: null, is_active: true, read: false,
    due_date: "2099-01-01", original_due_date: "2099-01-01", delivered_at: null, expires_at: null,
    file_path: "pasta/arquivo.txt", file_name: "arquivo.txt", position: 1, duration_seconds: 10,
    started_at: "2099-01-01T10:00:00Z", ended_at: null, completed: false, is_primary: true, auto_join_board: false,
    created_at: "2099-01-01T10:00:00Z", meeting_plan: null, trash_expires_at: null,
    current: { active_total: 0, open: 0, delivered_total: 0, overdue: 0, due_soon_7d: 0 },
    demand: { id: ID }, assignee: { user_id: USER, is_primary: true }, assignees: [],
    object_exists: false, other_references: 0, parent_id: ID, new_due_date: "2099-02-01", monthly_limit: 0, is_overdue_now: false,
    ...overrides,
  };
}

type Result = { data: unknown; error: unknown; count?: number };
export type Backend = { calls: Array<[string, ...unknown[]]> };

/** `override(path)` pode trocar o resultado de uma consulta (ex.: simular falha). */
export function fakeBackend(override?: (target: string, single: boolean) => Result | undefined) {
  const calls: Array<[string, ...unknown[]]> = [];
  const chain = (target: string, kind: "table" | "rpc") => {
    let single = false; let chained = false;
    const builder: any = new Proxy({}, {
      get: (_t, name: string) => {
        if (name === "then") {
          return (resolve: (v: Result) => void) => {
            const forced = override?.(target, single);
            if (forced) return resolve(forced);
            // funções de conferência de papel (is_*, can_*, has_*) respondem verdadeiro ou falso
            if (kind === "rpc" && /^rpc\/(is|can|has)_/.test(target)) return resolve({ data: true, error: null });
            const asList = kind === "table" ? !single : chained && !single;
            resolve(asList ? { data: [fakeRow()], error: null, count: 1 } : { data: fakeRow(), error: null, count: 1 });
          };
        }
        return (...args: unknown[]) => {
          calls.push([`${target}.${name}`, ...args]);
          if (name === "single" || name === "maybeSingle") single = true; else chained = true;
          return builder;
        };
      },
    });
    return builder;
  };
  const storageBucket = (bucket: string) => new Proxy({}, {
    get: (_t, name: string) => async (...args: unknown[]) => {
      calls.push([`storage:${bucket}.${name}`, ...args]);
      const forced = override?.(`storage:${bucket}`, false);
      if (forced) return forced;
      if (name === "remove") return { data: [{ name: "arquivo.txt" }], error: null };
      return { data: { signedUrl: "https://example.invalid/arquivo", path: "pasta/arquivo.txt", token: "assinatura-ficticia" }, error: null };
    },
  });
  const client = {
    from: (table: string) => { calls.push([`from:${table}`]); return chain(table, "table"); },
    rpc: (fn: string, args?: unknown) => { calls.push([`rpc:${fn}`, args]); return chain(`rpc/${fn}`, "rpc"); },
    storage: { from: storageBucket },
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
  };
  return { client: client as any, calls };
}

/** Argumentos plausíveis para um esquema de entrada: o primeiro candidato que o campo aceita. */
export function sampleArgs(shape: Record<string, any> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const candidates = [ID, "2099-03-02", "2099-03-02T10:00:00.000Z", "Texto fictício", "7d", true, 1, 30, [ID], ["Texto"], [1], {}, { title: "Texto fictício", board_id: ID }, [], "admin", "daily", "approve", "pt", null];
  for (const [key, schema] of Object.entries(shape ?? {})) {
    if (key === "confirmation_token" || (schema.isOptional?.() && !/confirm/.test(key))) continue;
    for (const c of candidates) if (schema.safeParse(c).success) { out[key] = schema.safeParse(c).data; break; }
  }
  return out;
}

/**
 * MCP-20 — ação sensível em duas chamadas, como um cliente faz depois de a pessoa confirmar:
 * a primeira devolve CONFIRMATION_REQUIRED com o código; a segunda repete os argumentos com ele.
 */
export async function callConfirmed(tool: { handler: (a: any, c: any) => Promise<any> }, args: Record<string, unknown>, ctx: unknown = fakeCtx) {
  const first = await tool.handler(args, ctx);
  const token = first?.structuredContent?.confirmation?.token;
  if (first?.structuredContent?.domain_code !== "CONFIRMATION_REQUIRED" || !token) return first;
  return tool.handler({ ...args, confirmation_token: token }, ctx);
}
