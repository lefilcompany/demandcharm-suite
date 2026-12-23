/** Board GitHub setup is available to administrators and agents, not requesters. */
export function canManageBoardGithub(role: string | null | undefined, isTeamAdmin = false): boolean {
  return isTeamAdmin || role === "admin" || role === "executor";
}