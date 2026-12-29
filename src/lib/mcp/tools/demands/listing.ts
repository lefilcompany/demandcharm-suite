/**
 * MCP-25 — filtros, busca e atraso das listas de demandas (`list_demands`, `search_demands`).
 *
 * Tudo o que restringe o conjunto é aplicado no banco, na mesma consulta paginada: quadro, equipe, etapa,
 * prioridade, responsável e texto. Nada é filtrado depois da leitura, porque um filtro aplicado sobre a
 * página devolveria páginas curtas e um cursor que pula linhas.
 */
import { z } from "zod";
import type { Db, Row } from "../../_shared/supabase";
import { filterValue } from "../../_shared/pagination";
import { err } from "../../_shared/envelope";
import { zUuid } from "../../_shared/zod-common";
import { DEFAULT_TIMEZONE, todayInTimezone } from "../analytics/deadlines";

/**
 * Colunas da demanda e dois vínculos com as pessoas, lidos na mesma consulta:
 * `responsible` é restrito ao vínculo principal (`is_primary`), `participant` a quem foi pedido no filtro.
 * Os dois saem da resposta: a linha devolvida leva só `responsible_id`.
 */
export const DEMAND_LIST_COLS =
  "id, title, description, status_id, board_id, team_id, due_date, original_due_date, priority, board_sequence_number, service_id, parent_demand_id, is_overdue, archived, delivered_at, created_by, created_at, updated_at, responsible:demand_assignees(user_id), participant:demand_assignees(user_id)";

/** Projeção resumida das listas: o suficiente para escolher uma demanda; o detalhe vem de get_demand. */
export const DEMAND_SUMMARY = ["id", "title", "status_id", "board_id", "due_date", "priority", "board_sequence_number", "archived", "delivered_at", "created_at", "responsible_id", "is_overdue"] as const;

export const zAssigneeId = zUuid.optional()
  .describe("Only demands of this person. By default the person must be the responsible (primary assignee); see assignee_role.");
export const zAssigneeRole = z.enum(["responsible", "any"]).optional()
  .describe("responsible (default) = the person is the primary assignee; any = responsible or follower. Requires assignee_id.");
export const zListTimezone = z.string().min(1).max(64).optional()
  .describe("IANA timezone used for is_overdue (default America/Fortaleza). Same rule and date as the board summary.");

export type AssigneeFilter = { id: string; role: "responsible" | "any" } | null;

/** Lê o par assignee_id/assignee_role; papel sem pessoa é pedido incompleto. */
export function assigneeFilter(assignee_id: string | undefined, assignee_role: "responsible" | "any" | undefined) {
  if (!assignee_id) {
    if (assignee_role) return { error: err("VALIDATION", "assignee_role só vale junto com assignee_id. Nada foi lido.", { recovery: ["Informar assignee_id", "Remover assignee_role"] }) };
    return { filter: null as AssigneeFilter };
  }
  return { filter: { id: assignee_id, role: assignee_role ?? "responsible" } as AssigneeFilter };
}

/**
 * Filtro de pessoa aplicado no banco: o vínculo (`responsible` ou `participant`) e o ID exigidos.
 * Quem chama restringe sempre `responsible` ao vínculo principal e, com filtro, exige que o vínculo pedido
 * exista (junção obrigatória) — a contagem e a página já saem certas. As regras de acesso de
 * demand_assignees continuam valendo: só entra vínculo que a conta pode ler.
 */
export function assigneeEmbed(filter: AssigneeFilter): { embed: "responsible" | "participant"; id: string } | null {
  return filter ? { embed: filter.role === "responsible" ? "responsible" : "participant", id: filter.id } : null;
}

/**
 * Texto da busca como expressão literal: cada caractere com significado para o banco é neutralizado.
 * A busca "contém" anterior (`ilike`) tratava `%`, `_` e `*` da pessoa como curingas — a API de dados
 * troca `*` por `%` e não há como escrever um asterisco literal nesse operador.
 */
export function literalPattern(query: string): string {
  return query.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&");
}

/** Filtro `or` da busca: o texto aparece no título ou na descrição, sem diferenciar maiúsculas. */
export function searchFilter(query: string): string {
  const value = filterValue(literalPattern(query));
  return `title.imatch.${value},description.imatch.${value}`;
}

