import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

export type FinancePreset = {
  id: string; team_id: string; name: string; description: string | null;
  tax_rate: number; variable_rate: number; margin_target: number; max_discount: number;
  is_default: boolean; archived_at: string | null;
};

/** Perfis de configuração financeira ativos da equipe (vazio para quem não tem acesso financeiro). */
export function useFinancePresets(teamId: string | null | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["finance-presets", teamId, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_config_presets").select("*")
        .eq("team_id", teamId!).is("archived_at", null).order("is_default", { ascending: false }).order("name");
      if (error) throw error;
      return (data ?? []) as FinancePreset[];
    },
  });
}

export const TEAM_PRESET = "Padrão da equipe";

/** Mantém o perfil "Padrão da equipe" igual aos valores padrão salvos, para que projetos novos copiem os números atuais. */
export async function syncTeamDefaultPreset(teamId: string, userId: string, v: Pick<FinancePreset, "tax_rate" | "variable_rate" | "margin_target" | "max_discount">) {
  const { data: rows, error: readError } = await supabase.from("finance_config_presets").select("id, name, is_default").eq("team_id", teamId).is("archived_at", null);
  if (readError) return readError;
  const found = (rows ?? []).find((x) => x.name === TEAM_PRESET);
  const { error } = found
    ? await supabase.from("finance_config_presets").update({ ...v, updated_at: new Date().toISOString() }).eq("id", found.id)
    : await supabase.from("finance_config_presets").insert({ ...v, team_id: teamId, name: TEAM_PRESET, description: "Valores padrão da equipe", created_by: userId, is_default: !(rows ?? []).some((x) => x.is_default) });
  return error;
}
