import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

export const GITHUB_CONNECTOR_ID = "github";

export interface BoardGithubLink {
  id: string;
  board_id: string;
  repo_id: number;
  repo_full_name: string;
  repo_html_url: string | null;
  connected_by: string;
  open_status_id: string | null;
  state: "active" | "needs_reconnect";
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  connected_by_name: string | null;
}

export interface BoardGithubIssue {
  id: string;
  demand_id: string | null;
  link_id: string | null;
  issue_number: number;
  issue_title: string | null;
  issue_state: "open" | "closed" | "removed";
  html_url: string | null;
  repo_full_name: string;
  removed_at: string | null;
  pending_reason: string | null;
}

export interface GithubRepo {
  id: number;
  full_name: string;
  private: boolean;
  has_issues: boolean;
}

export interface GithubAccount {
  connected: boolean;
  reconnectRequired?: boolean;
  login?: string | null;
  repos?: GithubRepo[];
}

const ERROR_TEXT: Record<string, string> = {
  not_connected: "Conecte sua conta do GitHub antes de ligar o repositório.",
  reconnect_required: "Seu acesso ao GitHub precisa ser renovado. Conecte novamente.",
  repo_admin_required: "Você precisa ser administrador do repositório no GitHub.",
  repo_issues_disabled: "As issues estão desativadas nesse repositório.",
  repo_not_found: "Repositório não encontrado para a sua conta do GitHub.",
  repo_already_linked: "Esse repositório já está ligado a outro quadro.",
  board_already_linked: "Este quadro já está ligado a outro repositório. Desligue antes de trocar.",
  invalid_stage: "Escolha uma etapa ativa do quadro que não seja Entregue.",
  forbidden: "Apenas o dono e os administradores deste quadro podem configurar a ligação com o GitHub.",
  github_not_configured: "A integração com o GitHub ainda não foi configurada.",
  unauthorized: "Sua sessão no SoMA expirou. Entre novamente e repita a conexão.",
  link_not_found: "Este quadro não está ligado a um repositório.",
};

/** Calls a GitHub function and turns a failure into a readable message. */
async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let code = "";
    let message = error.message;
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      code = typeof payload?.error === "string" ? payload.error : "";
      if (typeof payload?.message === "string") message = payload.message;
    }
    throw new Error(ERROR_TEXT[code] ?? message ?? "Não foi possível falar com o GitHub.");
  }
  return data as T;
}

export function useBoardGithubLink(boardId: string | null | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["board-github-link", boardId, user?.id],
    enabled: !!boardId && !!user?.id,
    queryFn: async (): Promise<BoardGithubLink | null> => {
      const { data, error } = await supabase
        .from("board_github_links")
        .select("id, board_id, repo_id, repo_full_name, repo_html_url, connected_by, open_status_id, state, last_synced_at, last_error, created_at")
        .eq("board_id", boardId!)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", data.connected_by).maybeSingle();
      return { ...(data as Omit<BoardGithubLink, "connected_by_name">), connected_by_name: profile?.full_name ?? null };
    },
  });
}

/** Issues behind the demands of one board (one read per board, shared by every card). */
export function useBoardGithubIssues(boardId: string | null | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["board-github-issues", boardId, user?.id],
    enabled: !!boardId && !!user?.id,
    staleTime: 60_000,
    queryFn: async (): Promise<BoardGithubIssue[]> => {
      const rows: BoardGithubIssue[] = [];
      // Paged with a unique order so a long list is never cut short.
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("demand_github_issues")
          .select("id, demand_id, link_id, issue_number, issue_title, issue_state, html_url, repo_full_name, removed_at, pending_reason")
          .eq("board_id", boardId!)
          .order("id")
          .range(from, from + 999);
        if (error) throw error;
        rows.push(...((data ?? []) as BoardGithubIssue[]));
        if (!data || data.length < 1000) break;
      }
      return rows;
    },
  });
}

export function useGithubAccount(boardId: string, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["github-account", user?.id, boardId],
    enabled: enabled && !!user?.id && !!boardId,
    staleTime: 60_000,
    queryFn: () => invoke<GithubAccount>("github-repos", { board_id: boardId }),
  });
}

function waitForOAuthCompletion(popup: Window) {
  return new Promise<void>((resolve, reject) => {
    let poll: number | undefined;
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      if (poll !== undefined) window.clearInterval(poll);
    };
    const onMessage = (event: MessageEvent) => {
      const type = event.data?.type;
      if (
        event.origin !== window.location.origin ||
        event.source !== popup ||
        event.data?.connectorId !== GITHUB_CONNECTOR_ID ||
        (type !== "appUserConnectorOAuthCode" && type !== "appUserConnectorOAuthFailed")
      ) return;
      cleanup();
      popup.close();
      if (type === "appUserConnectorOAuthFailed") {
        reject(new Error(event.data?.reason ?? "A autorização no GitHub não foi concluída."));
        return;
      }
      const code = event.data?.code;
      if (typeof code !== "string" || !code) {
        reject(new Error("O GitHub não devolveu o código de conclusão."));
        return;
      }
      // This window holds the session, so it stores the connection for the signed-in user.
      invoke<{ ok: true }>("github-oauth-complete", { code }).then(() => resolve(), reject);
    };
    window.addEventListener("message", onMessage);
    poll = window.setInterval(() => {
      if (!popup.closed) return;
      cleanup();
      reject(new Error("A janela do GitHub foi fechada antes de concluir."));
    }, 500);
  });
}

/** Opens GitHub's consent in a popup. Must be called directly from a click. */
export async function connectGithubAccount(): Promise<void> {
  const popup = window.open("", "lovable-oauth", "width=600,height=720");
  if (!popup) throw new Error("O navegador bloqueou a janela do GitHub. Permita pop-ups e tente de novo.");
  try {
    const data = await invoke<{ authorizationUrl: string }>("github-oauth-start", { origin: window.location.origin });
    const completion = waitForOAuthCompletion(popup);
    popup.location.href = data.authorizationUrl;
    await completion;
  } catch (error) {
    popup.close();
    throw error;
  }
}

export interface GithubSyncCounts {
  created: number;
  delivered: number;
  reopened: number;
  removed: number;
  updated: number;
  pending: number;
  truncated: boolean;
}

function useInvalidateGithub(boardId: string | null | undefined) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["board-github-link", boardId] });
    queryClient.invalidateQueries({ queryKey: ["board-github-issues", boardId] });
    queryClient.invalidateQueries({ queryKey: ["demands"] });
    queryClient.invalidateQueries({ queryKey: ["archived-demands"] });
  };
}

export function useLinkBoardToGithub(boardId: string) {
  const invalidate = useInvalidateGithub(boardId);
  return useMutation({
    mutationFn: (input: { repo_full_name: string; open_status_id: string | null }) =>
      invoke<{ ok: true; counts: GithubSyncCounts }>("github-link-board", { board_id: boardId, ...input }),
    onSettled: invalidate,
  });
}

export function useUnlinkBoardFromGithub(boardId: string) {
  const invalidate = useInvalidateGithub(boardId);
  return useMutation({
    mutationFn: () => invoke<{ ok: true; hook_removed: boolean }>("github-unlink-board", { board_id: boardId }),
    onSettled: invalidate,
  });
}

export function useSyncBoardGithub(boardId: string) {
  const invalidate = useInvalidateGithub(boardId);
  return useMutation({
    mutationFn: () =>
      invoke<{ ok: boolean; reconnectRequired?: boolean; counts?: GithubSyncCounts }>("github-sync-now", { board_id: boardId }),
    onSettled: invalidate,
  });
}