type DemandCol = "id" | "title" | "description" | "status_id" | "board_id" | "team_id" | "due_date" | "original_due_date" | "priority"
  | "board_sequence_number" | "service_id" | "parent_demand_id" | "is_overdue" | "archived" | "delivered_at" | "created_by" | "created_at" | "updated_at";
/** Linha lida pela consulta das listas (`DEMAND_LIST_COLS`). */
export type DemandListRow = Pick<Row<"demands">, DemandCol> & { responsible?: unknown; participant?: unknown };
type OverdueFact = { id: string; is_overdue_now: boolean | null };

const FACT_BATCH = 100;
const BOARD_BATCH = 6;

export const OVERDUE_RULE = "Aberta, não arquivada, com prazo anterior a hoje (a mesma regra do resumo do quadro).";

/** Data e fuso de referência do atraso; `error` quando o fuso não existe. */
export function overdueReference(timezone: string | undefined) {
  const tz = timezone ?? DEFAULT_TIMEZONE;
  const today = todayInTimezone(tz);
  if (!today) {
    return { error: err("VALIDATION", `Fuso horário inválido: ${tz}. Use um identificador IANA, como America/Fortaleza.`, { recovery: ["Repetir sem timezone", "Informar um fuso IANA válido"] }) };
  }
  return { reference: { today, timezone: tz, rule: OVERDUE_RULE } };
}

/**
 * Atraso de cada linha pela regra única do resumo (`board_demand_facts`), lido para os IDs da página.
 * A coluna demands.is_overdue só é recalculada quando a demanda é salva e não entra na resposta.
 * Só são consultados IDs que a conta acabou de ler com as próprias políticas.
 * `unknown`: linhas de um quadro cujo resumo a conta não pode ler (ou que falhou) — saem com `is_overdue: null`.
 */
export async function readOverdue(client: Db, rows: Array<Pick<Row<"demands">, "id" | "board_id" | "archived">>, timezone: string) {
  const byBoard = new Map<string, string[]>();
  for (const r of rows) {
    if (r.archived) continue;
    const list = byBoard.get(r.board_id) ?? [];
    list.push(r.id);
    byBoard.set(r.board_id, list);
  }
  const overdue = new Map<string, boolean>();
  let unknown = 0;
  const boards = [...byBoard.entries()];
  for (let i = 0; i < boards.length; i += BOARD_BATCH) {
    await Promise.all(boards.slice(i, i + BOARD_BATCH).map(async ([boardId, ids]) => {
      for (let j = 0; j < ids.length; j += FACT_BATCH) {
        const chunk = ids.slice(j, j + FACT_BATCH);
        const { data, error } = await client
          .rpc("board_demand_facts", { p_board_id: boardId, p_tz: timezone })
          .select("id, is_overdue_now")
          .in("id", chunk);
        if (error) { unknown += chunk.length; continue; }
        const facts: OverdueFact[] = Array.isArray(data) ? data : [];
        const seen = new Map(facts.map((f) => [f.id, f.is_overdue_now]));
        for (const id of chunk) {
          const value = seen.get(id);
          if (typeof value === "boolean") overdue.set(id, value); else unknown++;
        }
      }
    }));
  }
  return { overdue, unknown };
}

const firstUser = (embed: unknown): string | null => {
  const item = Array.isArray(embed) ? embed[0] : embed;
  const id = item && typeof item === "object" ? (item as { user_id?: unknown }).user_id : null;
  return typeof id === "string" ? id : null;
};

/** Linha devolvida: colunas da demanda, `responsible_id` do vínculo principal e `is_overdue` pela regra do resumo. */
export function toListedDemand(row: DemandListRow, overdue: Map<string, boolean>) {
  const { responsible, participant: _participant, ...demand } = row;
  return {
    ...demand,
    responsible_id: firstUser(responsible),
    // arquivada nunca é atrasada (fica fora do resumo); sem resposta do resumo, o atraso é desconhecido
    is_overdue: row.archived ? false : overdue.get(row.id) ?? null,
  };
}

export const overdueUnknownWarning = (n: number) =>
  `Situação de atraso indisponível para ${n} demanda(s) desta página (is_overdue: null): o resumo do quadro não respondeu para esta conta. Isso não significa que estejam em dia.`;
