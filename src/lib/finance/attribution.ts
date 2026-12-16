// Pure mirror of public.finance_auto_attribute_demand, for display and tests.
// Rule (16/12/2026): the hours of a demand go to the project it was added to; otherwise to the project
// linked to its board. A link has no start month (whole board history) and the project's finance switch
// does not matter — hours are operational, money is not.
export type BoardLink = { projectId: string; boardId: string };
export type AttributionResult = { status: "auto" | "pending"; projectId: string | null; reason: "NO_PROJECT" | "MULTIPLE_PROJECTS" | null };

export function monthStart(date: string): string {
  return `${date.substring(0, 7)}-01`;
}

/** Projects that may receive the hours of a demand: the ones it was added to, else the ones linked to its board. */
export function candidateProjects(links: BoardLink[], boardId: string, explicitProjectIds: string[] = []): string[] {
  const explicit = [...new Set(explicitProjectIds)];
  if (explicit.length) return explicit;
  return [...new Set(links.filter((l) => l.boardId === boardId).map((l) => l.projectId))];
}

export function resolveAttribution(links: BoardLink[], boardId: string, explicitProjectIds: string[] = []): AttributionResult {
  const ids = candidateProjects(links, boardId, explicitProjectIds);
  if (ids.length === 1) return { status: "auto", projectId: ids[0], reason: null };
  return { status: "pending", projectId: null, reason: ids.length === 0 ? "NO_PROJECT" : "MULTIPLE_PROJECTS" };
}

export const MEMBER_KIND_LABEL = { internal: "Interno", client_external: "Externo do cliente", contractor: "Prestador" } as const;
export type MemberKind = keyof typeof MEMBER_KIND_LABEL;
export const PENDING_REASON_LABEL: Record<string, string> = {
  NO_PROJECT: "Quadro sem projeto",
  MULTIPLE_PROJECTS: "Quadro em mais de um projeto",
};
