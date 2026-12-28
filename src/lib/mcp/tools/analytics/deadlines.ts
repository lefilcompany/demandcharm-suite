import type { Db, Row } from "../../_shared/supabase";
import type { Page } from "../../_shared/pagination";

/**
 * Regra única de atraso e vencimento do MCP.
 *
 * O resumo (`get_board_metrics`) e as listas leem a mesma função SQL,
 * `board_demand_facts`, que decide por demanda: entregue = etapa Entregue ou data
 * de entrega; prazo = data UTC do due_date; "hoje" = data no fuso pedido; vencida =
 * aberta com prazo anterior a hoje; a vencer = aberta com prazo de hoje até a janela.
 * Arquivadas ficam fora e demanda sem prazo nunca é vencida nem a vencer.
 * A coluna demands.is_overdue só é recalculada quando a demanda é salva, então não
 * serve como filtro.
 */

export const DEFAULT_TIMEZONE = "America/Fortaleza";
/** Janela fixa do resumo (`current.due_soon_7d`) e padrão das listas. */
export const DEFAULT_WINDOW_DAYS = 7;

const FACT_FIELDS = "id, stage_name, due_on, days_overdue, due_in_days";
const BOARD_BATCH = 6;
const ID_BATCH = 100;

export type DeadlineFact = {
  id: string;
  stage_name: string | null;
  due_on: string | null;
  days_overdue: number | null;
  due_in_days: number | null;
};

type DemandFields = Partial<Row<"demands">> & { id: string };

export type DeadlineRule = { kind: "overdue" } | { kind: "due_soon"; windowDays: number };
type PgError = { message?: string; code?: string; details?: string };

/** Data de hoje (YYYY-MM-DD) no fuso; null quando o fuso não existe. */
export function todayInTimezone(timezone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
      .format(new Date());
  } catch {
    return null;
  }
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Recusa única para quadro inexistente ou invisível (MCP-14). O quadro pedido pelo ID também é
 * lido com as políticas da conta antes de qualquer função de resumo: board_demand_facts e
 * get_board_metrics são SECURITY DEFINER e não podem ser a única barreira entre equipes.
 */
export const BOARD_NOT_VISIBLE: PgError = { code: "PGRST116", message: "Quadro não encontrado: não existe ou não está visível para sua conta." };

/** Quadros do escopo, na visão do próprio usuário (RLS). `notVisible`: o quadro pedido pelo ID não apareceu. */
export async function resolveBoardIds(
  client: Db,
  scope: { board_id?: string; team_id?: string },
): Promise<{ ids: string[]; error?: PgError; notVisible?: boolean }> {
  let q = client.from("boards").select("id").order("created_at", { ascending: true }).order("id", { ascending: true });
  if (scope.board_id) q = q.eq("id", scope.board_id);
  if (scope.team_id) q = q.eq("team_id", scope.team_id);
  const { data, error } = await q;
  if (error) return { ids: [], error };
  const ids = (data ?? []).map((b) => b.id);
  return { ids, notVisible: !!scope.board_id && ids.length === 0 };
}

/**
 * Linhas e contagens (no banco) de um quadro pela regra única.
 * `after` continua a leitura depois de uma posição (MCP-17). `remaining` conta as linhas a partir
 * dessa posição e `total` conta todas as do quadro, sem o corte — é o número que confere com o resumo.
 */
export async function readBoardDeadlineFacts(
  client: Db, boardId: string, timezone: string, rule: DeadlineRule, limit: number, after: string | null = null,
) {
  const facts = (head: boolean) => {
    const q = client
      .rpc("board_demand_facts", { p_board_id: boardId, p_tz: timezone }, { count: "exact", head })
      .select(FACT_FIELDS);
    return rule.kind === "overdue"
      ? q.eq("is_overdue_now", true)
      : q.eq("is_delivered", false).gte("due_in_days", 0).lte("due_in_days", rule.windowDays);
  };
  let page = facts(false);
  if (after) page = page.or(after);
  const [read, whole] = await Promise.all([
    page.order("due_on", { ascending: true, nullsFirst: false }).order("id", { ascending: true }).limit(limit),
    after ? facts(true) : null,
  ]);
  if (read.error) return { error: read.error as PgError };
  if (whole?.error) return { error: whole.error as PgError };
  const rows: DeadlineFact[] = read.data ?? [];
  const remaining = typeof read.count === "number" ? read.count : rows.length;
  return { rows, remaining, total: whole ? (typeof whole.count === "number" ? whole.count : remaining) : remaining };
}

