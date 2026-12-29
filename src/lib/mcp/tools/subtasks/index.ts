import { defineTool } from "@lovable.dev/mcp-js";
import { idempotentWrite, unprotected, zIdempotencyKey, NO_KEY_WARNING } from "../../_shared/idempotency";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { okCreated, okUpdated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { urls } from "../../_shared/urls";
import { affectedRow, noEffect } from "../../_shared/effect";
import { zUuid } from "../../_shared/zod-common";

export const listSubtasksTool = defineTool({
  name: "list_subtasks",
  title: "List subtasks",
  description: "List the checklist subtasks for a demand, in checklist order. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { demand_id: zUuid, ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_subtasks", table: "demand_subtasks", sort: { column: "sort_order", ascending: true },
      userId: ctx.getUserId(), filters: { demand_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("demand_subtasks").select("*", { count: page.countMode }).eq("demand_id", demand_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("subtasks", data ?? [], { total: count });
  },
});

/**
 * MCP-29 — gravações de subtarefas (itens da lista de uma demanda).
 *
 * O que o banco faz sozinho e o que ele não faz (catálogo lido em 29/12/2026):
 *  - a regra de acesso é "integrante da equipe que enxerga a demanda"; o papel no quadro e a trava de demanda
 *    entregue são conferidos antes do handler (MCP-20), não pelo banco;
 *  - gravação em subtarefa que a conta não alcança volta sem erro e sem linha: só a linha devolvida confirma o efeito;
 *  - não há regra para título em branco nem para posição: a posição padrão é 0 para todo item novo;
 *  - toda alteração troca `updated_at` e é transmitida às telas abertas, mesmo quando grava o valor que já estava:
 *    por isso estado ou título repetido não grava;
 *  - uma exclusão que não encontra a linha (ou que a regra de acesso esconde) volta sem erro.
 */
const SUBTASK_COLS = "id, demand_id, title, completed, sort_order, created_at, updated_at";
const TITLE_MAX = 500;
const zTitle = z.string().min(1).max(TITLE_MAX).describe("Item text. Leading and trailing spaces are removed; a title that is blank after that is refused.");

/** Título como será gravado; null quando sobra vazio. */
export const cleanTitle = (title: string): string | null => {
  const t = String(title ?? "").trim();
  return t.length ? t : null;
};
const blankTitle = (kept: string) => err("VALIDATION", `O título da subtarefa está em branco depois de remover os espaços. ${kept}`, {
  recovery: ["Enviar um título com texto"],
});

export const createSubtaskTool = defineTool({
  name: "create_subtask",
  title: "Create subtask",
  description:
    "Add a checklist item to a demand. The demand must be visible to your account and not in the trash. The title is stored without " +
    "leading/trailing spaces and a blank title is refused. The item goes to the end of the checklist (`subtask.sort_order`). Send " +
    "`idempotency_key` so a retried call does not add the item twice.",
  inputSchema: { demand_id: zUuid, title: zTitle, idempotency_key: zIdempotencyKey },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { demand_id, idempotency_key } = input;
    const title = cleanTitle(input.title);
    if (!title) return blankTitle("Nada foi criado.");
    const client = sb(ctx);
    const extras = { open_url: urls.demand(demand_id) };

    // Demanda lida com as políticas da conta: a equipe da chave e o vínculo vêm dela, nunca da entrada.
    const parent = await client.from("demands").select("id, team_id, archived").eq("id", demand_id).maybeSingle();
    if (parent.error) return fromPgError(parent.error);
    if (!parent.data) return noEffect("a demanda");
    if (parent.data.archived) {
      return err("VALIDATION", "A demanda está na lixeira e não recebe subtarefas. Nada foi criado.", {
        recovery: ["Restaurar a demanda pela Lixeira do quadro, na tela do SoMA+, e repetir a chamada"],
      });
    }

    // Posição inicial: depois do último item, como a tela. Leitura que falha não vira posição 0.
    const last = await client.from("demand_subtasks").select("sort_order").eq("demand_id", demand_id)
      .order("sort_order", { ascending: false }).order("id", { ascending: false }).limit(1);
    if (last.error) return fromPgError(last.error);
    const top = Number(last.data?.[0]?.sort_order);
    const sort_order = last.data?.length && Number.isFinite(top) ? top + 1 : 0;

    if (idempotency_key) {
      const w = await idempotentWrite(client, {
        teamId: parent.data.team_id, operation: "create_subtask", key: idempotency_key,
        args: { row: { demand_id, title, sort_order } },
        // a impressão digital usa o título já limpo: " Item " e "Item" são a mesma intenção
        input: { demand_id, title },
      });
      if ("error" in w) return w.error;
      if (!w.result.row) return err("DB_ERROR", "O banco não devolveu a subtarefa criada; a criação não foi confirmada. Consulte list_subtasks antes de repetir.");
      return okCreated({ subtask: w.result.row, idempotency: w.idempotency }, extras);
    }
    const { data, error } = await client.from("demand_subtasks").insert({ demand_id, title, sort_order }).select(SUBTASK_COLS).maybeSingle();
    if (error) return fromPgError(error);
    const subtask = affectedRow(data);
    if (!subtask) return noEffect("a demanda");
    return okCreated({ subtask, idempotency: unprotected() }, { ...extras, warnings: [NO_KEY_WARNING] });
  },
});

export const toggleSubtaskTool = defineTool({
  name: "toggle_subtask",
  title: "Set subtask completion",
  description:
    "Set a subtask to the desired state: `completed: true` marks it done, `false` reopens it. It is not a flip: when the subtask " +
    "is already in that state nothing is written and `effect` is \"already_applied\".",
  inputSchema: { subtask_id: zUuid, completed: z.boolean().describe("Desired final state, not a flip.") },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ subtask_id, completed }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const read = () => client.from("demand_subtasks").select(SUBTASK_COLS).eq("id", subtask_id).maybeSingle();
    const current = await read();
    if (current.error) return fromPgError(current.error);
    if (!current.data) return noEffect("a subtarefa");
    const extras = { open_url: urls.demand(current.data.demand_id) };
    if (current.data.completed === completed) return okUpdated({ effect: "already_applied", subtask: current.data }, extras);

    // Grava só a partir do estado contrário: de duas chamadas iguais ao mesmo tempo, uma grava.
    const { data, error } = await client.from("demand_subtasks").update({ completed })
      .eq("id", subtask_id).eq("completed", !completed).select(SUBTASK_COLS);
    if (error) return fromPgError(error);
    const subtask = affectedRow(data);
    if (subtask) return okUpdated({ effect: "confirmed", subtask }, extras);
    const again = await read();
    if (again.error) return fromPgError(again.error);
    if (again.data && again.data.completed === completed) return okUpdated({ effect: "already_applied", subtask: again.data }, extras);
    return noEffect("a subtarefa");
  },
});

