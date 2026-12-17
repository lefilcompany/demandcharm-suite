import { useEffect, useMemo, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { Briefcase, Building2, Plus, Search, Users, Pencil, Trash2, MoreVertical, Share2, AlertTriangle, RefreshCw, LayoutGrid, Landmark } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useSelectedTeam } from "@/contexts/TeamContext";
import { useAuth } from "@/lib/auth";
import { useTeamMembers } from "@/hooks/useTeamMembers";
import {
  useDemandFolders,
  useCreateFolder,
  useUpdateFolder,
  useDeleteFolder,
  type DemandFolder,
} from "@/hooks/useDemandFolders";
import { useBoards } from "@/hooks/useBoards";
import { useFinanceAccess } from "@/hooks/useFinance";
import { useQuery } from "@tanstack/react-query";
import { Power } from "lucide-react";
import { ProBonoBadge, ProjectStatusBadge, useProjectStatusToggle } from "@/components/projects/ProjectStatusControl";
import { supabase } from "@/integrations/supabase/client";
import { exclusiveBoardIds } from "@/lib/projectDemands";
import { BoardProjectMapDialog } from "@/components/projects/BoardProjectMapDialog";
import type { BoardLinksInfo } from "@/lib/finance/boardLinks";
import { CreateFolderDialog, type ProjectStaff } from "@/components/CreateFolderDialog";
import { FolderShareDialog } from "@/components/FolderShareDialog";
import { useTeamPerformances } from "@/hooks/useTeamPositions";
import { useModuleAccess } from "@/hooks/useModuleAccess";
import { canUseModule } from "@/lib/access/profiles";
import { AssignLegacyPerformanceDialog } from "@/components/finance/AssignLegacyPerformanceDialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export default function Projects() {
  const { selectedTeamId } = useSelectedTeam();
  const { user } = useAuth();
  const navigate = useNavigate();
  const {
    data: projects = [],
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useDemandFolders(selectedTeamId, user?.id);
  const clientIds = useMemo(() => [...new Set(projects.map((p) => p.client_id).filter((id): id is string => !!id))].sort(), [projects]);
  const clientsQuery = useQuery({
    queryKey: ["project-client-names", selectedTeamId, user?.id, clientIds],
    enabled: !!selectedTeamId && !!user?.id && clientIds.length > 0,
    queryFn: async () => {
      const names = new Map<string, string>();
      // Only linked names, under existing RLS; bounded batches avoid response caps.
      for (let offset = 0; offset < clientIds.length; offset += 200) {
        const { data, error } = await supabase.from("finance_clients")
          .select("id, name").eq("team_id", selectedTeamId!)
          .in("id", clientIds.slice(offset, offset + 200));
        if (error) throw error;
        for (const client of data ?? []) names.set(client.id, client.name);
      }
      return names;
    },
  });
  // "Gestão financeira" no menu do projeto: só com permissão no perfil de acesso ou sendo dono da equipe.
  const financeAccess = useFinanceAccess(selectedTeamId);
  const { data: projectBoards = [] } = useBoards(selectedTeamId);
  const performanceQuery = useTeamPerformances(selectedTeamId);
  const performances = performanceQuery.data ?? [];
  const moduleAccess = useModuleAccess();
  const canAssignPerformance = !moduleAccess.isError && canUseModule(moduleAccess.data, "projects.edit");
  const perfById = new Map(performances.map((p) => [p.id, p]));
  const boardNameById = new Map(projectBoards.map((b) => [b.id, b.name]));
  const { data: staffRows = [] } = useQuery({
    queryKey: ["project-staff-all", selectedTeamId],
    enabled: !!selectedTeamId,
    queryFn: async () => {
      const { data, error } = await supabase.from("project_members").select("project_id, user_id").eq("team_id", selectedTeamId!);
      if (error) throw error;
      return data ?? [];
    },
  });
  const staffByProject = new Map<string, string[]>();
  staffRows.forEach((r) => staffByProject.set(r.project_id, [...(staffByProject.get(r.project_id) ?? []), r.user_id]));
  const { data: boardLinks = [], isSuccess: boardLinksLoaded } = useQuery({
    queryKey: ["project-board-links", selectedTeamId, user?.id],
    enabled: !!selectedTeamId && !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("project_boards" as any)
        .select("project_id, board_id, valid_from, valid_to")
        .eq("team_id", selectedTeamId!);
      if (error) throw error;
      const today = new Date().toISOString().substring(0, 10);
      return ((data as any[]) || []).filter((l) => !l.valid_to || String(l.valid_to).substring(0, 10) >= today);
    },
  });
  const { data: demandBoardLinks = [] } = useQuery({
    queryKey: ["project-demand-board-links", selectedTeamId, user?.id],
    enabled: !!selectedTeamId && !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("project_demands" as any)
        .select("project_id, demand_id, demands!inner(board_id, team_id)")
        .eq("demands.team_id", selectedTeamId!);
      if (error) throw error;
      return ((data as any[]) || []).map((r) => ({ project_id: r.project_id, demand_id: r.demand_id, board_id: r.demands?.board_id }));
    },
  });
  // Demandas dos quadros vinculados a um só projeto também contam no cartão (mesma regra da tela do projeto).
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const linkedBoardsByProject = useMemo(() => {
    const m = new Map<string, string[]>();
    [...new Set((boardLinks as any[]).map((l) => l.project_id as string))].forEach((id) =>
      m.set(id, exclusiveBoardIds(boardLinks as any[], id, today)));
    return m;
  }, [boardLinks, today]);
  const countBoardIds = useMemo(() => [...new Set([...linkedBoardsByProject.values()].flat())].sort(), [linkedBoardsByProject]);
  const { data: linkedBoardDemands = [] } = useQuery({
    queryKey: ["project-linked-board-demands", selectedTeamId, countBoardIds.join(","), user?.id],
    enabled: !!selectedTeamId && !!user?.id && countBoardIds.length > 0,
    queryFn: async () => {
      const rows: { id: string; board_id: string }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("demands").select("id, board_id").in("board_id", countBoardIds).eq("archived", false).order("id").range(from, from + 999);
        if (error) throw error;
        rows.push(...((data as any[]) || []));
        if (!data || data.length < 1000) break;
      }
      return rows;
    },
  });
  const extraDemandCount = useMemo(() => {
    const m = new Map<string, number>();
    linkedBoardsByProject.forEach((boards, projectId) => {
      if (!boards.length) return;
      const explicit = new Set((demandBoardLinks as any[]).filter((l) => l.project_id === projectId).map((l) => l.demand_id));
      m.set(projectId, linkedBoardDemands.filter((d) => boards.includes(d.board_id) && !explicit.has(d.id)).length);
    });
    return m;
  }, [linkedBoardsByProject, linkedBoardDemands, demandBoardLinks]);

  // Project readers may not belong to its boards. Reuse the authorized project
  // catalog for their names instead of treating missing board membership as no link.
  const missingNameProjects = [...new Set((boardLinks as any[])
    .filter((l) => !boardNameById.has(l.board_id) && projects.some((p) => p.id === l.project_id))
    .map((l) => l.project_id as string))].sort();
  const { data: linkedBoardNames = new Map<string, string>() } = useQuery({
    queryKey: ["project-board-links", "card-names", selectedTeamId, user?.id, missingNameProjects.join(",")],
    enabled: !!user && !!selectedTeamId && missingNameProjects.length > 0,
    queryFn: async () => {
      const names = new Map<string, string>();
      for (let offset = 0; offset < missingNameProjects.length; offset += 4) {
        const results = await Promise.all(missingNameProjects.slice(offset, offset + 4).map(async (id) => {
          const { data, error } = await (supabase.rpc as any)("get_project_board_links", { _project_id: id });
          if (error) throw error;
          return data as BoardLinksInfo;
        }));
        for (const info of results) for (const link of info?.links ?? []) names.set(link.board_id, link.board_name);
      }
      return names;
    },
  });

  const boardsByProject = useMemo(() => {
    const m = new Map<string, string[]>();
    [...(boardLinks as any[]), ...(demandBoardLinks as any[])].forEach((l) => {
      const name = boardNameById.get(l.board_id) ?? linkedBoardNames.get(l.board_id);
      if (!name) return;
      const arr = m.get(l.project_id) || [];
      if (!arr.includes(name)) arr.push(name);
      m.set(l.project_id, arr);
    });
    return m;
  }, [boardLinks, demandBoardLinks, projectBoards, linkedBoardNames]);

  const { data: teamMembers = [] } = useTeamMembers(selectedTeamId);
  const createMutation = useCreateFolder();
  const updateMutation = useUpdateFolder();
  const deleteMutation = useDeleteFolder();

  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const onlyNoBoard = params.get("quadro") === "sem";
  const setOnlyNoBoard = (on: boolean) => setParams((prev) => { const n = new URLSearchParams(prev); if (on) n.set("quadro", "sem"); else n.delete("quadro"); return n; }, { replace: true });
  // Projeto sem quadro vinculado: não recebe demandas nem horas de nenhum quadro.
  const linkedProjectIds = useMemo(() => new Set((boardLinks as any[]).map((l) => l.project_id as string)), [boardLinks]);
  const [editing, setEditing] = useState<DemandFolder | null>(null);
  const [sharing, setSharing] = useState<DemandFolder | null>(null);
  const [deleting, setDeleting] = useState<DemandFolder | null>(null);
  const [assigning, setAssigning] = useState<{ project_id: string; name: string; team_id: string } | null>(null);

  useEffect(() => {
    setAssigning(null);
  }, [selectedTeamId, user?.id]);

  const memberMap = useMemo(() => {
    const m = new Map<string, any>();
    (teamMembers as any[]).forEach((tm) => m.set(tm.user_id, tm.profile));
    return m;
  }, [teamMembers]);

  const accessible = useMemo(() => {
    if (!user) return [];
    // Visibilidade decidida no banco (dono da equipe, gestor de projetos, integrantes).
    return projects;
  }, [projects, user]);

  // Só afirma "sem quadro" depois que os vínculos carregaram: lista ainda vazia não é ausência de vínculo.
  const hasNoBoard = (id: string) => boardLinksLoaded && !linkedProjectIds.has(id);
  const noBoardCount = accessible.filter((p) => hasNoBoard(p.id)).length;
  const canOpenMap = accessible.some((p) => p.is_owner === true || p.can_manage === true);
  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return accessible.filter((p) => (!q || p.name.toLowerCase().includes(q)) && (!onlyNoBoard || (boardLinksLoaded && !linkedProjectIds.has(p.id))));
  }, [accessible, search, onlyNoBoard, linkedProjectIds, boardLinksLoaded]);

  const handleCreate = (name: string, color: string, staff?: ProjectStaff) => {
    if (!selectedTeamId || !user) return;
    createMutation.mutate({ name, color, team_id: selectedTeamId, created_by: user.id, staff });
  };

  const handleUpdate = (name: string, color: string) => {
    if (!editing) return;
    updateMutation.mutate({ id: editing.id, name, color });
    setEditing(null);
  };

  return (
    <div className="container max-w-7xl mx-auto px-4 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Projetos</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Organize demandas da equipe em projetos compartilháveis
          </p>
        </div>
        <Button
          onClick={() => setCreateOpen(true)}
          className="group h-10 gap-2 rounded-full bg-primary pl-2 pr-5 font-semibold text-primary-foreground shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary-strong hover:shadow-lg hover:shadow-primary/30 active:translate-y-0 active:shadow-sm focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-foreground/25 transition-transform duration-300 group-hover:rotate-90 group-hover:bg-primary-foreground/35">
            <Plus className="h-4 w-4" />
          </span>
          Novo projeto
        </Button>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="Buscar projetos..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-10 h-10"
        />
      </div>

      {(noBoardCount > 0 || onlyNoBoard || canOpenMap) && (
        <div className="flex flex-wrap items-center gap-2">
          {(noBoardCount > 0 || onlyNoBoard) && (
            <button type="button" aria-pressed={onlyNoBoard} onClick={() => setOnlyNoBoard(!onlyNoBoard)}
              className={`h-8 rounded-full border px-3 text-xs font-medium transition-colors ${onlyNoBoard ? "border-primary bg-primary text-primary-foreground" : "border-primary/50 hover:border-primary hover:text-primary"}`}>
              Sem quadro <span className="tabular-nums opacity-80">{noBoardCount}</span>
            </button>
          )}
          {canOpenMap && (
            <Button variant="outline" size="sm" className="ml-auto h-8 gap-1.5 rounded-full" onClick={() => setMapOpen(true)}>
              <LayoutGrid className="h-3.5 w-3.5" />Quadros e projetos
            </Button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-12 text-sm text-muted-foreground">Carregando...</div>
      ) : isError ? (
        // A falha de rede nunca pode parecer "nenhum projeto": o usuário precisa
        // saber que a lista não foi carregada e poder tentar de novo.
        <div
          role="alert"
          className="flex flex-col items-center justify-center py-20 text-center border border-dashed border-destructive/40 rounded-2xl bg-destructive/5"
        >
          <div className="h-14 w-14 rounded-2xl bg-destructive/10 flex items-center justify-center mb-4">
            <AlertTriangle className="h-7 w-7 text-destructive" />
          </div>
          <h3 className="text-base font-semibold mb-1">Não foi possível carregar os projetos</h3>
          <p className="text-sm text-muted-foreground max-w-sm mb-4">
            Seus projetos continuam salvos. Verifique a conexão e tente novamente.
          </p>
          <Button variant="outline" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`h-4 w-4 mr-2 ${isFetching ? "animate-spin" : ""}`} />
            Tentar novamente
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center border border-dashed rounded-2xl bg-muted/20">
          <div className="h-14 w-14 rounded-2xl bg-[#F28705]/10 flex items-center justify-center mb-4">
            <Briefcase className="h-7 w-7 text-[#F28705]" />
          </div>
          <h3 className="text-base font-semibold mb-1">
            {search || onlyNoBoard ? "Nenhum projeto encontrado" : "Nenhum projeto ainda"}
          </h3>
          <p className="text-sm text-muted-foreground max-w-sm mb-4">
            {onlyNoBoard && !search
              ? "Todos os projetos têm ao menos um quadro vinculado."
              : search
              ? "Tente buscar com outro termo."
              : "Crie projetos para agrupar demandas relacionadas e compartilhar com a equipe."}
          </p>
          {!search && !onlyNoBoard && (
            <Button
              onClick={() => setCreateOpen(true)}
              className="bg-[#F28705] hover:bg-[#D97706] text-white"
            >
              <Plus className="h-4 w-4 mr-2" /> Criar primeiro projeto
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((project) => {
            const myShare = project.shared_with?.find((s) => s.user_id === user?.id);
            const canEdit = project.is_owner === true || project.can_manage === true || myShare?.permission === "edit";
            const canDelete = project.can_delete === true;
            const myAccess: "owner" | "edit" | "view" = project.is_owner
              ? "owner"
              : project.can_manage || myShare?.permission === "edit"
              ? "edit"
              : "view";
            return (
              <ProjectCard
                key={project.id}
                project={{ ...project, item_count: (project.item_count ?? 0) + (extraDemandCount.get(project.id) ?? 0) }}
                clientName={project.client_id ? clientsQuery.data?.get(project.client_id) : undefined}
                clientLoading={!!project.client_id && clientsQuery.isPending && !clientsQuery.isError}
                boardNames={(() => {
                  const names = [...(boardsByProject.get(project.id) || [])];
                  const legacy = project.board_id ? boardNameById.get(project.board_id) : undefined;
                  if (legacy && !names.includes(legacy)) names.unshift(legacy);
                  return names;
                })()}
                noBoardLink={hasNoBoard(project.id)}
                memberMap={memberMap}
                ownerProfile={memberMap.get(project.created_by)}
                onOpen={() => navigate(`/app/projects/${project.id}`)}
                onEdit={() => setEditing(project)}
                performance={perfById.get(project.performance_id ?? "")}
                onAssignPerformance={canAssignPerformance && !project.performance_id
                  ? () => setAssigning({ project_id: project.id, name: project.name, team_id: project.team_id })
                  : undefined}
                staffIds={staffByProject.get(project.id) ?? []}
                onShare={() => setSharing(project)}
                onDelete={() => setDeleting(project)}
                canManage={canEdit}
                canDelete={canDelete}
                myAccess={myAccess}
                canSeeFinance={financeAccess.hasModule}
                onOpenFinance={() => navigate(`/app/projects/${project.id}/finance`)}
              />

            );
          })}
        </div>
      )}

      <AssignLegacyPerformanceDialog
        key={`${selectedTeamId}:${user?.id}`}
        project={canAssignPerformance && assigning?.team_id === selectedTeamId ? assigning : null}
        perfs={performances}
        isLoading={performanceQuery.isLoading}
        isError={performanceQuery.isError}
        onRetry={() => { void performanceQuery.refetch(); }}
        onOpenChange={(open) => { if (!open) setAssigning(null); }}
      />

      {mapOpen && <BoardProjectMapDialog teamId={selectedTeamId} open onOpenChange={setMapOpen} />}
      <CreateFolderDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onConfirm={handleCreate}
        teamId={selectedTeamId}
      />

      {editing && (
        <CreateFolderDialog
          open={true}
          onOpenChange={(o) => !o && setEditing(null)}
          onConfirm={handleUpdate}
          initialName={editing.name}
          initialColor={editing.color}
          isEditing
        />
      )}

      {sharing && selectedTeamId && (
        <FolderShareDialog
          open={true}
          onOpenChange={(o) => !o && setSharing(null)}
          folderId={sharing.id}
          folderName={sharing.name}
          teamId={selectedTeamId}
          sharedWith={sharing.shared_with || []}
        />
      )}

      {deleting && (
        <AlertDialog open onOpenChange={(o) => !o && setDeleting(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Excluir projeto</AlertDialogTitle>
              <AlertDialogDescription>
                Tem certeza que deseja excluir o projeto "{deleting.name}"? O faturamento, os custos diretos, os integrantes e os vínculos de quadros deste projeto são apagados junto e não podem ser recuperados. As demandas não são excluídas.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  deleteMutation.mutate(deleting.id);
                  setDeleting(null);
                }}
              >
                Excluir
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}

interface ProjectCardProps {
  project: DemandFolder;
  clientName?: string;
  clientLoading: boolean;
  boardNames: string[];
  noBoardLink?: boolean;

  memberMap: Map<string, any>;
  ownerProfile: any;
  onOpen: () => void;
  onEdit: () => void;
  onShare: () => void;
  performance?: { name: string; color: string };
  onAssignPerformance?: () => void;
  staffIds: string[];
  onDelete: () => void;
  canManage: boolean;
  canDelete?: boolean;
  myAccess: "owner" | "edit" | "view";
  canSeeFinance: boolean;
  onOpenFinance: () => void;
}

function ProjectCard({ project, clientName, clientLoading, performance, onAssignPerformance, staffIds, boardNames, noBoardLink, memberMap, ownerProfile, onOpen, onEdit, onShare, onDelete, canManage, canDelete, myAccess, canSeeFinance, onOpenFinance }: ProjectCardProps) {
  const staffUsers = staffIds.map((id) => memberMap.get(id)).filter(Boolean);
  const sharedUsers = (project.shared_with || []).filter((s) => !staffIds.includes(s.user_id)).map((s) => memberMap.get(s.user_id)).filter(Boolean);
  const accessUsers = staffUsers;
  const visibleAvatars = accessUsers.slice(0, 4);
  const extraCount = Math.max(0, accessUsers.length - visibleAvatars.length);

  const createdDate = new Date(project.created_at).toLocaleDateString("pt-BR");
  const statusToggle = useProjectStatusToggle();

  return (
    <div
      onClick={onOpen}
      className={`group cursor-pointer rounded-xl border bg-card p-5 shadow-sm hover:shadow-md hover:border-[#F28705]/40 transition-all ${(project.status ?? "active") === "inactive" ? "opacity-70" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className="h-10 w-10 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: `${project.color}1A` }}
          >
            <Briefcase className="h-5 w-5" style={{ color: project.color }} />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold text-foreground truncate">{project.name}</h3>
            <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground" aria-label="Cliente associado" aria-busy={clientLoading}>
              <Building2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words leading-relaxed sm:line-clamp-2" title={clientName}>
                {!project.client_id ? "Sem cliente associado" : clientLoading ? "Carregando cliente…" : clientName || "Cliente indisponível"}
              </span>
            </p>
            <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground"><ProjectStatusBadge status={project.status} /><ProBonoBadge proBono={project.is_pro_bono} /><span>Criado em {createdDate}</span></p>
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
            <Button variant="ghost" size="icon" className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity">
              <MoreVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            {canSeeFinance && (
              <DropdownMenuItem onClick={onOpenFinance}>
                <Landmark className="h-4 w-4 mr-2" /> Gestão financeira
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={onShare}>
              <Share2 className="h-4 w-4 mr-2" /> {myAccess === "owner" ? "Gerenciar acesso" : "Ver acesso"}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onEdit} disabled={!canManage}>
              <Pencil className="h-4 w-4 mr-2" /> Editar
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => statusToggle.open({ id: project.id, name: project.name, status: project.status ?? "active" })} disabled={!canManage}>
              <Power className="h-4 w-4 mr-2" /> {(project.status ?? "active") === "active" ? "Inativar projeto" : "Ativar projeto"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onDelete} disabled={!(canDelete ?? canManage)} className="text-destructive focus:text-destructive">
              <Trash2 className="h-4 w-4 mr-2" /> Excluir
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span onClick={(e) => e.stopPropagation()}>{statusToggle.dialog}</span>
      </div>

      <div className="mt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-foreground">
            <span className="text-base font-semibold tabular-nums leading-none">{project.item_count ?? 0}</span>
            <span className="text-muted-foreground">demanda{(project.item_count ?? 0) === 1 ? "" : "s"}</span>
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
              myAccess === "owner"
                ? "bg-primary/10 text-primary"
                : myAccess === "edit"
                ? "bg-muted text-foreground"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {myAccess === "owner" ? "Proprietário" : myAccess === "edit" ? "Edição" : "Visualização"}
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground min-w-0" title={boardNames.join(", ")}>
          <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
          {noBoardLink ? (
            <span className="truncate rounded-md border border-primary/50 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-foreground"
              title={boardNames.length ? `Nenhum quadro vinculado. Demandas adicionadas de: ${boardNames.join(", ")}` : "Nenhum quadro vinculado: o projeto não recebe demandas nem horas."}>
              Sem quadro vinculado
            </span>
          ) : boardNames.length === 0 ? (
            <span className="italic">Sem quadro</span>
          ) : (
            <span className="truncate">
              <span className="text-foreground">{boardNames[0]}</span>
              {boardNames.length > 1 && <span> +{boardNames.length - 1}</span>}
            </span>
          )}
        </div>
      </div>

      <div className="mt-4 pt-4 border-t space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Performance</span>
          {performance ? (
            <span
              className="inline-flex max-w-[65%] items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
              style={{ backgroundColor: `${performance.color}1F`, color: performance.color }}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: performance.color }} />
              <span className="truncate">{performance.name}</span>
            </span>
          ) : onAssignPerformance ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={(e) => { e.stopPropagation(); onAssignPerformance(); }}
            >
              Definir performance
            </Button>
          ) : (
            <span className="text-xs italic text-muted-foreground">Não definida</span>
          )}
        </div>
        <div className="flex items-center justify-between gap-3">
          {accessUsers.length === 0 ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Users className="h-3.5 w-3.5" /> Nenhum integrante
            </span>
          ) : (
            <div className="flex min-w-0 items-center gap-2" title={accessUsers.map((p: any) => p?.full_name).join(", ")}>
              <div className="flex -space-x-2 shrink-0">
                {visibleAvatars.map((p, i) => (
                  <Avatar key={i} className="h-7 w-7 ring-2 ring-background">
                    <AvatarImage src={p?.avatar_url || ""} />
                    <AvatarFallback className="text-[10px]">
                      {(p?.full_name || "?").split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                ))}
                {extraCount > 0 && (
                  <div className="h-7 w-7 rounded-full bg-muted ring-2 ring-background flex items-center justify-center text-[10px] font-medium">
                    +{extraCount}
                  </div>
                )}
              </div>
              <div className="min-w-0 leading-tight">
                <p className="text-xs font-medium text-foreground">
                  {accessUsers.length} integrante{accessUsers.length === 1 ? "" : "s"}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {accessUsers.map((p: any) => (p?.full_name || "").split(" ")[0]).join(", ")}
                </p>
              </div>
            </div>
          )}
          {sharedUsers.length > 0 && (
            <span className="shrink-0 inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground" title="Compartilhado em modo leitura">
              +{sharedUsers.length} leitura
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
