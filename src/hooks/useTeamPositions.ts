// Performances: grupos de membros internos da equipe (substituem os antigos cargos).
// Nomes "Position" mantidos por compatibilidade com os componentes existentes.
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface TeamPosition {
  id: string;
  team_id: string;
  name: string;
  description: string | null;
  color: string;
  text_color: string;
  created_by: string;
  created_at: string;
  member_count?: number;
}
export type TeamPerformance = TeamPosition;

const dupMsg = "Já existe uma performance com este nome nesta equipe";

export function friendlyPerformanceError(e: any): string {
  const m = String(e?.message ?? "");
  if (m.includes("PERFORMANCE_MEMBER_NOT_INTERNAL")) return "Só membros internos podem fazer parte de uma performance";
  if (m.includes("PERFORMANCE_MEMBER_IS_OWNER")) return "O dono da equipe não faz parte de performances";
  if (m.includes("PERFORMANCE_MEMBER_OTHER_TEAM")) return "Essa pessoa não é desta equipe";
  if (e?.code === "23505") return dupMsg;
  return m || "Erro ao salvar performance";
}

/** Motivo real de uma exclusão recusada: custos ainda direcionados à performance, falta de permissão ou falha de rede. */
export function performanceDeleteError(e: any): string {
  if (e?.code === "23503") return "Esta performance ainda recebe custos em Painel Financeiro › Custos › Por performance. Encerre e exclua esses custos antes de excluí-la.";
  if (e?.code === "42501" || e?.message === "NOT_DELETED") return "Só o dono da equipe pode excluir performances";
  return "Não foi possível excluir a performance. Tente novamente.";
}

export function useTeamPositions(teamId: string | null | undefined) {
  return useQuery({
    queryKey: ["team-performances", teamId],
    queryFn: async () => {
      if (!teamId) return [];
      const { data, error } = await supabase
        .from("team_performances")
        .select("*, team_performance_members(count)")
        .eq("team_id", teamId)
        .order("name", { ascending: true });
      if (error) throw error;
      return (data ?? []).map((p: any) => ({
        ...p,
        member_count: p.team_performance_members?.[0]?.count ?? 0,
      })) as TeamPosition[];
    },
    enabled: !!teamId,
  });
}
export const useTeamPerformances = useTeamPositions;

export interface PerformanceStaffRow { performance_id: string; user_id: string; full_name: string }

/** Todos os integrantes de todas as performances da equipe numa única chamada (cacheada). */
export function useTeamPerformanceStaff(teamId: string | null | undefined) {
  return useQuery({
    queryKey: ["team-performance-staff", teamId],
    enabled: !!teamId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_team_performance_staff", { _team_id: teamId! });
      if (error) throw error;
      return (data ?? []) as PerformanceStaffRow[];
    },
  });
}

function invalidate(qc: ReturnType<typeof useQueryClient>, teamId?: string) {
  qc.invalidateQueries({ queryKey: ["team-performances", teamId] });
  qc.invalidateQueries({ queryKey: ["performance-members"] });
  qc.invalidateQueries({ queryKey: ["team-performance-staff"] });
  qc.invalidateQueries({ queryKey: ["members-by-position"] });
  qc.invalidateQueries({ queryKey: ["team-members"] });
}

type Fields = { name: string; description?: string; color: string; textColor?: string };

export function useCreatePosition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ teamId, name, description, color, textColor }: Fields & { teamId: string }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Usuário não autenticado");
      const { data, error } = await supabase
        .from("team_performances")
        .insert({ team_id: teamId, name: name.trim(), description: description?.trim() || null, color, text_color: textColor || "auto", created_by: user.id })
        .select()
        .maybeSingle();
      if (error) throw new Error(friendlyPerformanceError(error));
      return data;
    },
    onSuccess: (_, v) => invalidate(qc, v.teamId),
  });
}

export function useUpdatePosition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ positionId, name, description, color, textColor }: Fields & { positionId: string; teamId: string }) => {
      const { data, error } = await supabase
        .from("team_performances")
        .update({ name: name.trim(), description: description?.trim() || null, color, text_color: textColor || "auto" })
        .eq("id", positionId)
        .select()
        .maybeSingle();
      if (error) throw new Error(friendlyPerformanceError(error));
      return data;
    },
    onSuccess: (_, v) => invalidate(qc, v.teamId),
  });
}

/** Projetos que usam uma performance: mostrados antes de excluí-la, porque eles ficam sem performance. */
export function usePerformanceProjects(performanceId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["performance-projects", performanceId],
    enabled: enabled && !!performanceId,
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("projects").select("id, name").eq("performance_id", performanceId!).order("name").order("id");
      if (error) throw error;
      return (data ?? []) as { id: string; name: string }[];
    },
  });
}

