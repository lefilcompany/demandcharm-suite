import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

interface Options {
  /** When true, include boards from every team the user belongs to (not just teamId). */
  allTeams?: boolean;
  enabled?: boolean;
  /** Project readers do not need membership of the linked boards; RLS remains authoritative. */
  projectScope?: { id: string; boardIds: string[]; demandIds: string[] };
}

export function useAllTeamDemands(
  teamId: string | null | undefined,
  options: Options = {}
) {
  const { user } = useAuth();
  const { allTeams = false, enabled = true, projectScope } = options;

  return useQuery({
    queryKey: ["all-team-demands", allTeams ? "all-teams" : teamId, user?.id, projectScope?.id, projectScope?.boardIds.join(","), projectScope?.demandIds.join(","), "requester-own-v1"],
    queryFn: async () => {
      if (!user) return [];
      if (!allTeams && !teamId) return [];

      // Ordinary team views remain limited to the user's boards.
      let boardIds: string[] = projectScope?.boardIds ?? [];
      if (!projectScope) {
      const { data: userBoards, error: boardsError } = await supabase
        .from("board_members")
        .select("board_id, boards!inner(id, team_id)")
        .eq("user_id", user.id);

      if (boardsError) throw boardsError;

      boardIds = (userBoards || [])
        .filter((b: any) => allTeams || b.boards?.team_id === teamId)
        .map((b: any) => b.board_id);
      }

      const scopes: { column: "board_id" | "id"; ids: string[] }[] = [{ column: "board_id", ids: boardIds }];
      if (projectScope) scopes.push({ column: "id", ids: projectScope.demandIds });

      const pageSize = 1000;
      const boardChunkSize = 50;
      const allDemands: any[] = [];

      for (const scope of scopes) {
      for (let i = 0; i < scope.ids.length; i += boardChunkSize) {
        const chunk = scope.ids.slice(i, i + boardChunkSize);
        let from = 0;

        while (true) {
          const { data, error } = await supabase
            .from("demands")
            .select(`
              *,
              demand_statuses(id, name, color),
              services(id, name),
              profiles!demands_created_by_fkey(id, full_name, avatar_url),
              assigned_profile:profiles!demands_assigned_to_fkey(id, full_name, avatar_url),
              boards(id, name),
              demand_assignees(
                user_id,
                is_primary,
                profile:profiles(id, full_name, avatar_url)
              )
            `)
            .in(scope.column, chunk)
            .eq("archived", false)
            .order("updated_at", { ascending: false })
            .order("id")
            .range(from, from + pageSize - 1);

          if (error) throw error;

          const page = data || [];
          allDemands.push(...page);

          if (page.length === 0) break;
          from += page.length;
        }
      }
      }

      return [...new Map(allDemands.map((d) => [d.id, d])).values()].sort((a: any, b: any) => {
        const aTime = a.updated_at ? new Date(a.updated_at).getTime() : 0;
        const bTime = b.updated_at ? new Date(b.updated_at).getTime() : 0;
        return bTime - aTime;
      });
    },
    enabled: enabled && !!user && (allTeams || !!teamId),
    staleTime: 30000,
  });
}
