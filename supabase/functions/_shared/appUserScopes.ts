// read:user identifies the account; repo reads issues of private repositories;
// admin:repo_hook creates and removes the repository webhook.
export const GITHUB_SCOPES = ["read:user", "repo", "admin:repo_hook"];
