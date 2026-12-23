// Pure request parsing for the integration API v1 (teams and projects lists).
import { z } from "npm:zod@3";

export type Resource = "teams" | "projects";

/** Last path segment after the function name: /integration-api-v1/teams -> "teams". */
export function parseResource(pathname: string): Resource | null {
  const parts = pathname.split("/").filter(Boolean);
  const at = parts.lastIndexOf("integration-api-v1");
  const rest = at >= 0 ? parts.slice(at + 1) : parts;
  if (rest.length !== 1) return null;
  return rest[0] === "teams" || rest[0] === "projects" ? rest[0] : null;
}

const CursorShape = z.object({ c: z.string().datetime({ offset: true }), i: z.string().uuid() });
export type Cursor = { created_at: string; id: string };

export function encodeCursor(cursor: Cursor): string {
  return btoa(JSON.stringify({ c: cursor.created_at, i: cursor.id })).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function decodeCursor(raw: string): Cursor | null {
  try {
    const b64 = raw.replaceAll("-", "+").replaceAll("_", "/");
    const parsed = CursorShape.safeParse(JSON.parse(atob(b64)));
    return parsed.success ? { created_at: parsed.data.c, id: parsed.data.i } : null;
  } catch {
    return null;
  }
}

const Query = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  cursor: z.string().min(1).max(400).optional(),
  updated_since: z.string().datetime({ offset: true }).optional(),
  team_id: z.string().uuid().optional(),
}).strict();

export type ListParams = { limit: number; cursor: Cursor | null; updatedSince: string | null; teamId: string | null };

/** Returns the validated params, or null when any parameter is invalid or not accepted by the resource. */
export function parseListParams(resource: Resource, search: URLSearchParams): ListParams | null {
  const raw: Record<string, string> = {};
  for (const [k, v] of search.entries()) {
    if (k in raw) return null;
    raw[k] = v;
  }
  if (resource === "teams" && "team_id" in raw) return null;
  const parsed = Query.safeParse(raw);
  if (!parsed.success) return null;
  const cursor = parsed.data.cursor ? decodeCursor(parsed.data.cursor) : null;
  if (parsed.data.cursor && !cursor) return null;
  return { limit: parsed.data.limit, cursor, updatedSince: parsed.data.updated_since ?? null, teamId: parsed.data.team_id ?? null };
}

export type KeyRow = { id: string; permissions: unknown; is_active: boolean; expires_at: string | null };

/** A key is usable for a resource only when active, not expired and holding `<resource>.read`. */
export function keyAllows(key: KeyRow | null, resource: Resource, now: Date = new Date()): boolean {
  if (!key || !key.is_active) return false;
  if (key.expires_at && new Date(key.expires_at) <= now) return false;
  const perms = (key.permissions ?? {}) as Record<string, unknown>;
  return perms[`${resource}.read`] === true;
}
