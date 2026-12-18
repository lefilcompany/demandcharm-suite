import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { notifyProjectCreatedEmail } from "@/lib/projectCreatedNotifications";

export type FolderPermission = "view" | "edit";

export interface DemandFolder {
  id: string;
  name: string;
  color: string;
  team_id: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  board_id?: string | null;
  client_id?: string | null;
  performance_id?: string | null;
  status?: "active" | "inactive" | string;
  is_pro_bono?: boolean;
  item_count?: number;
  is_owner?: boolean;
  /** Creator or finance manager: may rename, recolor and change the project's members. */
  can_manage?: boolean;
  /** Creator, team owner, finance manager or project manager: may delete the project. */
  can_delete?: boolean;
  shared_with?: { user_id: string; shared_at: string; permission: FolderPermission }[];
}


const shouldFallbackToLegacyFolders = (error: any) => {
  const message = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();
  return (
    ["PGRST200", "PGRST201", "PGRST204", "PGRST205"].includes(error?.code) ||
    message.includes("project") && (
      message.includes("does not exist") ||
      message.includes("not find") ||
      message.includes("schema cache") ||
      message.includes("relationship") ||
      message.includes("relation")
    )
  );
};

export const normalizeProjectRows = (data: any[] | null, userId?: string, manageableIds?: Set<string>, deletableIds?: Set<string>) =>
  (data || []).map((f: any) => ({
    ...f,
    item_count: f.project_demands?.length || f.demand_folder_items?.length || 0,
    is_owner: f.created_by === userId,
    can_manage: f.created_by === userId || !!manageableIds?.has(f.id),
    can_delete: f.created_by === userId || !!deletableIds?.has(f.id),
    shared_with: (f.project_shares || f.demand_folder_shares || []).map((s: any) => ({
      user_id: s.user_id,
      shared_at: s.shared_at,
      permission: (s.permission || "view") as FolderPermission,
    })),
    project_demands: undefined,
    project_shares: undefined,
    demand_folder_items: undefined,
    demand_folder_shares: undefined,
  })) as DemandFolder[];

// NOTE: tables were renamed in the DB (demand_folders→projects, demand_folder_items→project_demands,
// demand_folder_shares→project_shares, folder_id→project_id). The hook keeps the legacy public
// API (`folder_id` arg names, "demand-folders" query keys) to avoid touching every caller — it just
// translates to the new schema internally.

export interface DemandFoldersOptions {
  /** When scope === "board", only projects linked to this board are returned. */
  boardId?: string | null;
  scope?: "board" | "all";
  /** Extra gate on top of `teamId` (defaults to true). */
  enabled?: boolean;
}

export function useDemandFolders(
  teamId: string | null,
  userId?: string,
  options?: DemandFoldersOptions
) {
  const scope = options?.scope ?? "all";
  const boardId = options?.boardId ?? null;
  const boardScoped = scope === "board";

  return useQuery<DemandFolder[]>({
    // `userId` is part of the key: ownership (`is_owner`) is derived from it, so a
    // list computed for one account must never be reused by another one.
    queryKey: ["demand-folders", teamId, boardScoped ? boardId ?? "no-board" : "all", userId ?? "anon"],
    queryFn: async () => {
      if (!teamId) return [];
      let query = supabase
        .from("projects")
        .select("*, project_demands(id), project_shares(user_id, shared_at, permission)")
        .eq("team_id", teamId);

      if (boardScoped) {
        query = boardId ? (query as any).eq("board_id", boardId) : (query as any).is("board_id", null);
      }

      const [{ data, error }, manageable, deletable] = await Promise.all([
        query.order("created_at", { ascending: false }),
        (supabase as any).rpc("get_my_manageable_project_ids", { _team_id: teamId }),
        (supabase as any).rpc("get_my_deletable_project_ids", { _team_id: teamId }),
      ]);
      // A failed lookup only hides the edit actions for non-creators; the database still decides.
      const manageableIds = new Set<string>(manageable.error ? [] : ((manageable.data as string[] | null) ?? []));
      const deletableIds = new Set<string>(deletable.error ? [] : ((deletable.data as string[] | null) ?? []));
      if (!error) return normalizeProjectRows(data, userId, manageableIds, deletableIds);

      if (!shouldFallbackToLegacyFolders(error)) throw error;

      const legacy = await (supabase as any)
        .from("demand_folders")
        .select("*, demand_folder_items(id), demand_folder_shares(user_id, shared_at, permission)")
        .eq("team_id", teamId)
        .order("created_at", { ascending: false });
      if (legacy.error) throw legacy.error;
      return normalizeProjectRows(legacy.data, userId);
    },
    enabled: !!teamId && !!userId && (options?.enabled ?? true),
  });
}

