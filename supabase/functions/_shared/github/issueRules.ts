// Pure rules: GitHub issue / webhook event -> what SoMA must do. No runtime imports,
// so the same file is covered by Vitest (src/lib/githubIssueSync.ts re-exports it).

export type IssueSyncState = "open" | "closed" | "removed";

export interface GithubIssueLike {
  id?: unknown;
  number?: unknown;
  title?: unknown;
  body?: unknown;
  state?: unknown;
  html_url?: unknown;
  pull_request?: unknown;
}

export interface IssueSyncAction {
  issueId: number;
  number: number;
  title: string;
  body: string | null;
  htmlUrl: string | null;
  state: IssueSyncState;
}

function base(issue: GithubIssueLike | null | undefined): Omit<IssueSyncAction, "state"> | null {
  if (!issue || typeof issue !== "object") return null;
  // Pull requests come through the issues API too; they are never demands.
  if (issue.pull_request !== undefined && issue.pull_request !== null) return null;
  if (typeof issue.id !== "number" || typeof issue.number !== "number") return null;
  return {
    issueId: issue.id,
    number: issue.number,
    title: typeof issue.title === "string" ? issue.title : "",
    body: typeof issue.body === "string" ? issue.body : null,
    htmlUrl: typeof issue.html_url === "string" ? issue.html_url : null,
  };
}

/** An issue as listed by the API: open creates/reopens, closed delivers. */
export function issueToAction(issue: GithubIssueLike | null | undefined): IssueSyncAction | null {
  const b = base(issue);
  if (!b) return null;
  return { ...b, state: issue!.state === "closed" ? "closed" : "open" };
}

/** A webhook delivery: only `issues` events with a handled action produce work. */
export function webhookToAction(
  event: string | null | undefined,
  payload: { action?: unknown; issue?: GithubIssueLike } | null | undefined,
): IssueSyncAction | null {
  if (event !== "issues" || !payload) return null;
  const b = base(payload.issue);
  if (!b) return null;
  switch (payload.action) {
    case "opened":
    case "reopened":
    case "edited":
      return { ...b, state: payload.issue!.state === "closed" ? "closed" : "open" };
    case "closed":
      return { ...b, state: "closed" };
    case "deleted":
    case "transferred":
      return { ...b, state: "removed" };
    default:
      return null;
  }
}
