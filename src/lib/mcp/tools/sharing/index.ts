import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb, type Row } from "../../_shared/supabase";
import { okCreated, okDeleted, err, fromPgError, requireAuth } from "../../_shared/envelope";
import { affectedRow, noEffect } from "../../_shared/effect";
import { urls } from "../../_shared/urls";
import { zUuid } from "../../_shared/zod-common";

/** Colunas que podem sair do banco. O segredo (`token`) nunca é lido: só existe na resposta de criação. */
const LINK_META = "id, demand_id, created_by, created_at, expires_at, is_active, auto_join_board";
const AUTO_JOIN_ROLES = ["admin", "moderator"];
const HOUR = 3600_000;
/** Validades oferecidas pelo produto na tela de compartilhamento. */
const EXPIRES_IN_MS: Record<string, number | null> = { "1h": HOUR, "24h": 24 * HOUR, "7d": 7 * 24 * HOUR, "30d": 30 * 24 * HOUR, never: null };

type LinkMeta = Pick<Row<"demand_share_tokens">, "id" | "demand_id" | "created_by" | "created_at" | "expires_at" | "is_active" | "auto_join_board">;

const linkState = (l: LinkMeta, now: number) =>
  !l.is_active ? "revoked" : l.expires_at && new Date(l.expires_at).getTime() <= now ? "expired" : "active";

const toLinkJson = (l: LinkMeta, now: number) => ({
  id: l.id, demand_id: l.demand_id, created_by: l.created_by, created_at: l.created_at,
  expires_at: l.expires_at ?? null, is_active: l.is_active, auto_join_board: l.auto_join_board, state: linkState(l, now),
});

/** Segredo do link, gerado no servidor do MCP (o banco não gera): 24 bytes aleatórios, como no aplicativo. */
function generateShareSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/** Erro do banco sem nenhum valor reutilizável: o segredo é removido antes de montar a resposta. */
function safeDbError(e: { message?: string; code?: string; details?: string }, secret: string) {
  return fromPgError({ code: e.code, message: (e.message ?? "Database error").split(secret).join("[oculto]") });
}

