/** Quais demandas aparecem em um projeto: as adicionadas a ele mais as dos quadros vinculados só a ele. */
export interface BoardLinkRow { project_id: string; board_id: string; valid_from?: string | null; valid_to?: string | null }

const day = (iso: string) => iso.substring(0, 10);
const inForce = (l: BoardLinkRow, todayISO: string) =>
  (!l.valid_from || day(l.valid_from) <= day(todayISO)) && (!l.valid_to || day(l.valid_to) >= day(todayISO));

/**
 * Quadros cujas demandas entram inteiras no projeto: vínculo em vigor hoje e nenhum outro projeto
 * com o mesmo quadro em vigor — quadro em vários projetos mostra só as demandas adicionadas a cada um.
 */
export function exclusiveBoardIds(links: BoardLinkRow[], projectId: string, todayISO: string): string[] {
  const open = links.filter((l) => inForce(l, todayISO));
  const mine = [...new Set(open.filter((l) => l.project_id === projectId).map((l) => l.board_id))];
  return mine.filter((b) => !open.some((l) => l.board_id === b && l.project_id !== projectId));
}

/** Demandas do projeto, sem repetir: adicionadas manualmente ou de um quadro exclusivo. */
export function projectDemands<T extends { id: string; board_id: string }>(demands: T[], explicitIds: string[], boardIds: string[]): T[] {
  const ids = new Set(explicitIds), boards = new Set(boardIds);
  return demands.filter((d) => ids.has(d.id) || boards.has(d.board_id));
}
