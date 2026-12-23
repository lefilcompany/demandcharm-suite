/** The board creator is an administrator; no other board role may manage GitHub. */
export function canManageBoardGithub(role: string | null | undefined): boolean {
  return role === "admin";
}