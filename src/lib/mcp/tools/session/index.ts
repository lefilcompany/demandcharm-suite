import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { sb, type Row } from "../../_shared/supabase";
import { definedOnly } from "../../_shared/zod-common";
import { ok, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { applyState } from "../../_shared/effect";
import { urls } from "../../_shared/urls";

export const whoamiTool = defineTool({
  name: "whoami",
  title: "Who am I",
  description: "Return the signed-in SoMA+ user's profile (id, name, email, avatar, job title).",
  inputSchema: {},
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (_i, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("profiles")
      .select("id, full_name, email, avatar_url, job_title, created_at")
      .eq("id", ctx.getUserId()).maybeSingle();
    if (error) return fromPgError(error);
    return ok({ profile: data ?? { id: ctx.getUserId(), email: ctx.getUserEmail() } }, { open_url: urls.profile(ctx.getUserId()!) });
  },
});

export const getProfileTool = defineTool({
  name: "get_profile",
  title: "Get profile",
  description: "Fetch any user's public profile (respects RLS).",
  inputSchema: { user_id: z.string().uuid() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ user_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("profiles")
      .select("id, full_name, avatar_url, job_title")
      .eq("id", user_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!data) return err("NOT_FOUND", "Profile not found");
    return ok({ profile: data }, { open_url: urls.profile(user_id) });
  },
});

/** MCP-21 — o que a edição devolve: só os campos editáveis e a data da alteração. Nada de e-mail, telefone ou dados da conta. */
function toOwnProfile(p: Pick<Row<"profiles">, "id" | "full_name" | "job_title" | "avatar_url" | "updated_at">) {
  return { id: p.id, full_name: p.full_name, job_title: p.job_title, avatar_url: p.avatar_url, updated_at: p.updated_at };
}

export const updateProfileTool = defineTool({
  name: "update_profile",
  title: "Update my profile",
  description: "Update the signed-in user's own profile (name, job title, avatar). Always acts on the connected account: there is no user id argument. Returns only the edited fields; `effect` is `already_applied` when nothing needed to change.",
  inputSchema: {
    full_name: z.string().trim().min(1).max(200).optional(),
    job_title: z.string().trim().max(200).optional(),
    avatar_url: z.string().url().max(2000).refine((u) => /^https:\/\//i.test(u), "avatar_url must be an https:// address").optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    // O alvo é sempre a conta do token; a política do banco também só deixa alterar o próprio perfil.
    const patch = definedOnly({ full_name: input.full_name, job_title: input.job_title, avatar_url: input.avatar_url });
    const fields = Object.keys(patch) as (keyof typeof patch)[];
    if (fields.length === 0) return err("VALIDATION", "No fields to update");
    const r = await applyState(sb(ctx), {
      table: "profiles", match: { id: ctx.getUserId()! }, patch,
      isApplied: (row) => fields.every((f) => row[f] === patch[f]),
      resource: "o perfil", select: "id, full_name, job_title, avatar_url, updated_at",
    });
    if ("response" in r) return r.response;
    return ok({ success: true, effect: r.effect, profile: toOwnProfile(r.row) }, { open_url: urls.profile(ctx.getUserId()!) });
  },
});
