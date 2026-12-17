/** Regras puras do mapa "Quadros e projetos": situação, sugestões de vínculo, nomes parecidos e conferência das horas. */
export interface MapRef { id: string; name: string }
export interface MapBoard {
  id: string; name: string; demands: number; entries: number; first_entry: string | null; last_entry: string | null;
  hours: number; pending_hours: number; undistributed_demands: number; projects: MapRef[];
}
export interface MapProject {
  id: string; name: string; status: string; finance_enabled: boolean; can_manage: boolean; client: string | null;
  added_demands: number; hours: number; boards: MapRef[];
}
export interface MapHours { registered: number; in_projects: number; pending: number; unlinked: number }
export interface BoardProjectMap { boards: MapBoard[]; projects: MapProject[]; hours: MapHours }

export const MAP_PAGE = 15;

/** Rótulos de organização e palavras de ligação, que não identificam cliente nem objeto do contrato. */
const STOP = new Set(["cliente", "clientes", "plataforma", "interno", "interna", "externo", "externa", "gestao", "quadro",
  "de", "da", "do", "das", "dos", "e", "em", "para", "com", "the", "ltda", "s", "a", "sa"]);

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Palavras que identificam um nome: sem acento, sem rótulos e sem palavras de até 2 letras. */
export function nameTokens(name: string | null | undefined): string[] {
  return [...new Set(plain(name ?? "").split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t)))];
}
const squash = (...names: (string | null | undefined)[]) => plain(names.filter(Boolean).join(" ")).replace(/[^a-z0-9]+/g, "");

/** Palavras que aparecem em muitos quadros ("comunidade", o nome da própria agência) não distinguem um quadro do outro. */
export function commonBoardTokens(boards: Pick<MapBoard, "name">[], max = 3): Set<string> {
  const df = new Map<string, number>();
  for (const b of boards) for (const t of nameTokens(b.name)) df.set(t, (df.get(t) ?? 0) + 1);
  return new Set([...df].filter(([, n]) => n > max).map(([t]) => t));
}

export type ProjectSituation = "none" | "shared" | "ok";
export type BoardSituation = "unlinked" | "shared" | "single";
export const PROJECT_SITUATION_LABEL: Record<ProjectSituation, string> = { none: "Sem quadro", shared: "Com quadro compartilhado", ok: "Em ordem" };
export const BOARD_SITUATION_LABEL: Record<BoardSituation, string> = { unlinked: "Sem projeto", shared: "Em vários projetos", single: "Em um projeto" };

export const boardSituation = (b: Pick<MapBoard, "projects">): BoardSituation =>
  b.projects.length === 0 ? "unlinked" : b.projects.length > 1 ? "shared" : "single";

export function projectSituation(p: Pick<MapProject, "boards">, boards: Pick<MapBoard, "id" | "projects">[]): ProjectSituation {
  if (p.boards.length === 0) return "none";
  const shared = new Set(boards.filter((b) => b.projects.length > 1).map((b) => b.id));
  return p.boards.some((b) => shared.has(b.id)) ? "shared" : "ok";
}

export interface BoardSuggestion { board: MapBoard; reason: "client" | "project"; score: number }
/**
 * Quadros sem projeto cujo nome combina com o cliente ou com o nome do projeto. É só uma sugestão:
 * o vínculo depende sempre de confirmação, e nomes iguais nunca bastam para fundir nada.
 */
export function suggestBoards(project: Pick<MapProject, "name" | "client">, boards: MapBoard[], limit = 3): BoardSuggestion[] {
  const common = commonBoardTokens(boards);
  const client = squash(project.client), name = squash(project.name);
  const out: BoardSuggestion[] = [];
  for (const b of boards) {
    if (b.projects.length > 0) continue;
    const tokens = nameTokens(b.name).filter((t) => !common.has(t));
    const byClient = tokens.filter((t) => client.includes(t)).length, byName = tokens.filter((t) => name.includes(t)).length;
    if (byClient + byName === 0) continue;
    out.push({ board: b, reason: byClient >= byName ? "client" : "project", score: byClient * 2 + byName });
  }
  return out.sort((a, b) => b.score - a.score || b.board.demands - a.board.demands || a.board.name.localeCompare(b.board.name, "pt-BR")).slice(0, limit);
}
export const SUGGESTION_REASON: Record<BoardSuggestion["reason"], string> = { client: "nome do cliente no quadro", project: "nome parecido com o projeto" };

/** Quadros distintos com nome parecido (mesmas palavras, ou as de um contidas no outro). Servem para conferência, nunca para fusão. */
export function similarBoards(boards: Pick<MapBoard, "id" | "name">[]): Map<string, string[]> {
  const common = commonBoardTokens(boards);
  const keyed = boards.map((b) => ({ ...b, t: nameTokens(b.name).filter((x) => !common.has(x)) })).filter((b) => b.t.length > 0);
  const out = new Map<string, string[]>();
  for (const a of keyed) for (const b of keyed) {
    if (a.id === b.id) continue;
    const [small, big] = a.t.length <= b.t.length ? [a.t, b.t] : [b.t, a.t];
    if (small.every((t) => big.includes(t))) out.set(a.id, [...(out.get(a.id) ?? []), b.name]);
  }
  return out;
}

/** Vínculo em que o quadro não tem nenhuma palavra em comum com o projeto nem com o cliente: vale conferir, nada é alterado. */
export function linkNeedsReview(project: Pick<MapProject, "name" | "client">, boardName: string): boolean {
  const tokens = nameTokens(boardName);
  if (tokens.length === 0) return false;
  const target = squash(project.name, project.client), board = squash(boardName);
  if (tokens.some((t) => target.includes(t))) return false;
  return ![...nameTokens(project.name), ...nameTokens(project.client)].some((t) => board.includes(t));
}

/** Nenhuma hora é contada duas vezes: em projetos + aguardando destino + em quadros sem projeto = horas registradas. */
export function hoursReconcile(h: MapHours) {
  const sum = Math.round((h.in_projects + h.pending + h.unlinked) * 100) / 100;
  return { sum, ok: Math.abs(sum - h.registered) < 0.05 };
}

const has = (term: string, ...values: (string | null | undefined)[]) => values.some((v) => plain(v ?? "").includes(term));
export function searchProjects(rows: MapProject[], term: string): MapProject[] {
  const t = plain(term.trim());
  return t ? rows.filter((p) => has(t, p.name, p.client, ...p.boards.map((b) => b.name))) : rows;
}
export function searchBoards(rows: MapBoard[], term: string): MapBoard[] {
  const t = plain(term.trim());
  return t ? rows.filter((b) => has(t, b.name, ...b.projects.map((p) => p.name))) : rows;
}