/**
 * Links every active demand of a board into a project, ignoring demands that
 * are already linked. Returns how many new links were created.
 */
export async function linkBoardDemandsToProject(projectId: string, boardId: string) {
  const { data: boardDemands, error: demandsError } = await supabase
    .from("demands")
    .select("id")
    .eq("board_id", boardId)
    .eq("archived", false);
  if (demandsError) throw demandsError;

  const ids = (boardDemands || []).map((d: any) => d.id as string);
  if (ids.length === 0) return 0;

  const { data: existing, error: existingError } = await supabase
    .from("project_demands")
    .select("demand_id")
    .eq("project_id", projectId);
  if (existingError) throw existingError;

  const already = new Set((existing || []).map((e: any) => e.demand_id as string));
  const toInsert = ids.filter((id) => !already.has(id));
  if (toInsert.length === 0) return 0;

  const { error: insertError } = await supabase
    .from("project_demands")
    .insert(toInsert.map((demand_id) => ({ project_id: projectId, demand_id })));
  if (insertError) throw insertError;

  return toInsert.length;
}

export function useMoveFolderToBoard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { id: string; board_id: string | null }) => {
      const { error } = await supabase
        .from("projects")
        .update({ board_id: params.board_id } as any)
        .eq("id", params.id);
      if (error) throw error;

      if (!params.board_id) return { linked: 0 };
      try {
        const linked = await linkBoardDemandsToProject(params.id, params.board_id);
        return { linked };
      } catch {
        return { linked: 0, linkFailed: true };
      }
    },
    onSuccess: (result, vars) => {
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
      qc.invalidateQueries({ queryKey: ["folder-demand-ids", vars.id] });
      if ((result as any)?.linkFailed) {
        toast.warning("Projeto movido, mas não foi possível incluir as demandas do quadro");
      } else if (result?.linked) {
        toast.success(`Projeto movido · ${result.linked} demanda(s) do quadro adicionadas`);
      } else {
        toast.success("Projeto movido de quadro");
      }
    },
    onError: () => toast.error("Erro ao mover projeto de quadro"),
  });
}




export function useFolderDemandIds(folderId: string | null) {
  return useQuery<string[]>({
    queryKey: ["folder-demand-ids", folderId],
    queryFn: async () => {
      if (!folderId) return [];
      const { data, error } = await supabase
        .from("project_demands")
        .select("demand_id")
        .eq("project_id", folderId);
      if (error && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folder_items")
          .select("demand_id")
          .eq("folder_id", folderId);
        if (legacy.error) throw legacy.error;
        return (legacy.data || []).map((d: any) => d.demand_id as string);
      }
      if (error) throw error;
      return (data || []).map((d: any) => d.demand_id as string);
    },
    enabled: !!folderId,
  });
}

