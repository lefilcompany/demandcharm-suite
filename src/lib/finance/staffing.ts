/**
 * Project staffing shares (1.0-04, mirrors SQL `_finance_project_staffing`).
 * A person marked exclusive of a project (exclusive_from ≤ month) puts 100% of the cost there and 0 in the others
 * (dedicated); anyone else is split equally across their active projects (shared) — so a cost is never counted twice.
 */
export interface StaffLink { projectId: string; userId: string; exclusiveFrom?: string | null }
export interface StaffShare { projectId: string; userId: string; share: number; dedicated: boolean }

export function staffShares(links: StaffLink[], monthISO: string): StaffShare[] {
  const end = monthISO.substring(0, 7);
  const byUser = new Map<string, StaffLink[]>();
  for (const l of links) byUser.set(l.userId, [...(byUser.get(l.userId) ?? []), l]);
  const out: StaffShare[] = [];
  for (const [userId, ls] of byUser) {
    const ex = ls.find((l) => l.exclusiveFrom && l.exclusiveFrom.substring(0, 7) <= end);
    for (const l of ls) {
      if (ex) out.push({ projectId: l.projectId, userId, share: l === ex ? 1 : 0, dedicated: l === ex });
      else out.push({ projectId: l.projectId, userId, share: 1 / ls.length, dedicated: false });
    }
  }
  return out;
}

/** Only one exclusive project per person (DB: unique index project_members_one_exclusive). */
export function exclusiveConflict(links: StaffLink[], userId: string, projectId: string): boolean {
  return links.some((l) => l.userId === userId && l.projectId !== projectId && !!l.exclusiveFrom);
}
