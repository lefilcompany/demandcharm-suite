import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

export interface ProBonoInfo { id: string; is_pro_bono: boolean; pro_bono_reason: string | null; marketing_budget: number | null; marketing_budget_source: string | null }

/** Projetos pró-bono visíveis da equipe (RLS decide o que aparece). */
export function useProBonoProjects(teamId: string | null | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["pro-bono-projects", teamId, user?.id], enabled: !!user && !!teamId,
    queryFn: async () => {
      const { data, error } = await supabase.from("projects")
        .select("id, is_pro_bono, pro_bono_reason, marketing_budget, marketing_budget_source")
        .eq("team_id", teamId!).eq("is_pro_bono", true);
      if (error) throw error;
      return new Map((data ?? []).map((p) => [p.id, p as ProBonoInfo]));
    },
  });
}

/** Dados pró-bono de um projeto. */
export function useProjectProBono(projectId: string | null | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-pro-bono", projectId, user?.id], enabled: !!user && !!projectId,
    queryFn: async () => {
      const { data, error } = await supabase.from("projects")
        .select("id, is_pro_bono, pro_bono_reason, marketing_budget, marketing_budget_source").eq("id", projectId!).maybeSingle();
      if (error) throw error;
      return data as ProBonoInfo | null;
    },
  });
}
