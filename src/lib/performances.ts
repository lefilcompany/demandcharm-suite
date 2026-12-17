export interface PerformanceLink { performance_id: string; user_id: string | null | undefined }

/** Usuários que estão em pelo menos uma das performances escolhidas (sem repetição). */
export function userIdsInPerformances(links: PerformanceLink[], selected: string[]): string[] {
  const sel = new Set(selected);
  const out = new Set<string>();
  for (const l of links) if (l.user_id && sel.has(l.performance_id)) out.add(l.user_id);
  return [...out];
}

/** Só membros internos (não o dono da equipe) podem entrar numa performance. */
export function canJoinPerformance(memberKind: string | null | undefined, role?: string | null): boolean {
  return (memberKind ?? "internal") === "internal" && role !== "owner" && role !== "admin";
}

/**
 * Aviso antes de excluir uma performance em uso (decisão de 17/12/2026: permitir e avisar):
 * quantos projetos ficam sem performance e quais, com até três nomes. Sem projetos não há aviso.
 */
export function performanceProjectsWarning(projects: { name: string }[]): string | null {
  if (!projects.length) return null;
  const names = projects.slice(0, 3).map((p) => `"${p.name}"`).join(", ");
  const more = projects.length > 3 ? ` e mais ${projects.length - 3}` : "";
  return projects.length === 1
    ? `1 projeto usa esta performance e vai ficar sem performance: ${names}.`
    : `${projects.length} projetos usam esta performance e vão ficar sem performance: ${names}${more}.`;
}

/** Ao trocar a performance do projeto, só continua nele quem faz parte da nova performance. */
export function keepStaffInPerformance(selected: string[], performanceUserIds: string[]): string[] {
  const allowed = new Set(performanceUserIds);
  return selected.filter((id) => allowed.has(id));
}
