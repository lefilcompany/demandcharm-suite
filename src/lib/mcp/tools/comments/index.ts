import { defineTool } from "@lovable.dev/mcp-js";
import { idempotentWrite, zIdempotencyKey } from "../../_shared/idempotency";
import { openPage, project, zPage, zView } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { okCreated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { affectedRow, noEffect } from "../../_shared/effect";
import { confirmedIntent } from "../../_shared/authorize";
import { urls } from "../../_shared/urls";
import { zUuid } from "../../_shared/zod-common";
import {
  AUDIENCE, BLANK_CONTENT, CHANNELS, CHANNEL_CONFLICT, COMMENT_TYPE, channelAccess, cleanContent, demandNotFound, internalReadDenied, kindOf,
  requestedChannel,
} from "./channels";

const zChannel = z.enum(CHANNELS).optional();
const SUMMARY = ["id", "user_id", "content", "interaction_type", "kind", "channel", "created_at"] as const;
export const INTENT_WARNING =
  "Sem idempotency_key: a repetição só é reconhecida enquanto for a mesma confirmação. Uma nova confirmação do mesmo texto publica outro comentário.";

export const listCommentsTool = defineTool({
  name: "list_comments",
  title: "List comments",
  description: "List the conversation of a demand. Each row has `kind`: 'comment' (text written by a person) or 'event' (history record: stage change, assignment, update, adjustment request); use `kind: 'comments'` or `kind: 'events'` to read only one of them. `channel` selects 'general' or 'internal'; omitted, every channel this account can read is listed and `channels` says which ones — the internal channel is only for admins, coordinators and agents of the board, and nothing of it (rows or counts) is read for other accounts. The first page holds the most recent messages, in chronological order; next_cursor continues into older messages. Use view: 'summary' for compact rows. Paginated: read `has_more` and send `next_cursor` as `cursor`, with the same filters.",
  inputSchema: {
    demand_id: zUuid,
    channel: zChannel.describe("'general' or 'internal'. Omit to read every channel this account can read."),
    kind: z.enum(["all", "comments", "events"]).optional().describe("'comments' = only text written by people; 'events' = only history records; default 'all'."),
    ...zPage(), view: zView,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, channel, kind = "all", limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const userId = ctx.getUserId();

    // Demanda e papel lidos com as políticas da conta: o canal é decidido antes de qualquer leitura da conversa.
    const demand = await client.from("demands").select("id, board_id").eq("id", demand_id).maybeSingle();
    if (demand.error) return fromPgError(demand.error);
    if (!demand.data) return demandNotFound();
    const access = await channelAccess(client, demand.data.board_id, userId);
    if ("response" in access) return access.response;
    if (channel === "internal" && !access.internal) return internalReadDenied();
    const included = channel ? [channel] : access.visible;

    const opened = openPage({
      tool: "list_comments", table: "demand_interactions", sort: { column: "created_at", ascending: false },
      // Os canais lidos entram na impressão do cursor: se o papel mudar entre as páginas, o cursor deixa de valer.
      userId, filters: { demand_id, channel: channel ?? null, kind, included }, input: { limit, cursor, include_total }, defaultLimit: 50,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    // O filtro de canal e de tipo vai na consulta: paginação e contagem só enxergam o que a conta pode ler.
    let q = client.from("demand_interactions")
      .select("id, demand_id, user_id, content, interaction_type, channel, metadata, created_at, profiles(id, full_name, avatar_url)", { count: page.countMode })
      .eq("demand_id", demand_id).in("channel", included);
    if (kind === "comments") q = q.eq("interaction_type", COMMENT_TYPE);
    if (kind === "events") q = q.neq("interaction_type", COMMENT_TYPE);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("comments", data ?? [], {
      map: (row) => project({ ...row, kind: kindOf(row.interaction_type) }, view, SUMMARY),
      reverse: true, total: count,
      payload: { channels: { requested: channel ?? null, included, internal_access: access.internal }, kind },
    });
  },
});

export const postCommentTool = defineTool({
  name: "post_comment",
  title: "Post comment",
  description: "Publish a comment on a demand's conversation. `channel`: 'general' (read by everyone who sees the demand, including requesters/clients) or 'internal' (only admins, coordinators and agents of the board); omitted, 'general' is used and the confirmation says so. The confirmation shows the destination demand, the channel, who will read it and the exact text. One confirmed call publishes one comment: repeating it with the same confirmation (or the same `idempotency_key`) returns the same comment.",
  inputSchema: {
    demand_id: zUuid,
    content: z.string().min(1).max(10000),
    channel: zChannel.describe("'general' or 'internal'. Default 'general'."),
    internal: z.boolean().optional().describe("Older alias: true = channel 'internal', false = 'general'."),
    idempotency_key: zIdempotencyKey,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { demand_id, idempotency_key } = input;
    const content = cleanContent(input.content);
    if (!content) return err("VALIDATION", BLANK_CONTENT);
    const asked = requestedChannel(input);
    if (!asked) return err("VALIDATION", CHANNEL_CONFLICT);
    const { channel } = asked;

    // Uma publicação é sempre identificada: pela chave de quem chama ou pela confirmação que a autorizou.
    const intent = idempotency_key ? null : await confirmedIntent(ctx);
    const key = idempotency_key ?? intent;
    if (!key) return err("UNSUPPORTED", "A publicação só acontece depois da confirmação da pessoa. Nada foi publicado.");

    const client = sb(ctx);
    // Destino lido com as políticas da conta: a equipe da chave vem da demanda, nunca da entrada.
    const demand = await client.from("demands").select("id, title, team_id, board_id").eq("id", demand_id).maybeSingle();
    if (demand.error) return fromPgError(demand.error);
    if (!demand.data) return noEffect("a demanda");

    // Efeito e registro da chave na mesma transação; quem escreve é a conta do token, imposta pelo banco.
    const row = { demand_id, content, interaction_type: COMMENT_TYPE, channel };
    const w = await idempotentWrite(client, { teamId: demand.data.team_id, operation: "post_comment", args: { row }, key, input: { ...input, content } });
    if ("error" in w) return w.error;
    const saved = w.result.row;
    if (!saved || typeof saved !== "object" || Array.isArray(saved) || typeof saved.id !== "string") {
      return err("DB_ERROR", "O banco não devolveu o comentário criado; o efeito não foi confirmado. Consulte list_comments antes de repetir.");
    }
    return okCreated({
      comment: {
        id: saved.id, demand_id: saved.demand_id ?? demand_id, user_id: saved.user_id ?? null, content: saved.content ?? content,
        interaction_type: saved.interaction_type ?? COMMENT_TYPE, channel: saved.channel ?? channel, created_at: saved.created_at ?? null,
      },
      destination: { demand_id, demand_title: demand.data.title ?? null, board_id: demand.data.board_id ?? null },
      channel, audience: AUDIENCE[channel],
      intent: idempotency_key ? "idempotency_key" : "confirmation",
      idempotency: w.idempotency,
    }, { open_url: urls.demand(demand_id), warnings: idempotency_key ? [] : [INTENT_WARNING] });
  },
});

export const deleteCommentTool = defineTool({
  name: "delete_comment",
  title: "Delete comment",
  description: "Delete a comment from a demand's conversation. Only its author can delete it, and only records of kind 'comment': history events (stage change, assignment, update, adjustment request) are never deleted here. Files sent with the comment stay on the demand (`attachments_kept`). Repeating the call does not report another deletion.",
  inputSchema: { comment_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ comment_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    // Arquivos enviados com a mensagem: o banco só desfaz a ligação; eles continuam na demanda.
    const files = await client.from("demand_attachments").select("id").eq("interaction_id", comment_id);
    if (files.error) return fromPgError(files.error);
    // Tipo e autoria vão na própria exclusão: um evento do histórico ou a mensagem de outra pessoa não é afetada.
    const { data, error } = await client.from("demand_interactions").delete()
      .eq("id", comment_id).eq("interaction_type", COMMENT_TYPE).eq("user_id", ctx.getUserId())
      .select("id, demand_id, channel, interaction_type, created_at");
    if (error) return fromPgError(error);
    const gone = affectedRow(data);
    if (!gone) return noEffect("o comentário");
    const kept = files.data?.length ?? 0;
    return okDeleted(gone.id, {
      open_url: urls.demand(gone.demand_id),
      warnings: kept ? [`${kept} arquivo(s) enviado(s) com o comentário continuam na demanda; para apagá-los use delete_attachment.`] : [],
    }, {
      // Montado campo a campo: o texto apagado não volta na resposta.
      comment: { id: gone.id, demand_id: gone.demand_id, channel: gone.channel, interaction_type: gone.interaction_type, created_at: gone.created_at },
      demand_id: gone.demand_id, deleted_count: 1, attachments_kept: kept,
    });
  },
});