export function useDeletePosition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ positionId }: { positionId: string; teamId: string }) => {
      // Sem permissão a exclusão não dá erro: só não apaga nada. Conferimos a linha apagada para nunca dizer "excluída" à toa.
      const { data, error } = await supabase.from("team_performances").delete().eq("id", positionId).select("id");
      if (error) throw new Error(performanceDeleteError(error));
      if (!data?.length) throw new Error(performanceDeleteError({ message: "NOT_DELETED" }));
    },
    onSuccess: (_, v) => {
      invalidate(qc, v.teamId);
      // Os projetos dessa performance ficam sem performance: as telas de projetos e do financeiro precisam mostrar isso.
      for (const key of ["demand-folders", "team-projects-finance", "team-projects-setup", "performance-finance", "executive-summary", "project-performance-info"]) {
        qc.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

/** IDs de membros (team_members.id) de uma performance. */
export function usePerformanceMembers(performanceId: string | null | undefined) {
  return useQuery({
    queryKey: ["performance-members", performanceId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("team_performance_members")
        .select("team_member_id")
        .eq("performance_id", performanceId!);
      if (error) throw error;
      return (data ?? []).map((r) => r.team_member_id);
    },
    enabled: !!performanceId,
  });
}

export function useTogglePerformanceMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ performanceId, memberId, add }: { performanceId: string; memberId: string; add: boolean; teamId: string }) => {
      if (add) {
        const { data: { user } } = await supabase.auth.getUser();
        const { error } = await supabase
          .from("team_performance_members")
          .insert({ performance_id: performanceId, team_member_id: memberId, added_by: user?.id ?? null });
        if (error && error.code !== "23505") throw new Error(friendlyPerformanceError(error));
      } else {
        const { error } = await supabase
          .from("team_performance_members")
          .delete()
          .eq("performance_id", performanceId)
          .eq("team_member_id", memberId);
        if (error) throw error;
      }
    },
    // Seleção otimista: marca/desmarca na hora e confirma em segundo plano.
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ["team-members", v.teamId] });
      await qc.cancelQueries({ queryKey: ["team-performances", v.teamId] });
      const prevMembers = qc.getQueryData<any[]>(["team-members", v.teamId]);
      const prevPerfs = qc.getQueryData<TeamPosition[]>(["team-performances", v.teamId]);
      const perf = prevPerfs?.find((p) => p.id === v.performanceId);

      if (prevMembers) {
        qc.setQueryData(["team-members", v.teamId], prevMembers.map((m: any) => {
          if (m.id !== v.memberId) return m;
          const list: any[] = m.performances ?? [];
          const has = list.some((p) => p.id === v.performanceId);
          if (v.add && !has && perf) {
            return {
              ...m,
              performances: [...list, { id: perf.id, name: perf.name, color: perf.color, text_color: perf.text_color }]
                .sort((a, b) => a.name.localeCompare(b.name)),
            };
          }
          if (!v.add && has) {
            return { ...m, performances: list.filter((p) => p.id !== v.performanceId) };
          }
          return m;
        }));
      }
      if (prevPerfs) {
        qc.setQueryData(["team-performances", v.teamId], prevPerfs.map((p) =>
          p.id === v.performanceId
            ? { ...p, member_count: Math.max(0, (p.member_count ?? 0) + (v.add ? 1 : -1)) }
            : p,
        ));
      }
      return { prevMembers, prevPerfs };
    },
    onError: (_e, v, ctx) => {
      if (ctx?.prevMembers) qc.setQueryData(["team-members", v.teamId], ctx.prevMembers);
      if (ctx?.prevPerfs) qc.setQueryData(["team-performances", v.teamId], ctx.prevPerfs);
    },
    onSettled: (_, __, v) => invalidate(qc, v.teamId),
  });
}

/** Grava de uma vez as entradas e saídas de membros de uma performance (seleção com confirmação). */
export function useSavePerformanceMembers() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ performanceId, add, remove }: { performanceId: string; teamId: string; add: string[]; remove: string[] }) => {
      if (add.length > 0) {
        const { data: { user } } = await supabase.auth.getUser();
        const { error } = await supabase
          .from("team_performance_members")
          .insert(add.map((id) => ({ performance_id: performanceId, team_member_id: id, added_by: user?.id ?? null })));
        if (error && error.code !== "23505") throw new Error(friendlyPerformanceError(error));
      }
      if (remove.length > 0) {
        const { error } = await supabase
          .from("team_performance_members")
          .delete()
          .eq("performance_id", performanceId)
          .in("team_member_id", remove);
        if (error) throw error;
      }
    },
    onSuccess: (_, v) => invalidate(qc, v.teamId),
  });
}
