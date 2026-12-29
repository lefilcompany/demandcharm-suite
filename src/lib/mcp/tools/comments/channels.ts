/**
 * MCP-30 — canais da conversa de uma demanda.
 *
 * `demand_interactions` guarda, na mesma tabela, comentários escritos por pessoas e eventos do histórico
 * (mudança de etapa, atribuição, atualização, pedido de ajuste). O canal `internal` é só de quem trabalha
 * no quadro (administrador, coordenador, agente); solicitantes ficam no `general`.
 *
 * A regra do banco (`can_view_demand_channel`, SECURITY DEFINER) continua valendo. Aqui o MCP lê o papel de
 * quem chama na própria participação e aplica o canal como filtro da consulta, antes da paginação e da
 * contagem — função de banco nunca é a única barreira.
 */
import type { Db } from "../../_shared/supabase";
import { err, fromPgError } from "../../_shared/envelope";

export const CHANNELS = ["general", "internal"] as const;
export type Channel = (typeof CHANNELS)[number];
export const COMMENT_TYPE = "comment";
/** Papéis que participam do canal interno (os mesmos de `can_view_demand_channel`). */
export const INTERNAL_ROLES: readonly string[] = ["admin", "moderator", "executor"];

export const CHANNEL_LABEL: Record<Channel, string> = { general: "Geral", internal: "Interno" };
export const AUDIENCE: Record<Channel, string> = {
  general: "Todas as pessoas que enxergam a demanda, incluindo solicitantes (clientes) do quadro.",
  internal: "Só administradores, coordenadores e agentes do quadro. Solicitantes (clientes) não veem.",
};

/** Comentário é o que uma pessoa escreveu na conversa; todo o resto é evento do histórico. */
export const kindOf = (interactionType: unknown): "comment" | "event" => (interactionType === COMMENT_TYPE ? "comment" : "event");

type Args = Record<string, unknown>;
/** Canal pedido na publicação: `channel` ou o alias `internal`; sem nenhum, Geral. `null` quando os dois se contradizem. */
export function requestedChannel(args: Args): { channel: Channel; defaulted: boolean } | null {
  const named = args.channel === "general" || args.channel === "internal" ? args.channel : undefined;
  const alias: Channel | undefined = args.internal === true ? "internal" : args.internal === false ? "general" : undefined;
  if (named && alias && named !== alias) return null;
  const channel = named ?? alias;
  return { channel: channel ?? "general", defaulted: channel === undefined };
}

/** Texto do comentário sem espaços nas pontas; vazio quando só havia espaços. */
export const cleanContent = (content: unknown): string => (typeof content === "string" ? content.trim() : "");

export const BLANK_CONTENT = "O texto do comentário está em branco depois de remover os espaços. Nada foi publicado.";
export const CHANNEL_CONFLICT = "`channel` e `internal` pedem canais diferentes. Informe só um. Nada foi publicado.";
export const INTERNAL_DENIED = "O canal interno é só de administradores, coordenadores e agentes do quadro.";

type Failure = ReturnType<typeof err>;
export type ChannelAccess = { role: string | null; internal: boolean; visible: Channel[] };

/** Canais que a conta alcança em um quadro, pelo papel lido na própria participação. */
export async function channelAccess(client: Db, boardId: string | null, userId: string): Promise<ChannelAccess | { response: Failure }> {
  let role: string | null = null;
  if (boardId) {
    const { data, error } = await client.from("board_members").select("role").eq("board_id", boardId).eq("user_id", userId).maybeSingle();
    if (error) return { response: fromPgError(error) };
    role = data?.role ?? null;
  }
  const internal = role !== null && INTERNAL_ROLES.includes(role);
  return { role, internal, visible: internal ? [...CHANNELS] : ["general"] };
}

export const demandNotFound = () => err("NOT_FOUND", "A demanda não existe ou não está visível para sua conta. Nada foi lido.", {
  recovery: ["Conferir o ID com list_demands ou search_demands"],
});
export const internalReadDenied = () => err("PERMISSION_DENIED", `${INTERNAL_DENIED} Nenhuma mensagem nem contagem desse canal foi lida.`, {
  recovery: ["Consultar o canal Geral (channel: \"general\")"],
});
