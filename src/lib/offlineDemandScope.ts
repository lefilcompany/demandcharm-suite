const VISIBILITY_REVISION = 'requester-own-v1';
export function scopeOfflineDemands(rows: unknown[], userId: string): unknown[] {
  return rows.map(row => ({ ...(row as Record<string, unknown>), _visibilityUser: userId, _visibilityRevision: VISIBILITY_REVISION }));
}
export function offlineDemandsForUser(rows: unknown[], userId: string): unknown[] {
  if (!userId) return [];
  return rows.filter(row => {
    const r = row as Record<string, unknown>;
    return r._visibilityUser === userId && r._visibilityRevision === VISIBILITY_REVISION;
  });
}
