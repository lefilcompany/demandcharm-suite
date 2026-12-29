import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { ok, okCreated, okUpdated, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { applyState, noEffect } from "../../_shared/effect";
import { urls } from "../../_shared/urls";
import { zUuid, definedOnly } from "../../_shared/zod-common";

export const listNotesTool = defineTool({
  name: "list_notes",
  title: "List notes",
  description: "List notes accessible to the user in a team, most recently updated first. Rows are compact (no content); use get_note for the detail. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { team_id: zUuid, include_archived: z.boolean().optional(), ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ team_id, include_archived, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_notes", table: "notes", sort: { column: "updated_at", ascending: false },
      userId: ctx.getUserId(), filters: { team_id, include_archived: !!include_archived }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("notes").select("id, title, icon, cover_url, archived, is_public, tags, parent_id, updated_at, created_at, created_by", { count: page.countMode }).eq("team_id", team_id);
    if (!include_archived) q = q.eq("archived", false);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("notes", data ?? [], { total: count });
  },
});

export const getNoteTool = defineTool({
  name: "get_note",
  title: "Get note",
  description: "Fetch a note by id with its full content.",
  inputSchema: { note_id: zUuid },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ note_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("notes").select("*").eq("id", note_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return err("NOT_FOUND", "Note not found");
    return ok({ note: data }, { open_url: urls.note(note_id) });
  },
});

export const createNoteTool = defineTool({
  name: "create_note",
  title: "Create note",
  description: "Create a new note (rich text content).",
  inputSchema: {
    team_id: zUuid,
    title: z.string().min(1).max(300),
    content: z.string().max(200000).optional(),
    icon: z.string().max(20).optional(),
    tags: z.array(z.string()).max(20).optional(),
    parent_id: zUuid.optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("notes").insert({ ...input, created_by: ctx.getUserId() }).select().maybeSingle();
    if (error) return fromPgError(error);
    return okCreated({ note: data }, { open_url: data ? urls.note(data.id) : null });
  },
});

export const updateNoteTool = defineTool({
  name: "update_note",
  title: "Update note",
  description: "Update note title/content/icon/tags.",
  inputSchema: {
    note_id: zUuid,
    title: z.string().min(1).max(300).optional(),
    content: z.string().max(200000).optional(),
    icon: z.string().max(20).optional(),
    tags: z.array(z.string()).max(20).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ note_id, ...fields }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const patch = definedOnly(fields);
    if (!Object.keys(patch).length) return err("VALIDATION", "No fields to update");
    const { data, error } = await sb(ctx).from("notes").update(patch).eq("id", note_id).select().maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return noEffect("a nota");
    return okUpdated({ note: data });
  },
});

export const archiveNoteTool = defineTool({
  name: "archive_note",
  title: "Archive note",
  description: "Archive a note (reversible).",
  inputSchema: { note_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ note_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const r = await applyState(sb(ctx), {
      table: "notes", match: { id: note_id }, patch: { archived: true },
      isApplied: (row) => row.archived === true, resource: "a nota",
    });
    if ("response" in r) return r.response;
    return okUpdated({ note: r.row, effect: r.effect });
  },
});
