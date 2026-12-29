import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, project, zPage, zView } from "../../_shared/pagination";
import { z } from "zod";
import { sb, type Json } from "../../_shared/supabase";
import { ok, okUpdated, fromPgError, requireAuth } from "../../_shared/envelope";
import { applyState } from "../../_shared/effect";
import { zUuid } from "../../_shared/zod-common";

export const listNotificationsTool = defineTool({
  name: "list_notifications",
  title: "List my notifications",
  description: "List the signed-in user's notifications, newest first (optionally only unread). Use view: 'summary' for compact rows. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { only_unread: z.boolean().optional(), ...zPage(), view: zView },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ only_unread, limit, cursor, include_total, view }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_notifications", table: "notifications", sort: { column: "created_at", ascending: false },
      userId: ctx.getUserId(), filters: { only_unread: !!only_unread }, input: { limit, cursor, include_total }, defaultLimit: 50,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("notifications").select("*", { count: page.countMode }).eq("user_id", ctx.getUserId());
    if (only_unread) q = q.eq("read", false);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("notifications", data ?? [], { map: (row) => project(row, view, ["id", "title", "type", "read", "link", "created_at"]), total: count });
  },
});

export const markNotificationReadTool = defineTool({
  name: "mark_notification_read",
  title: "Mark notification as read",
  description: "Mark a single notification as read.",
  inputSchema: { notification_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ notification_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const r = await applyState(sb(ctx), {
      table: "notifications", match: { id: notification_id, user_id: ctx.getUserId()! }, patch: { read: true },
      isApplied: (row) => row.read === true, resource: "a notificação",
    });
    if ("response" in r) return r.response;
    return okUpdated({ notification: r.row, effect: r.effect });
  },
});

export const markAllReadTool = defineTool({
  name: "mark_all_read",
  title: "Mark all notifications as read",
  description: "Mark every unread notification for the user as read.",
  inputSchema: {},
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async (_i, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { error, count } = await sb(ctx).from("notifications").update({ read: true }, { count: "exact" })
      .eq("user_id", ctx.getUserId()).eq("read", false);
    if (error) return fromPgError(error);
    return ok({ success: true, updated: count ?? 0 });
  },
});

export const getNotificationPreferencesTool = defineTool({
  name: "get_notification_preferences",
  title: "Get notification preferences",
  description: "Fetch the user's notification preferences (channels, deadlines, approvals).",
  inputSchema: {},
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (_i, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("user_preferences")
      .select("preference_key, preference_value").eq("user_id", ctx.getUserId())
      .in("preference_key", ["notifications", "deadline_reminders", "email_notifications", "push_notifications"]);
    if (error) return fromPgError(error);
    const prefs: Record<string, unknown> = {};
    for (const row of data ?? []) prefs[row.preference_key] = row.preference_value;
    return ok({ preferences: prefs });
  },
});

export const updateNotificationPreferencesTool = defineTool({
  name: "update_notification_preferences",
  title: "Update notification preferences",
  description: "Update one or more notification preference keys.",
  inputSchema: {
    preferences: z.record(z.string().max(80), z.any()).describe("Map of preference_key -> value. Keys: notifications, deadline_reminders, email_notifications, push_notifications."),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ preferences }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const rows = Object.entries(preferences).map(([k, v]) => ({
      user_id: ctx.getUserId(), preference_key: k, preference_value: v as Json,
    }));
    const { data, error } = await client.from("user_preferences").upsert(rows, { onConflict: "user_id,preference_key" }).select();
    if (error) return fromPgError(error);
    return ok({ success: true, updated: data ?? [] });
  },
});
