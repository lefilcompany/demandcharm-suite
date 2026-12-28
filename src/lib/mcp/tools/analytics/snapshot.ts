import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_WINDOW_DAYS, readBoardDeadlineFacts, resolveBoardIds, BOARD_NOT_VISIBLE } from "./deadlines";

/**
 * Panorama operacional agregado no banco.
 *
 * Cada quadro do escopo é contado por `get_board_metrics`, a mesma função SQL do resumo
 * e das listas de atraso (regra única da MCP-06). O handler só soma os agregados dos
 * quadros: nenhuma linha de demanda é trazida, então o teto de linhas por resposta da
 * API de dados não corta os totais. Quadro que não pôde ser lido torna o resultado
 * parcial; nunca vira zero.
 */

export const CAPACITY_LIMIT = 20;
const BOARD_BATCH = 6;
const ID_BATCH = 100;

type PgError = { message?: string; code?: string; details?: string };
type Scope = { board_id?: string; team_id?: string };

export type CapacityRow = { user_id: string; name: string | null; active_count: number; overdue_count: number };

export type OperationalSnapshot = {
  counts: { total: number; active: number; delivered: number; overdue: number; due_soon: number };
  by_stage: Array<{ name: string; count: number; overdue: number }> | null;
  by_status: Record<string, number> | null;
  by_priority: Record<string, number> | null;
  open_urgent: number | null;
  capacity: CapacityRow[] | null;
  unassigned_active: number | null;
  boards_total: number;
  boards_failed: number;
};

export type SnapshotRead =
  | { error: PgError }
  | { invalidScope: true }
  | OperationalSnapshot;

const PRIORITY_KEYS: Record<string, string> = { baixa: "low", "média": "medium", media: "medium", alta: "high", urgente: "urgent" };

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const num = (v: unknown) => (isCount(v) ? v : 0);

type BoardRead =
  | { error: PgError }
  | { boardId: string; current: Record<string, any>; dueSoon: number };

async function readBoard(client: SupabaseClient, boardId: string, timezone: string, windowDays: number): Promise<BoardRead> {
  const { data, error } = await client.rpc("get_board_metrics", {
    p_board_id: boardId, p_from: null, p_to: null, p_member_id: null, p_tz: timezone,
  });
  if (error) return { error };
  const current = (data as any)?.current;
  const required = ["active_total", "open", "delivered_total", "overdue", "due_soon_7d"];
  if (!current || typeof current !== "object" || required.some((k) => !isCount(current[k]))) {
    return { error: { message: "Resposta incompleta do cálculo do quadro; os totais não foram assumidos como zero." } };
  }
  if (windowDays === DEFAULT_WINDOW_DAYS) return { boardId, current, dueSoon: current.due_soon_7d };
  // Janela fora do padrão: contagem no banco pela mesma função de fatos da MCP-06.
  const soon = await readBoardDeadlineFacts(client, boardId, timezone, { kind: "due_soon", windowDays }, 1);
  if ("error" in soon) return { error: soon.error! };
  return { boardId, current, dueSoon: soon.total };
}

/** Nome da etapa → status_id, por quadro. Leitura auxiliar: se falhar, `by_status` fica nulo. */
async function readStageIds(client: SupabaseClient, boardIds: string[]) {
  const byBoard = new Map<string, Map<string, string>>();
  for (let i = 0; i < boardIds.length; i += ID_BATCH) {
    const { data, error } = await client.from("board_statuses")
      .select("board_id, status_id, status:demand_statuses(name)")
      .in("board_id", boardIds.slice(i, i + ID_BATCH))
      .eq("is_active", true);
    if (error) return null;
    for (const row of (data ?? []) as any[]) {
      const name = row.status?.name;
      if (!name) continue;
      const names = byBoard.get(row.board_id) ?? new Map<string, string>();
      names.set(name, row.status_id);
      byBoard.set(row.board_id, names);
    }
  }
  return byBoard;
}

