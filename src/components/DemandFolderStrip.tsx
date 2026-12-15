import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { FolderOpen, Plus, MoreVertical, Pencil, Trash2, ListChecks, Users, Share2, LayoutGrid, Globe, AlertTriangle } from "lucide-react";
import { useDemandFolders, useCreateFolder, useUpdateFolder, useDeleteFolder, DemandFolder } from "@/hooks/useDemandFolders";
import { useBoards } from "@/hooks/useBoards";
import { useAuth } from "@/lib/auth";
import { CreateFolderDialog, type ProjectStaff } from "@/components/CreateFolderDialog";
import { FolderDemandManager } from "@/components/FolderDemandManager";
import { FolderShareDialog } from "@/components/FolderShareDialog";
import { MoveFolderToBoardDialog } from "@/components/MoveFolderToBoardDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

interface DemandFolderStripProps {
  teamId: string | null;
  boardId?: string | null;
  selectedFolderId?: string | null;
  onSelectFolder?: (folderId: string | null) => void;
}

const SCOPE_STORAGE_KEY = "demandFolderStripScope";

export function DemandFolderStrip({ teamId, boardId, selectedFolderId, onSelectFolder }: DemandFolderStripProps) {
  const navigate = useNavigate();
  const { user } = useAuth();

  // Default: only projects from the currently selected board.
  const [showAllProjects, setShowAllProjects] = useState<boolean>(() => {
    return localStorage.getItem(SCOPE_STORAGE_KEY) === "all";
  });

  const toggleScope = () => {
    setShowAllProjects((prev) => {
      const next = !prev;
      localStorage.setItem(SCOPE_STORAGE_KEY, next ? "all" : "board");
      return next;
    });
  };

  const { data: folders, isError: foldersError, refetch: refetchFolders } = useDemandFolders(teamId, user?.id, {
    scope: showAllProjects ? "all" : "board",
    boardId: boardId ?? null,
  });
  // Quando o quadro atual não tem projetos, mostra quantos existem nos outros
  // quadros — senão o usuário acha que os projetos dele sumiram ao trocar de quadro.
  const boardHasNoProjects = !showAllProjects && !!folders && folders.length === 0;
  const { data: allFolders } = useDemandFolders(teamId, user?.id, {
    scope: "all",
    enabled: boardHasNoProjects,
  });
  const projectsElsewhere = boardHasNoProjects ? (allFolders?.length ?? 0) : 0;
  const { data: boards } = useBoards(teamId);
  const boardNameById = new Map((boards || []).map((b) => [b.id, b.name]));

  const createFolder = useCreateFolder();
  const updateFolder = useUpdateFolder();
  const deleteFolder = useDeleteFolder();

  const [createOpen, setCreateOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<DemandFolder | null>(null);
  const [managingFolder, setManagingFolder] = useState<DemandFolder | null>(null);
  const [sharingFolder, setSharingFolder] = useState<DemandFolder | null>(null);
  const [movingFolder, setMovingFolder] = useState<DemandFolder | null>(null);

  const handleCreate = (name: string, color: string, staff?: ProjectStaff) => {
    if (!teamId || !user?.id) return;
    createFolder.mutate({ name, color, team_id: teamId, created_by: user.id, board_id: boardId ?? null, staff });
  };


  const handleEdit = (name: string, color: string) => {
    if (!editingFolder) return;
    updateFolder.mutate({ id: editingFolder.id, name, color });
    setEditingFolder(null);
  };

  const handleDelete = (folder: DemandFolder) => {
    if (selectedFolderId === folder.id) {
      onSelectFolder?.(null);
    } else {
      onSelectFolder?.(folder.id);
    }
    deleteFolder.mutate(folder.id);
  };

  const handleFolderClick = (folder: DemandFolder) => {
    navigate(`/app/folders/${folder.id}`);
  };

  return (
    <>
      <div className="flex items-center gap-2.5 overflow-x-auto pb-1 scrollbar-thin">
        {folders?.map((folder) => {
          const isOwner = folder.is_owner;
          const isShared = !isOwner;
          const hasShares = (folder.shared_with?.length || 0) > 0;
          const myShare = !isOwner
            ? folder.shared_with?.find((s) => s.user_id === user?.id)
            : undefined;
          const canEdit = isOwner || folder.can_manage === true || myShare?.permission === "edit";

          return (
            <div
              key={folder.id}
              onClick={() => handleFolderClick(folder)}
              className={cn(
                "group relative flex items-center gap-2 px-3 py-2 rounded-xl border cursor-pointer transition-all duration-200 shrink-0 min-w-[140px] max-w-[200px]",
                "bg-muted/40 hover:bg-muted/70",
                selectedFolderId === folder.id
                  ? "ring-2 ring-primary border-primary/40 bg-primary/5"
                  : "border-border/50 hover:border-border"
              )}
            >
              <FolderOpen
                className="h-5 w-5 shrink-0"
                style={{ color: folder.color }}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <p className="text-xs font-medium truncate text-foreground">{folder.name}</p>
                  {isShared && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Share2 className="h-3 w-3 text-muted-foreground shrink-0" />
                      </TooltipTrigger>
                      <TooltipContent>Compartilhada com você</TooltipContent>
                    </Tooltip>
                  )}
                  {isOwner && hasShares && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Users className="h-3 w-3 text-muted-foreground shrink-0" />
                      </TooltipTrigger>
                      <TooltipContent>Compartilhada com {folder.shared_with!.length} pessoa(s)</TooltipContent>
                    </Tooltip>
                  )}
                </div>
                <p className="text-[10px] text-muted-foreground truncate">
                  {folder.item_count || 0} {folder.item_count === 1 ? "demanda" : "demandas"}
                  {showAllProjects && (
                    <>
                      {" · "}
                      {folder.board_id ? boardNameById.get(folder.board_id) || "Outro quadro" : "Sem quadro"}
                    </>
                  )}
                </p>

              </div>

              {/* Context menu - only for owners, shared users get limited menu */}
              <DropdownMenu>
                <DropdownMenuTrigger
                  onClick={(e) => e.stopPropagation()}
                  className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded hover:bg-background/80"
                >
                  <MoreVertical className="h-3.5 w-3.5 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {canEdit && (
                    <>
                      <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setManagingFolder(folder); }}>
                        <ListChecks className="h-4 w-4 mr-2" />
                        Gerenciar demandas
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setSharingFolder(folder); }}>
                        <Users className="h-4 w-4 mr-2" />
                        Compartilhar
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setEditingFolder(folder); }}>
                        <Pencil className="h-4 w-4 mr-2" />
                        Renomear
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setMovingFolder(folder); }}>
                        <LayoutGrid className="h-4 w-4 mr-2" />
                        Mover para outro quadro
                      </DropdownMenuItem>

                      {isOwner && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={(e) => { e.stopPropagation(); handleDelete(folder); }}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="h-4 w-4 mr-2" />
                            Excluir
                          </DropdownMenuItem>
                        </>
                      )}
                    </>
                  )}
                  {!canEdit && (
                    <DropdownMenuItem
                      onClick={(e) => e.stopPropagation()}
                      className="text-muted-foreground"
                      disabled
                    >
                      <Share2 className="h-4 w-4 mr-2" />
                      Compartilhada com você
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        })}

        {/* Falha ao carregar: nunca deixar parecer que não há projetos */}
        {foldersError && (
          <button
            type="button"
            onClick={() => refetchFolders()}
            className="flex items-center gap-2 px-3 py-2 rounded-xl border border-destructive/40 bg-destructive/5 text-destructive text-xs font-medium shrink-0 hover:bg-destructive/10 transition-colors"
          >
            <AlertTriangle className="h-4 w-4" />
            Não foi possível carregar os projetos · Tentar novamente
          </button>
        )}

        {/* Quadro sem projetos, mas a equipe tem projetos em outros quadros */}
        {!foldersError && projectsElsewhere > 0 && (
          <button
            type="button"
            onClick={toggleScope}
            className="flex items-center gap-2 px-3 py-2 rounded-xl border border-border/60 bg-muted/40 text-xs text-muted-foreground shrink-0 hover:border-primary/50 hover:text-primary hover:bg-primary/5 transition-colors"
          >
            <FolderOpen className="h-4 w-4" />
            <span className="whitespace-nowrap">
              Nenhum projeto neste quadro · {projectsElsewhere} {projectsElsewhere === 1 ? "projeto" : "projetos"} em outros quadros
            </span>
          </button>
        )}

        {/* Create folder card */}
        <button
          onClick={() => setCreateOpen(true)}
          className={cn(
            "flex items-center gap-2 px-3 py-2 rounded-xl border-2 border-dashed cursor-pointer transition-all duration-200 shrink-0 min-w-[140px]",
            "border-border/60 hover:border-primary/50 hover:bg-primary/5 text-muted-foreground hover:text-primary"
          )}
        >
          <div className="flex items-center justify-center h-5 w-5 shrink-0">
            <Plus className="h-4 w-4" />
          </div>
          <span className="text-xs font-medium whitespace-nowrap">
            {(!folders || folders.length === 0) ? "Criar projeto" : "Novo projeto"}
          </span>
        </button>

        {/* Scope toggle */}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={toggleScope}
              className={cn(
                "flex items-center gap-2 px-3 py-2 rounded-xl border transition-all duration-200 shrink-0",
                showAllProjects
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border/60 text-muted-foreground hover:border-primary/50 hover:text-primary hover:bg-primary/5"
              )}
            >
              {showAllProjects ? <Globe className="h-4 w-4" /> : <LayoutGrid className="h-4 w-4" />}
              <span className="text-xs font-medium whitespace-nowrap">
                {showAllProjects ? "Somente deste quadro" : "Ver todos os projetos"}
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {showAllProjects
              ? "Voltar a exibir apenas os projetos do quadro atual"
              : "Exibir os projetos de todos os quadros da equipe"}
          </TooltipContent>
        </Tooltip>
      </div>


      {/* Dialogs */}
      <CreateFolderDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onConfirm={handleCreate}
        teamId={teamId}
      />

      {editingFolder && (
        <CreateFolderDialog
          open={!!editingFolder}
          onOpenChange={(open) => !open && setEditingFolder(null)}
          onConfirm={handleEdit}
          initialName={editingFolder.name}
          initialColor={editingFolder.color}
          isEditing
        />
      )}

      {managingFolder && (
        <FolderDemandManager
          open={!!managingFolder}
          onOpenChange={(open) => !open && setManagingFolder(null)}
          folderId={managingFolder.id}
          folderName={managingFolder.name}
          teamId={teamId}
        />
      )}

      {sharingFolder && (
        <FolderShareDialog
          open={!!sharingFolder}
          onOpenChange={(open) => !open && setSharingFolder(null)}
          folderId={sharingFolder.id}
          folderName={sharingFolder.name}
          teamId={teamId}
          sharedWith={sharingFolder.shared_with || []}
        />
      )}

      {movingFolder && (
        <MoveFolderToBoardDialog
          open={!!movingFolder}
          onOpenChange={(open) => !open && setMovingFolder(null)}
          teamId={teamId}
          folderId={movingFolder.id}
          folderName={movingFolder.name}
          currentBoardId={movingFolder.board_id ?? null}
        />
      )}
    </>

  );
}
