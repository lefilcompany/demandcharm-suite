/** User-specific results must never reuse another caller's list or old permissions. */
export function demandCacheScope(userId: string, role: string | null): string[] {
  return ['requester-own-v1', userId, role ?? 'none'];
}
