import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import type { ProjectMonth } from "@/lib/finance/projectRollup";

export interface TeamProjectFinance { project_id: string; name: string; months: ProjectMonth[] }

/** Project×month results of every finance-enabled project of the team; one shared request per team and period. */
export function useTeamProjectsFinance(teamId: string | null | undefined, from: string, to: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["team-projects-finance", teamId, from, to, user?.id],
    enabled: !!user && !!teamId && from <= to,
    retry: (n, e: { message?: string } | null) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_team_projects_finance", { _team_id: teamId!, _from: `${from}-01`, _to: `${to}-01` });
      if (error) throw error;
      return (data ?? []) as unknown as TeamProjectFinance[];
    },
  });
}
