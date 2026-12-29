import { defineTool } from "@lovable.dev/mcp-js";
import { idempotentWrite, unprotected, zIdempotencyKey, NO_KEY_WARNING } from "../../_shared/idempotency";
import { openPage, project, zPage, zView } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { okCreated, okDeleted, fromPgError, requireAuth } from "../../_shared/envelope";
import { affectedRow, noEffect } from "../../_shared/effect";
import { zUuid } from "../../_shared/zod-common";

export const listCommentsTool = defineTool({
  name: "list_comments",
  title: "List comments",
  description: "List comments/messages on a demand chat. The first page holds the most recent messages, in chronological order; next_cursor continues into older messages. Use view: 'summary' for compact rows. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { demand_id: zUuid, ...zPage(), view: zView },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_comments", table: "demand_interactions", sort: { column: "created_at", ascending: false },
      userId: ctx.getUserId(), filters: { demand_id }, input: { limit, cursor, include_total }, defaultLimit: 50,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("demand_interactions").select("id, demand_id, user_id, content, interaction_type, channel, metadata, created_at, profiles(id, full_name, avatar_url)", { count: page.countMode }).eq("demand_id", demand_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("comments", data ?? [], { map: (row) => project(row, view, ["id", "user_id", "content", "interaction_type", "created_at"]), reverse: true, total: count });
  },
});

export const postCommentTool = defineTool({
  name: "post_comment",
  title: "Post comment",
  description: "Publish a comment on a demand. Use `internal: true` for internal channel. Send `idempotency_key` so a retried call does not post the comment twice.",
  inputSchema: {
    demand_id: zUuid,
    content: z.string().min(1).max(10000),
    internal: z.boolean().optional().describe("If true, restricts to internal channel."),
    idempotency_key: zIdempotencyKey,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { demand_id, content, internal, idempotency_key } = input;
    const client = sb(ctx);
    const row = { demand_id, content, interaction_type: "comment", channel: internal ? "internal" : "general" };
    if (idempotency_key) {
      // A equipe da chave vem da demanda, lida com as políticas da conta.
      const read = await client.from("demands").select("id, team_id").eq("id", demand_id).maybeSingle();
      if (read.error) return fromPgError(read.error);
      if (!read.data) return noEffect("a demanda");
      const w = await idempotentWrite(client, { teamId: read.data.team_id, operation: "post_comment", args: { row }, key: idempotency_key, input });
      if ("error" in w) return w.error;
      return okCreated({ comment: w.result.row ?? null, idempotency: w.idempotency });
    }
    const { data, error } = await client.from("demand_interactions").insert({ ...row, user_id: ctx.getUserId() }).select().maybeSingle();
    if (error) return fromPgError(error);
    return okCreated({ comment: data, idempotency: unprotected() }, { warnings: [NO_KEY_WARNING] });
  },
});

export const deleteCommentTool = defineTool({
  name: "delete_comment",
  title: "Delete comment",
  description: "Delete a comment. Only its author can delete it.",
  inputSchema: { comment_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ comment_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("demand_interactions").delete().eq("id", comment_id).select("id");
    if (error) return fromPgError(error);
    if (!affectedRow(data)) return noEffect("o comentário");
    return okDeleted(comment_id);
  },
});