export const createDemandShareTokenTool = defineTool({
  name: "create_demand_share_token",
  title: "Create demand share link",
  description:
    "Create a public link for a demand: anyone holding the link can read the demand WITHOUT signing in. Requires " +
    "`confirm_public_access: true` and an explicit validity (`expires_in` or `expires_at`). Only one active link per " +
    "demand: revoke the current one before issuing another. `auto_join_board` is off by default; turning it on lets " +
    "signed-in team members who open the link join the board, and requires `confirm_auto_join: true` plus being board " +
    "admin/coordinator or team admin. The link (`share_url`) is returned only in this response and cannot be read again.",
  inputSchema: {
    demand_id: zUuid,
    confirm_public_access: z.boolean().optional()
      .describe("Must be true: the user confirmed that anyone with the link can read this demand without signing in."),
    expires_in: z.enum(["1h", "24h", "7d", "30d", "never"]).optional()
      .describe("Validity of the link. Use \"never\" only when the user explicitly asked for a link that does not expire."),
    expires_at: z.string().datetime({ offset: true }).optional().describe("Custom expiry (future instant). Alternative to expires_in."),
    auto_join_board: z.boolean().optional().describe("Default false. Lets team members who open the link join the board."),
    confirm_auto_join: z.boolean().optional().describe("Must be true to turn auto_join_board on."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  handler: async ({ demand_id, confirm_public_access, expires_in, expires_at, auto_join_board, confirm_auto_join }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const NOTHING = "Nenhum link foi criado.";
    if (confirm_public_access !== true) {
      return err("VALIDATION", `Um link público deixa qualquer pessoa com o endereço ver a demanda sem login. Confirme com o usuário e repita com confirm_public_access: true. ${NOTHING}`);
    }
    if ((expires_in === undefined) === (expires_at === undefined)) {
      return err("VALIDATION", `Informe a validade do link: expires_in (1h, 24h, 7d, 30d ou never) ou expires_at, apenas um dos dois. ${NOTHING}`);
    }
    const now = Date.now();
    let expiresAt: string | null;
    if (expires_at !== undefined) {
      const instant = new Date(expires_at).getTime();
      if (!Number.isFinite(instant) || instant <= now) return err("VALIDATION", `expires_at precisa ser uma data futura. ${NOTHING}`);
      expiresAt = new Date(instant).toISOString();
    } else {
      const ms = EXPIRES_IN_MS[expires_in as string];
      expiresAt = ms === null ? null : new Date(now + ms).toISOString();
    }
    const autoJoin = auto_join_board === true;
    if (autoJoin && confirm_auto_join !== true) {
      return err("VALIDATION", `O ingresso automático adiciona ao quadro, como agente, qualquer integrante da equipe que abrir o link. Confirme com o usuário e repita com confirm_auto_join: true. ${NOTHING}`);
    }

    // Leitura com as políticas da conta: demanda invisível e inexistente recebem a mesma recusa.
    const client = sb(ctx);
    const userId = ctx.getUserId() as string;
    const read = await client.from("demands").select("id, board_id, team_id").eq("id", demand_id).maybeSingle();
    if (read.error) return fromPgError(read.error);
    const demand = read.data;
    if (!demand) return noEffect("a demanda");

    if (autoJoin) {
      // Mesma regra da tela: só administrador ou coordenador do quadro, ou administrador da equipe.
      const board = await client.from("board_members").select("role").eq("board_id", demand.board_id).eq("user_id", userId);
      if (board.error) return fromPgError(board.error);
      let allowed = (board.data ?? []).some((m) => AUTO_JOIN_ROLES.includes(m.role));
      if (!allowed) {
        const team = await client.from("team_members").select("role").eq("team_id", demand.team_id).eq("user_id", userId);
        if (team.error) return fromPgError(team.error);
        allowed = (team.data ?? []).some((m) => m.role === "admin");
      }
      if (!allowed) {
        return err("PERMISSION_DENIED", `Só administradores e coordenadores do quadro podem ligar o ingresso automático. ${NOTHING}`, {
          recovery: ["Repetir sem auto_join_board", "Pedir a um administrador do quadro"],
        });
      }
    }

    // Um link ativo por demanda, como na tela. O link existente não pode ser lido de novo.
    const existing = await client.from("demand_share_tokens").select(LINK_META).eq("demand_id", demand_id).eq("is_active", true);
    if (existing.error) return fromPgError(existing.error);
    const active = (existing.data ?? []).find((l) => linkState(l, now) === "active");
    if (active) {
      return err("VALIDATION",
        `Esta demanda já tem um link público ativo (id ${active.id}, ${active.expires_at ? `expira em ${active.expires_at}` : "sem expiração"}). ` +
        `O endereço dele não pode ser exibido de novo: revogue-o com revoke_demand_share_token para emitir outro. ${NOTHING}`,
        { recovery: ["Usar revoke_demand_share_token e repetir", "Copiar o link existente pela tela da demanda no SoMA+"] });
    }

    const secret = generateShareSecret();
    const { data, error } = await client.from("demand_share_tokens")
      .insert({ demand_id, token: secret, created_by: userId, expires_at: expiresAt, auto_join_board: autoJoin })
      .select(LINK_META).maybeSingle();
    if (error) return safeDbError(error, secret);
    const row: LinkMeta | null = affectedRow(data);
    if (!row) return noEffect("a demanda");

    const warnings = [
      "Qualquer pessoa com este link vê a demanda sem login. O endereço só aparece nesta resposta: entregue-o ao usuário e não o guarde.",
    ];
    if (expiresAt === null) warnings.push("Este link não expira: ele vale até ser revogado.");
    if (autoJoin) warnings.push("Ingresso automático ligado: integrantes da equipe que abrirem o link entram no quadro como agentes.");
    return okCreated({ effect: "confirmed", token: toLinkJson(row, now), share_url: urls.sharedDemand(secret) }, { warnings });
  },
});

export const listDemandShareTokensTool = defineTool({
  name: "list_demand_share_tokens",
  title: "List demand share links",
  description:
    "List the public links of a demand: id, dates, creator, auto-join flag and state (active, expired, revoked). " +
    "The link address itself is never returned here; it is shown only when the link is created.",
  inputSchema: { demand_id: zUuid, ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_demand_share_tokens", table: "demand_share_tokens", sort: { column: "created_at", ascending: true },
      userId: ctx.getUserId(), filters: { demand_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    const client = sb(ctx);
    const read = await client.from("demands").select("id").eq("id", demand_id).maybeSingle();
    if (read.error) return fromPgError(read.error);
    if (!read.data) return err("NOT_FOUND", "Demanda não encontrada ou não visível para sua conta.");
    const { data, error, count } = await page.apply(
      client.from("demand_share_tokens").select(LINK_META, { count: page.countMode }).eq("demand_id", demand_id),
    );
    if (error) return fromPgError(error);
    const now = Date.now();
    return page.close("tokens", data ?? [], { map: (l) => toLinkJson(l, now), total: count });
  },
});

export const revokeDemandShareTokenTool = defineTool({
  name: "revoke_demand_share_token",
  title: "Revoke demand share link",
  description: "Revoke (delete) a demand share token.",
  inputSchema: { token_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ token_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("demand_share_tokens").delete().eq("id", token_id).select("id");
    if (error) return fromPgError(error);
    if (!affectedRow(data)) return noEffect("o link de compartilhamento");
    return okDeleted(token_id);
  },
});