export function useCreateFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      name: string; color: string; team_id: string; created_by: string; board_id?: string | null;
      staff?: { performanceId: string; userIds: string[]; presetId?: string | null; proBono?: boolean; status?: "active" | "inactive"; importPayload?: unknown; clientId?: string | null };
    }) => {
      const { board_id, staff, ...base } = params;
      const { data, error } = await supabase
        .from("projects")
        .insert({ ...base, board_id: board_id ?? null, status: staff?.status === "inactive" ? "inactive" : "active", ...(staff?.presetId ? { finance_preset_id: staff.presetId } : {}), ...(staff?.proBono ? { is_pro_bono: true } : {}) } as any)
        .select()
        .maybeSingle();
      if (error && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folders")
          .insert(base)
          .select()
          .maybeSingle();
        if (legacy.error) throw legacy.error;
        return legacy.data;
      }

      if (error) throw error;

      if (data?.id && staff) {
        const { error: se } = await (supabase as any).rpc("set_project_staff", {
          _project_id: data.id, _performance_id: staff.performanceId, _user_ids: staff.userIds,
        });
        if (se) {
          await supabase.from("projects").delete().eq("id", data.id);
          throw se;
        }
      }

      // Cliente escolhido na criação (opcional): se o vínculo falhar, o projeto fica e o usuário é avisado.
      let clientFailed = false;
      if (data?.id && staff?.clientId) {
        const { error: ce } = await (supabase as any).rpc("set_project_client", { _project_id: data.id, _client_id: staff.clientId });
        if (ce) clientFailed = true;
      }

      // Importação de arquivo: grava tudo numa operação só; se falhar, o projeto fica e o usuário é avisado.
      let imported: any = null;
      let importFailed: string | null = null;
      if (data?.id && staff?.importPayload) {
        const { data: r, error: ie } = await (supabase as any).rpc("finance_import_project_data", { _project_id: data.id, _payload: staff.importPayload });
        if (ie) importFailed = String(ie.message ?? "erro");
        else imported = r;
      }

      let linked = 0;
      let linkFailed = false;
      if (data?.id && board_id) {
        try {
          linked = await linkBoardDemandsToProject(data.id, board_id);
        } catch {
          linkFailed = true;
        }
      }
      return { ...(data as any), __linked: linked, __linkFailed: linkFailed, __imported: imported, __importFailed: importFailed, __clientFailed: clientFailed };
    },
    onSuccess: (data: any) => {
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
      if (data?.id) {
        qc.invalidateQueries({ queryKey: ["folder-demand-ids", data.id] });
        // E-mail para o dono e os gestores financeiros: o faturamento do projeto precisa ser configurado.
        void notifyProjectCreatedEmail({ projectId: data.id, projectName: String(data.name ?? "") });
      }
      if (data?.__clientFailed) {
        toast.warning("Projeto criado, mas o cliente não foi vinculado. O vínculo pode ser feito em Painel Financeiro › Clientes.");
      } else {
        for (const key of ["finance-client-projects", "client-finance", "team-projects-setup"]) qc.invalidateQueries({ queryKey: [key] });
      }
      if (data?.__importFailed) {
        toast.warning(data.__importFailed.includes("PERIOD_CLOSED")
          ? "Projeto criado, mas a importação tinha mês fechado e nada foi gravado. Cadastre os dados no financeiro do projeto."
          : "Projeto criado, mas a importação não foi gravada. Tente cadastrar os dados no financeiro do projeto.");
      } else if (data?.__imported) {
        const i = data.__imported;
        qc.invalidateQueries({ queryKey: ["finance-table"] });
        toast.success(`Importados: ${i.revenues ? "contrato, " : ""}${i.costs} custo(s), ${i.people} pessoa(s)${i.params ? ", parâmetros" : ""}`);
      }
      if (data?.__linkFailed) {
        toast.warning("Projeto criado, mas não foi possível incluir as demandas do quadro");
      } else if (data?.__linked) {
        toast.success(`Projeto criado · ${data.__linked} demanda(s) do quadro adicionadas`);
      } else {
        toast.success("Projeto criado com sucesso");
      }
    },
    onError: (e: any) => {
      const m = String(e?.message ?? "");
      if (m.includes("MEMBER_NOT_IN_PERFORMANCE")) toast.error("Algum integrante não faz parte da performance escolhida");
      else if (m.includes("PERFORMANCE_REQUIRED")) toast.error("Escolha a performance que vai atuar no projeto");
      else if (m.includes("PROJECT_MEMBERS_REQUIRED")) toast.error("Escolha ao menos um integrante da performance");
      else toast.error("Erro ao criar projeto");
    },

  });
}

export function useUpdateFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { id: string; name?: string; color?: string }) => {
      const { id, ...updates } = params;
      const { data, error } = await supabase
        .from("projects")
        .update(updates)
        .eq("id", id)
        .select()
        .maybeSingle();
      if (error && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folders")
          .update(updates)
          .eq("id", id)
          .select()
          .maybeSingle();
        if (legacy.error) throw legacy.error;
        return legacy.data;
      }
      if (error) throw error;
      return data;
    },
    onMutate: async (params) => {
      await qc.cancelQueries({ queryKey: ["demand-folders"] });
      const snapshots = qc.getQueriesData<DemandFolder[]>({ queryKey: ["demand-folders"] });
      snapshots.forEach(([key, old]) => {
        if (!old) return;
        qc.setQueryData<DemandFolder[]>(key, old.map((f) =>
          f.id === params.id
            ? { ...f, ...(params.name !== undefined ? { name: params.name } : {}), ...(params.color !== undefined ? { color: params.color } : {}) }
            : f
        ));
      });
      return { snapshots };
    },
    onError: (_err, _vars, context) => {
      context?.snapshots?.forEach(([key, data]) => qc.setQueryData(key, data));
      toast.error("Erro ao atualizar projeto");
    },
    onSuccess: () => {
      toast.success("Projeto atualizado");
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
    },
  });
}

