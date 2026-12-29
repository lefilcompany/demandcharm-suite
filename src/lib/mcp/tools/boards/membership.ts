/**
 * MCP-23 — participação em quadro: incluir, trocar papel e retirar são três comandos distintos.
 *
 *  - incluir nunca altera o papel de quem já participa (mesmo papel → estado já aplicado; outro → CONFLICT);
 *  - trocar papel e retirar gravam só se o papel ainda for o lido (condição na própria gravação);
 *  - o quadro mantém pelo menos um administrador: rebaixar ou retirar um administrador passa pela função
 *    `mcp_change_board_member`, que confere a contagem na mesma transação, em fila por quadro.
 *
 * `membershipOutcome` decide, só com leituras, se a chamada já tem resposta (recusa ou estado já aplicado);
 * a autorização a usa antes de pedir confirmação e o handler a repete antes de gravar.
 */
import type { Db, Enum, Row } from "../../_shared/supabase";
import { err, fromPgError, okCreated, okUpdated } from "../../_shared/envelope";
import { noEffect } from "../../_shared/effect";
import { urls } from "../../_shared/urls";

export type BoardRole = Enum<"team_role">;
export type MembershipTool = "add_board_member" | "update_board_member_role" | "remove_board_member";
export const MEMBERSHIP_TOOLS: readonly string[] = ["add_board_member", "update_board_member_role", "remove_board_member"];
export const MEMBER_FIELDS = "id, board_id, user_id, role, added_by, joined_at";
export const MEMBERSHIP_RESOURCE = "o integrante do quadro";
type Member = Pick<Row<"board_members">, "id" | "board_id" | "user_id" | "role" | "added_by" | "joined_at">;
/** Só respostas montadas pelo envelope: sucesso (`okCreated`/`okUpdated`) ou erro de negócio. */
type Result = ReturnType<typeof err> | ReturnType<typeof okCreated>;

export type MembershipState = {
  board: { id: string; name: string; team_id: string };
  person: { user_id: string; full_name: string | null };
  member: Member | null;
};
/** Próximo passo quando a chamada ainda não tem resposta. `guarded` = precisa da conferência do último administrador. */
export type MembershipPlan = { state: MembershipState; expected: BoardRole | null; guarded: boolean };

const ROLE_LABEL: Record<string, string> = { admin: "administrador", moderator: "coordenador", executor: "agente", requester: "solicitante" };
export const roleLabel = (role: unknown) => ROLE_LABEL[String(role)] ?? String(role);
const refusal = (out: ReturnType<typeof err>) => ({ ...out, structuredContent: { ...out.structuredContent, effect: "none" as const } });
const NOTHING = "Nada foi alterado.";

export const describeTarget = (s: MembershipState) => ({
  board: { id: s.board.id, name: s.board.name },
  person: { user_id: s.person.user_id, full_name: s.person.full_name },
});

export function lastAdminRefusal(s: MembershipState) {
  return refusal(err(
    "PERMISSION_DENIED",
    `O quadro "${s.board.name}" ficaria sem administrador: esta pessoa é a única administradora dele. ${NOTHING}`,
    { recovery: ["Promover outra pessoa do quadro a administrador com update_board_member_role e repetir o pedido"], hint: "Todo quadro mantém pelo menos um administrador." },
  ));
}
export function staleMembership() {
  return refusal(err(
    "CONFLICT",
    `A participação desta pessoa no quadro mudou depois da leitura (outra alteração chegou antes). ${NOTHING}`,
    { recovery: ["Consultar list_board_members e decidir de novo com o papel atual"] },
  ));
}
export function guardUnavailable() {
  return refusal(err(
    "UNSUPPORTED",
    `Rebaixar ou retirar um administrador de quadro pelo MCP depende de uma função de banco ainda não instalada. ${NOTHING}`,
    { recovery: ["Usar a interface do SoMA+", "Pedir ao responsável técnico a instalação de docs/mcp/sql/MCP-23-ultimo-administrador-do-quadro.sql"] },
  ));
}
export function externalOnlyRequester() {
  return refusal(err("VALIDATION", `Integrantes externos (clientes) só podem ser solicitantes no quadro. ${NOTHING}`, { recovery: ["Manter o papel de solicitante"] }));
}

export async function readMembership(client: Db, boardId: string, userId: string): Promise<MembershipState | { response: Result }> {
  const board = await client.from("boards").select("id, name, team_id").eq("id", boardId).maybeSingle();
  if (board.error) return { response: fromPgError(board.error) };
  if (!board.data) return { response: noEffect("o quadro") };
  const member = await client.from("board_members").select(MEMBER_FIELDS).eq("board_id", boardId).eq("user_id", userId).maybeSingle();
  if (member.error) return { response: fromPgError(member.error) };
  const profile = await client.from("profiles").select("id, full_name").eq("id", userId).maybeSingle();
  if (profile.error) return { response: fromPgError(profile.error) };
  return { board: board.data, person: { user_id: userId, full_name: profile.data?.full_name ?? null }, member: member.data ?? null };
}

