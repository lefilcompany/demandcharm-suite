import { Github } from "lucide-react";
import { useBoardGithubIssues } from "@/hooks/useBoardGithubLink";
import { cn } from "@/lib/utils";

interface Props {
  demandId: string;
  boardId: string | null | undefined;
  className?: string;
}

/** Number of the GitHub issue behind a demand; opens the issue in a new tab. */
export function GithubIssueBadge({ demandId, boardId, className }: Props) {
  const { data } = useBoardGithubIssues(boardId);
  const issue = data?.find((i) => i.demand_id === demandId && !i.removed_at);
  if (!issue) return null;
  const label = `Issue #${issue.issue_number} no GitHub${issue.issue_state === "closed" ? " (fechada)" : ""}`;
  const content = (
    <>
      <Github className="h-3 w-3" aria-hidden />
      #{issue.issue_number}
    </>
  );
  const classes = cn(
    "inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground",
    issue.html_url && "transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    className,
  );
  if (!issue.html_url) return <span className={classes} title={label}>{content}</span>;
  return (
    <a
      href={issue.html_url}
      target="_blank"
      rel="noopener noreferrer"
      className={classes}
      title={label}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
    >
      {content}
    </a>
  );
}
