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

/* ---------- Distribuição das demandas de um quadro compartilhado entre os projetos que o usam ---------- */

export interface BoardDemandRow {
  id: string; number: number | null; title: string; created_at: string; service: string | null; stage: string | null;
  parent_id: string | null; hours: number;
  /** Projetos (entre os que compartilham o quadro) aos quais a demanda foi adicionada. */
  project_ids: string[];
}
export type Situation = "here" | "other" | "both" | "none";
export const SITUATION_LABEL: Record<Situation, string> = {
  here: "Neste projeto", other: "Em outro projeto", both: "Em dois projetos", none: "Sem projeto",
};
export const DISTRIBUTION_PAGE = 15;

/** Onde a demanda está, do ponto de vista de um projeto. Em mais de um projeto é sempre conflito, mesmo que este seja um deles. */
export function situationOf(d: Pick<BoardDemandRow, "project_ids">, projectId: string): Situation {
  if (d.project_ids.length > 1) return "both";
  if (d.project_ids.length === 0) return "none";
  return d.project_ids[0] === projectId ? "here" : "other";
}

/** Contagem por situação; a soma das quatro é sempre o total do quadro. */
export function situationCounts(rows: BoardDemandRow[], projectId: string) {
  const c = { all: rows.length, here: 0, other: 0, both: 0, none: 0 };
  for (const r of rows) c[situationOf(r, projectId)] += 1;
  return c;
}

/** Subdemandas acompanham a demanda principal escolhida. */
export function withSubdemands(ids: string[], rows: Pick<BoardDemandRow, "id" | "parent_id">[]): string[] {
  const picked = new Set(ids);
  for (const r of rows) if (r.parent_id && picked.has(r.parent_id)) picked.add(r.id);
  return rows.filter((r) => picked.has(r.id)).map((r) => r.id);
}

/** O que muda ao mover: quem já está só no destino não muda nada (repetir a operação é inofensivo). */
export function movePreview(ids: string[], rows: BoardDemandRow[], targetId: string) {
  const all = new Set(withSubdemands(ids, rows));
  const picked = rows.filter((r) => all.has(r.id));
  const changing = picked.filter((r) => !(r.project_ids.length === 1 && r.project_ids[0] === targetId));
  return {
    ids: picked.map((r) => r.id), total: picked.length, changing: changing.length, already: picked.length - changing.length,
    hours: Math.round(changing.reduce((a, r) => a + (Number(r.hours) || 0), 0) * 100) / 100,
  };
}

export interface DistributionFilter { situation: Situation | "all"; term: string; service: string; from: string; to: string }
export const EMPTY_DISTRIBUTION_FILTER: DistributionFilter = { situation: "all", term: "", service: "", from: "", to: "" };

/** Filtro da lista: situação, título ou número, serviço e período de criação (datas ISO, inclusivas). */
export function filterBoardDemands(rows: BoardDemandRow[], projectId: string, f: DistributionFilter): BoardDemandRow[] {
  const term = f.term.trim().toLowerCase().replace(/^#/, "");
  return rows.filter((r) => {
    if (f.situation !== "all" && situationOf(r, projectId) !== f.situation) return false;
    if (term && !r.title.toLowerCase().includes(term) && String(r.number ?? "") !== term) return false;
    if (f.service && (r.service ?? "") !== f.service) return false;
    const created = r.created_at.substring(0, 10);
    if (f.from && created < f.from) return false;
    if (f.to && created > f.to) return false;
    return true;
  });
}