/** Administradores do quadro que a conta enxerga. Ler menos do que existe só torna a recusa mais provável. */
async function adminCount(client: Db, boardId: string): Promise<number | { response: Result }> {
  const { data, error } = await client.from("board_members").select("user_id").eq("board_id", boardId).eq("role", "admin");
  if (error) return { response: fromPgError(error) };
  return (data ?? []).length;
}

/** Resposta que a chamada já tem (sem gravar) ou o plano de gravação. */
export async function membershipOutcome(
  tool: MembershipTool, client: Db, args: { board_id: string; user_id: string; role?: BoardRole },
): Promise<{ response: Result } | MembershipPlan> {
  const state = await readMembership(client, args.board_id, args.user_id);
  if ("response" in state) return state;
  const current = state.member;
  const open_url = urls.board(state.board.id);

  if (tool === "add_board_member") {
    if (current) {
      if (current.role === args.role) {
        return { response: okCreated({ member: current, effect: "already_applied", already_member: true, ...describeTarget(state) }, { open_url }) };
      }
      return { response: refusal(err(
        "CONFLICT",
        `A pessoa já participa do quadro "${state.board.name}" como ${roleLabel(current.role)}. Incluir nunca troca o papel de quem já participa. ${NOTHING}`,
        { recovery: ["Se a intenção é trocar o papel, usar update_board_member_role", "Manter o papel atual"] },
      )) };
    }
    // Só integrantes da equipe do quadro entram nele; pessoa de outra equipe e pessoa inexistente recebem a mesma recusa.
    const team = await client.from("team_members").select("user_id").eq("team_id", state.board.team_id).eq("user_id", args.user_id);
    if (team.error) return { response: fromPgError(team.error) };
    if (!(team.data ?? []).length) return { response: noEffect("a pessoa, como integrante da equipe deste quadro,") };
    return { state, expected: null, guarded: false };
  }

  if (!current) return { response: noEffect(MEMBERSHIP_RESOURCE) };
  if (tool === "update_board_member_role" && current.role === args.role) {
    return { response: okUpdated({ member: current, previous_role: current.role, effect: "already_applied", ...describeTarget(state) }, { open_url }) };
  }
  const losesAdmin = current.role === "admin";
  if (losesAdmin) {
    const admins = await adminCount(client, state.board.id);
    if (typeof admins !== "number") return admins;
    if (admins <= 1) return { response: lastAdminRefusal(state) };
  }
  return { state, expected: current.role, guarded: losesAdmin };
}

type Applied = { member: Member } | { response: Result };

/** Sem linha afetada: o vínculo mudou desde a leitura (CONFLICT) ou a conta não pode alterá-lo (mesma recusa de inexistente). */
async function nothingApplied(client: Db, plan: MembershipPlan): Promise<{ response: Result }> {
  const now = await client.from("board_members").select("role").eq("board_id", plan.state.board.id).eq("user_id", plan.state.person.user_id).maybeSingle();
  if (now.error) return { response: fromPgError(now.error) };
  return { response: now.data?.role === plan.expected ? noEffect(MEMBERSHIP_RESOURCE) : staleMembership() };
}

/** Troca de papel (`role`) ou retirada (`role` = null), só se o papel ainda for o lido. */
export async function applyMembershipChange(client: Db, plan: MembershipPlan, role: BoardRole | null): Promise<Applied> {
  const { board, person } = plan.state;
  const expected = plan.expected as BoardRole;
  if (plan.guarded) {
    const { data, error } = await client.rpc("mcp_change_board_member", {
      p_board_id: board.id, p_user_id: person.user_id, p_expected_role: expected, ...(role ? { p_new_role: role } : {}),
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") return { response: guardUnavailable() };
      if (/LAST_BOARD_ADMIN/.test(error.message ?? "")) return { response: lastAdminRefusal(plan.state) };
      if (/externos/i.test(error.message ?? "")) return { response: externalOnlyRequester() };
      return { response: fromPgError(error) };
    }
    const out = (data ?? {}) as { applied?: boolean; member?: Member };
    if (out.applied !== true || !out.member) return nothingApplied(client, plan);
    return { member: out.member };
  }
  const { data, error } = role
    ? await client.from("board_members").update({ role }).eq("board_id", board.id).eq("user_id", person.user_id).eq("role", expected).select(MEMBER_FIELDS)
    : await client.from("board_members").delete().eq("board_id", board.id).eq("user_id", person.user_id).eq("role", expected).select(MEMBER_FIELDS);
  if (error) return { response: /externos/i.test(error.message ?? "") ? externalOnlyRequester() : fromPgError(error) };
  const row = (data ?? [])[0];
  if (!row) return nothingApplied(client, plan);
  return { member: row };
}