/** Mensagem em português para a recusa de `delete_project`. */
export const deleteProjectMessage = (raw?: string | null) =>
  String(raw ?? "").includes("PERIOD_CLOSED") ? "Este projeto tem mês financeiro já fechado e não pode ser excluído. Inative-o em vez de excluir."
  : String(raw ?? "").includes("FORBIDDEN") ? "Você não tem permissão para excluir este projeto."
  : "Erro ao excluir projeto";

export function useDeleteFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (folderId: string) => {
      // RPC: checks who may delete, removes the project's billing with it and refuses closed months.
      const { error } = await (supabase as any).rpc("delete_project", { _project_id: folderId });
      if (error && !/FORBIDDEN|PERIOD_CLOSED|NOT_FOUND/.test(error.message || "") && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folders")
          .delete()
          .eq("id", folderId);
        if (legacy.error) throw legacy.error;
        return;
      }
      if (error) throw error;
    },
    onSuccess: () => {
      // Tudo o que lista projetos ou soma seus números.
      qc.invalidateQueries({ predicate: (q) => /^(demand-folders|folder-demand-ids|project-|team-projects-|finance-|client-finance|plan-vs-actual)/.test(String(q.queryKey[0])) });
      toast.success("Projeto excluído");
    },
    onError: (e: any) => toast.error(deleteProjectMessage(e?.message)),
  });
}

export function useAddDemandToFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { folder_id: string; demand_id: string }) => {
      const { error } = await supabase
        .from("project_demands")
        .insert({ project_id: params.folder_id, demand_id: params.demand_id });
      if (error && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folder_items")
          .insert({ folder_id: params.folder_id, demand_id: params.demand_id });
        if (legacy.error) throw legacy.error;
        return;
      }
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
      qc.invalidateQueries({ queryKey: ["folder-demand-ids", vars.folder_id] });
    },
    onError: () => toast.error("Erro ao adicionar demanda ao projeto"),
  });
}

export function useRemoveDemandFromFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { folder_id: string; demand_id: string }) => {
      const { error } = await supabase
        .from("project_demands")
        .delete()
        .eq("project_id", params.folder_id)
        .eq("demand_id", params.demand_id);
      if (error && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folder_items")
          .delete()
          .eq("folder_id", params.folder_id)
          .eq("demand_id", params.demand_id);
        if (legacy.error) throw legacy.error;
        return;
      }
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
      qc.invalidateQueries({ queryKey: ["folder-demand-ids", vars.folder_id] });
    },
    onError: () => toast.error("Erro ao remover demanda do projeto"),
  });
}

// Sharing hooks
export function useShareFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { folder_id: string; user_id: string; permission?: FolderPermission }) => {
      const { error } = await supabase
        .from("project_shares")
        .insert({
          project_id: params.folder_id,
          user_id: params.user_id,
          permission: params.permission || "view",
        } as any);
      if (error && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folder_shares")
          .insert({
            folder_id: params.folder_id,
            user_id: params.user_id,
            permission: params.permission || "view",
          });
        if (legacy.error) throw legacy.error;
        return;
      }
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
      toast.success("Projeto compartilhado");
    },
    onError: () => toast.error("Erro ao compartilhar projeto"),
  });
}

export function useUpdateFolderSharePermission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { folder_id: string; user_id: string; permission: FolderPermission }) => {
      const { error } = await supabase
        .from("project_shares")
        .update({ permission: params.permission } as any)
        .eq("project_id", params.folder_id)
        .eq("user_id", params.user_id);
      if (error && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folder_shares")
          .update({ permission: params.permission })
          .eq("folder_id", params.folder_id)
          .eq("user_id", params.user_id);
        if (legacy.error) throw legacy.error;
        return;
      }
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
      toast.success("Permissão atualizada");
    },
    onError: () => toast.error("Erro ao atualizar permissão"),
  });
}

export function useUnshareFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: { folder_id: string; user_id: string }) => {
      const { error } = await supabase
        .from("project_shares")
        .delete()
        .eq("project_id", params.folder_id)
        .eq("user_id", params.user_id);
      if (error && shouldFallbackToLegacyFolders(error)) {
        const legacy = await (supabase as any)
          .from("demand_folder_shares")
          .delete()
          .eq("folder_id", params.folder_id)
          .eq("user_id", params.user_id);
        if (legacy.error) throw legacy.error;
        return;
      }
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
      toast.success("Compartilhamento removido");
    },
    onError: () => toast.error("Erro ao remover compartilhamento"),
  });
}