export async function readOperationalSnapshot(
  client: SupabaseClient,
  scope: Scope,
  timezone: string,
  windowDays: number,
): Promise<SnapshotRead> {
  const boards = await resolveBoardIds(client, scope);
  if (boards.error) return { error: boards.error };
  // board_id + team_id: o quadro precisa pertencer à equipe (e estar visível para a conta).
  if (scope.board_id && scope.team_id && boards.ids.length === 0) return { invalidScope: true };
  // Só board_id: quadro inexistente ou invisível recebe a mesma recusa, antes de qualquer contagem.
  if (boards.notVisible) return { error: BOARD_NOT_VISIBLE };

  const reads: Array<Exclude<BoardRead, { error: PgError }>> = [];
  let failed = 0;
  let firstError: PgError | null = null;
  for (let i = 0; i < boards.ids.length; i += BOARD_BATCH) {
    const batch = await Promise.all(
      boards.ids.slice(i, i + BOARD_BATCH).map((id) => readBoard(client, id, timezone, windowDays)),
    );
    for (const r of batch) {
      if ("error" in r) { failed++; firstError ??= r.error; } else reads.push(r);
    }
  }
  // Um quadro pedido pelo ID, ou todos os quadros falhando, é erro e não panorama zerado.
  if (firstError && reads.length === 0) return { error: firstError };

  const counts = { total: 0, active: 0, delivered: 0, overdue: 0, due_soon: 0 };
  const stages = new Map<string, { name: string; count: number; overdue: number }>();
  const priorities: Record<string, number> = { low: 0, medium: 0, high: 0, urgent: 0 };
  const people = new Map<string, CapacityRow>();
  let stagesOk = true, prioritiesOk = true, capacityOk = true;
  let openUrgent = 0, unassigned = 0;

  for (const { current, dueSoon } of reads) {
    counts.total += current.active_total;
    counts.active += current.open;
    counts.delivered += current.delivered_total;
    counts.overdue += current.overdue;
    counts.due_soon += dueSoon;

    if (Array.isArray(current.by_stage)) {
      for (const s of current.by_stage) {
        const entry = stages.get(s.name) ?? { name: s.name, count: 0, overdue: 0 };
        entry.count += num(s.count);
        entry.overdue += num(s.overdue);
        stages.set(s.name, entry);
      }
    } else stagesOk = false;

    if (Array.isArray(current.by_priority)) {
      for (const p of current.by_priority) {
        const key = PRIORITY_KEYS[p.priority] ?? String(p.priority);
        priorities[key] = (priorities[key] ?? 0) + num(p.total);
        if (key === "urgent") openUrgent += num(p.open);
      }
    } else prioritiesOk = false;

    if (Array.isArray(current.by_responsible)) {
      for (const r of current.by_responsible) {
        const open = num(r.open);
        if (open === 0) continue;
        if (!r.user_id) { unassigned += open; continue; }
        const entry = people.get(r.user_id) ?? { user_id: r.user_id, name: r.name ?? null, active_count: 0, overdue_count: 0 };
        entry.active_count += open;
        entry.overdue_count += num(r.overdue);
        people.set(r.user_id, entry);
      }
    } else capacityOk = false;
  }

  let byStatus: Record<string, number> | null = null;
  if (stagesOk) {
    const ids = await readStageIds(client, reads.map((r) => r.boardId));
    if (ids) {
      byStatus = {};
      for (const { boardId, current } of reads) {
        for (const s of current.by_stage) {
          const statusId = ids.get(boardId)?.get(s.name);
          if (!statusId) { if (num(s.count) > 0) byStatus = null; continue; }
          if (byStatus) byStatus[statusId] = (byStatus[statusId] ?? 0) + num(s.count);
        }
        if (!byStatus) break;
      }
    }
  }

  const capacity = capacityOk
    ? [...people.values()].sort((a, b) =>
        b.active_count - a.active_count || b.overdue_count - a.overdue_count || (a.user_id < b.user_id ? -1 : 1))
    : null;

  return {
    counts,
    by_stage: stagesOk ? [...stages.values()] : null,
    by_status: byStatus,
    by_priority: prioritiesOk ? priorities : null,
    open_urgent: prioritiesOk ? openUrgent : null,
    capacity,
    unassigned_active: capacityOk ? unassigned : null,
    boards_total: boards.ids.length,
    boards_failed: failed,
  };
}