export const updateSubtaskTool = defineTool({
  name: "update_subtask",
  title: "Update subtask",
  description:
    "Change the title of a subtask. Only the title changes: the ID, the demand, the position and the completion state are kept. " +
    "The title is stored without leading/trailing spaces; a blank title is refused; the same title writes nothing (`effect` \"already_applied\").",
  inputSchema: { subtask_id: zUuid, title: zTitle },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ subtask_id, title: rawTitle }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const title = cleanTitle(rawTitle);
    if (!title) return blankTitle("A subtarefa não foi alterada.");
    const client = sb(ctx);
    const current = await client.from("demand_subtasks").select(SUBTASK_COLS).eq("id", subtask_id).maybeSingle();
    if (current.error) return fromPgError(current.error);
    if (!current.data) return noEffect("a subtarefa");
    const extras = { open_url: urls.demand(current.data.demand_id) };
    if (current.data.title === title) return okUpdated({ effect: "already_applied", subtask: current.data }, extras);

    const { data, error } = await client.from("demand_subtasks").update({ title }).eq("id", subtask_id).select(SUBTASK_COLS);
    if (error) return fromPgError(error);
    const subtask = affectedRow(data);
    if (!subtask) return noEffect("a subtarefa");
    if (subtask.id !== subtask_id) return err("DB_ERROR", "O banco devolveu outro registro; a alteração não foi confirmada. Consulte list_subtasks antes de repetir.");
    return okUpdated({ effect: "confirmed", subtask }, extras);
  },
});

export const deleteSubtaskTool = defineTool({
  name: "delete_subtask",
  title: "Delete subtask",
  description:
    "Delete one subtask. The response carries the deleted item (`subtask`) and its demand, so the target can be checked. Deleting is " +
    "permanent. Repeating the call returns NOT_FOUND with effect \"none\": a second deletion is never reported.",
  inputSchema: { subtask_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ subtask_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    // A linha excluída volta na própria exclusão: sem linha de volta não há exclusão a declarar.
    const { data, error } = await sb(ctx).from("demand_subtasks").delete().eq("id", subtask_id).select(SUBTASK_COLS);
    if (error) return fromPgError(error);
    if (Array.isArray(data) && data.length > 1) return err("DB_ERROR", "O banco informou mais de um registro excluído. Consulte list_subtasks da demanda antes de continuar.");
    const subtask = affectedRow(data);
    if (!subtask || subtask.id !== subtask_id) return noEffect("a subtarefa");
    return okDeleted(subtask_id, { open_url: urls.demand(subtask.demand_id) }, { subtask, demand_id: subtask.demand_id, deleted_count: 1 });
  },
});
