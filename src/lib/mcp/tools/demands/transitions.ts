/**
 * MCP-27 — regras de mover, acompanhar, deixar de acompanhar e arquivar uma demanda.
 *
 * O que o banco faz sozinho e o que ele não faz (conferido no catálogo em 29/12/2026):
 *  - a data da transição só é trocada pelo gatilho quando a etapa muda, mas um valor enviado na gravação é
 *    aceito como veio: por isso `move_demand` nunca envia a data e não grava quando a etapa já é a pedida;
 *  - uma etapa que não está ativa no quadro da demanda não é recusada: o gatilho troca por outra em silêncio
 *    (a de mesmo nome ou a de entrada). A recusa precisa acontecer antes da gravação;
 *  - incluir-ou-atualizar um vínculo com `is_primary: false` rebaixa o responsável;
 *  - a data da lixeira é do gatilho na primeira vez, mas um valor enviado numa repetição a substitui.
 */
import { err, fromPgError } from "../../_shared/envelope";

export const DELIVERED_NAME = "entregue";
export const isDeliveredStage = (name: string | null | undefined) => String(name ?? "").trim().toLowerCase() === DELIVERED_NAME;

export type AssigneeLink = { id: string; demand_id: string; user_id: string; is_primary: boolean; assigned_at: string | null };
export const linkRole = (link: Pick<AssigneeLink, "is_primary">) => (link.is_primary ? "responsible" as const : "follower" as const);

export const KEPT_RESPONSIBLE_WARNING =
  "A pessoa já é a responsável por esta demanda e continua responsável: nada foi gravado. Para trocar o responsável, use assign_demand.";

export function stageRefusal(isLinkId: boolean) {
  return err(
    "VALIDATION",
    isLinkId
      ? "O valor enviado é o ID do vínculo da etapa. Envie o status_id da etapa, como devolvido por list_board_statuses. A demanda não foi movida."
      : "A etapa informada não é uma etapa ativa do quadro desta demanda disponível para o seu papel. A demanda não foi movida.",
    { recovery: ["Consultar list_board_statuses do quadro da demanda e usar o status_id"] },
  );
}

export function trashedRefusal(action: string) {
  return err("VALIDATION", `A demanda está na lixeira: ${action}. Nada foi alterado.`, {
    recovery: ["Restaurar a demanda pela Lixeira do quadro, na tela do SoMA+, e repetir a chamada"],
  });
}

export function deliveredRefusal() {
  const out = err("PERMISSION_DENIED", "A demanda está na etapa Entregue: demandas entregues não são movidas. Nada foi alterado.", {
    recovery: ["Pedir a ação a um administrador ou coordenador do quadro", "Criar uma solicitação"],
  });
  return { ...out, structuredContent: { ...out.structuredContent, effect: "none" as const } };
}

/** Recusas do banco ao mover: o texto do banco pode citar outra demanda, então nunca é repassado. */
export function moveError(e: { message?: string; code?: string }) {
  const message = e.message ?? "";
  if (message.startsWith("BOARD_FROZEN")) {
    return err("VALIDATION", "O projeto deste quadro está inativo: as demandas não mudam de etapa. A demanda não foi movida.", {
      recovery: ["Reativar o projeto na tela do SoMA+"], raw: `${e.code ?? "-"} ${message}`,
    });
  }
  if (/^Subdemanda depende de/.test(message)) {
    return err("VALIDATION", "Esta subdemanda depende de outra que ainda não foi entregue e não pode entrar em Fazendo. A demanda não foi movida.", {
      recovery: ["Consultar as dependências com get_demand", "Concluir antes a demanda da qual esta depende"], raw: `${e.code ?? "-"} ${message}`,
    });
  }
  return fromPgError(e);
}

export function responsibleNotFollower() {
  return err("VALIDATION", "A pessoa informada é a responsável por esta demanda, não uma acompanhante. O responsável não é retirado por aqui. Nada foi alterado.", {
    recovery: ["Trocar o responsável com assign_demand; a pessoa anterior passa a acompanhante e então pode ser retirada"],
  });
}

export function lastParticipant() {
  return err("VALIDATION", "Esta é a única pessoa ligada à demanda e não há responsável marcado: a demanda não fica sem ninguém. Nada foi alterado.", {
    recovery: ["Definir um responsável com assign_demand antes de retirar esta pessoa"],
  });
}

/** Restauração conforme a aplicação: o MCP não restaura; a tela grava `archived = false` e o banco limpa as datas da lixeira. */
export const RESTORE_GUIDE = {
  available_in_mcp: false,
  how: "Na tela do SoMA+: abrir o quadro (Kanban ou Demandas), abrir a Lixeira e escolher Restaurar na demanda. Qualquer integrante do quadro pode restaurar enquanto a demanda não expirar.",
  effect: "A demanda volta às telas ativas na etapa em que estava; a data de envio à lixeira e a data de expiração são apagadas. Enviar de novo à lixeira registra uma nova data.",
  verify: "Chamar get_demand: demand.archived volta a false, com archived_at e trash_expires_at nulos.",
} as const;

export const trashState = (row: { archived_at: string | null; trash_expires_at: string | null }) => ({
  archived_at: row.archived_at ?? null, restorable_until: row.trash_expires_at ?? null,
});