export type DeadlineRead =
  | { error: PgError }
  | { rows: DeadlineFact[]; total: number; remaining: number; boards: number; failedBoards: number };

/**
 * Lê as demandas vencidas ou a vencer do escopo. `total` é a contagem completa, não
 * limitada por `limit` nem pela continuação, e é o número que reconcilia com o resumo do quadro;
 * `remaining` é o que existe a partir da posição pedida (igual a `total` na primeira página).
 */
export async function readDeadlineFacts(
  client: Db,
  scope: { board_id?: string; team_id?: string },
  timezone: string,
  rule: DeadlineRule,
  limit: number,
  after: string | null = null,
): Promise<DeadlineRead> {
  const boards = await resolveBoardIds(client, scope);
  if (boards.error) return { error: boards.error };
  if (boards.notVisible) return { error: BOARD_NOT_VISIBLE };

  const rows: DeadlineFact[] = [];
  let total = 0;
  let remaining = 0;
  let failedBoards = 0;
  let firstError: PgError | null = null;
  for (let i = 0; i < boards.ids.length; i += BOARD_BATCH) {
    const batch = await Promise.all(
      boards.ids.slice(i, i + BOARD_BATCH).map((id) => readBoardDeadlineFacts(client, id, timezone, rule, limit, after)),
    );
    for (const r of batch) {
      if ("error" in r) { failedBoards++; firstError ??= r.error!; continue; }
      rows.push(...r.rows);
      total += r.total;
      remaining += r.remaining;
    }
  }
  // Um quadro pedido pelo ID, ou todos os quadros falhando, é erro e não lista vazia.
  if (firstError && failedBoards === boards.ids.length) return { error: firstError };

  rows.sort((a, b) =>
    (a.due_on ?? "") === (b.due_on ?? "") ? (a.id < b.id ? -1 : 1) : (a.due_on ?? "") < (b.due_on ?? "") ? -1 : 1);
  return { rows: rows.slice(0, limit), total, remaining, boards: boards.ids.length, failedBoards };
}

/** Campos da demanda para as linhas escolhidas pela regra, lidos com o RLS do usuário. */
export async function readDemandRows(
  client: Db,
  ids: string[],
  /** Só colunas de `demands`; a projeção é conferida no banco por e2e/mcp/contrato-esquema.mjs. */
  fields: string,
): Promise<{ byId: Map<string, DemandFields>; error?: PgError }> {
  const byId = new Map<string, DemandFields>();
  for (let i = 0; i < ids.length; i += ID_BATCH) {
    const { data, error } = await client.from("demands").select(fields).in("id", ids.slice(i, i + ID_BATCH));
    if (error) return { byId, error };
    for (const row of (data ?? []) as unknown as DemandFields[]) byId.set(row.id, row);
  }
  return { byId };
}

export function scopeWarnings(read: { total: number; remaining: number; failedBoards: number }, returned: number, continued = false): string[] {
  const warnings: string[] = [];
  if (read.failedBoards > 0) {
    warnings.push(
      `${read.failedBoards} quadro(s) do escopo não puderam ser lidos; os totais cobrem apenas os demais.`,
    );
  }
  if (read.remaining > returned && !continued) {
    warnings.push(`A lista traz ${returned} de ${read.total} demandas; continue com cursor = next_cursor, mantendo os mesmos filtros.`);
  }
  return warnings;
}

/** Campos de paginação das listas de prazo: a posição é a da última linha lida pela regra, mesmo que o detalhe dela não esteja visível. */
export function deadlinePaging(page: Page, read: { rows: DeadlineFact[]; remaining: number }, returned: number) {
  const has_more = read.remaining > read.rows.length;
  return {
    count: returned,
    returned_count: returned,
    limit: page.size,
    has_more,
    next_cursor: has_more && read.rows.length ? page.cursorAfter(read.rows[read.rows.length - 1]) : null,
  };
}
