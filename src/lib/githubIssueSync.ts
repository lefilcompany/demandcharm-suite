// Rules that turn a GitHub issue or webhook event into a SoMA action.
// The single source lives with the server code so both sides apply the same rule.
export { canManageBoardGithub } from "../../supabase/functions/_shared/github/permissions";
export {
  issueToAction,
  webhookToAction,
  type IssueSyncAction,
  type IssueSyncState,
  type GithubIssueLike,
} from "../../supabase/functions/_shared/github/issueRules";

/** Why an issue could not be applied yet, in the words shown on the board's GitHub tab. */
export const GITHUB_PENDING_LABELS: Record<string, string> = {
  plan_limit: "Aguardando limite mensal de demandas do plano",
  board_limit: "Aguardando limite mensal de demandas do quadro",
  board_frozen: "Quadro em pausa: o projeto está inativo",
  subdemands_open: "Issue fechada, mas há subdemandas não entregues",
  no_delivered_stage: "O quadro não tem a etapa Entregue ativa",
  error: "Não foi possível aplicar; tente sincronizar de novo",
};

export function githubPendingLabel(reason: string | null | undefined): string {
  if (!reason) return "";
  return GITHUB_PENDING_LABELS[reason] ?? GITHUB_PENDING_LABELS.error;
}
