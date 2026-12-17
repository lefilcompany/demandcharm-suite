import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, Columns3, FolderOpen, Link2, RotateCw, Share2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { OpsLabel } from "@/components/ops/OpsParts";
import { cn } from "@/lib/utils";
import { fmtHours } from "@/lib/finance/timeSlices";
import { boardLinkMessage } from "@/lib/finance/boardLinks";
import { issueChips } from "@/lib/finance/hoursCheck";
import { ProjectBoardsDialog, useInvalidateBoardLinks } from "@/components/projects/ProjectBoardsDialog";
import { BoardProjectMapDialog } from "@/components/projects/BoardProjectMapDialog";

interface TeamHoursCheck {
  unlinked_boards: { board_id: string; name: string; demands: number; entries: number; hours: number; first_entry: string | null; last_entry: string | null }[];
  shared_boards: { board_id: string; name: string; hours: number; pending_hours: number; projects: { id: string; name: string }[] }[];
  projects_without_board: { project_id: string; name: string; finance_enabled: boolean; status: string; explicit_demands: number }[];
  projects: { id: string; name: string }[];
  entry_issues: { running: number; future_end: number; invalid_start: number };
}
const mmyy = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const FIRST = 5;

/** Onde as horas da equipe ainda não chegam a nenhum projeto: quadros sem projeto, projetos sem quadro e quadros compartilhados. */
export function TeamBoardsCheck({ teamId, className }: { teamId: string | null; className?: string }) {
  const { user } = useAuth();
  const invalidate = useInvalidateBoardLinks();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [target, setTarget] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ id: string; name: string } | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const q = useQuery({
    queryKey: ["team-hours-check", teamId, user?.id],
    enabled: !!user && !!teamId,
    retry: (n, e: any) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as any)("get_team_hours_diagnostics", { _team_id: teamId });
      if (error) throw error;
      return data as TeamHoursCheck;
    },
  });
  if (q.isError) {
    if (String((q.error as any)?.message).includes("FORBIDDEN")) return null;
    return (
      <div className={cn("flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive", className)}>
        <AlertTriangle className="h-4 w-4" />Não foi possível carregar a conferência de quadros e horas.
        <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => q.refetch()}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar de novo</Button>
      </div>
    );
  }
  if (q.isLoading || !q.data) return <Skeleton className={cn("h-16 w-full rounded-xl", className)} />;
  const d = q.data;
  const withHours = d.unlinked_boards.filter((b) => b.hours > 0);
  const unlinkedHours = withHours.reduce((a, b) => a + b.hours, 0);
  const pendingShared = d.shared_boards.reduce((a, b) => a + b.pending_hours, 0);
  const chips = issueChips(d.entry_issues);
  if (!withHours.length && !d.shared_boards.length && !d.projects_without_board.length && !chips.length) return null;
  const canLink = d.projects.length > 0;
  const boards = all ? d.unlinked_boards : d.unlinked_boards.slice(0, FIRST);

  const link = async (boardId: string, boardName: string) => {
    const project = d.projects.find((p) => p.id === target[boardId]);
    if (!project) return;
    setBusy(boardId);
    const { error } = await (supabase.rpc as any)("link_project_board", { _project_id: project.id, _board_id: boardId });
    setBusy(null);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success(`${boardName} vinculado a ${project.name}`, { description: "As horas de todo o histórico do quadro passam a contar nesse projeto." });
    invalidate();
  };

  return (
    <section aria-label="Quadros e horas" className={cn("overflow-hidden rounded-xl border bg-card", className)}>
      {mapOpen && <BoardProjectMapDialog teamId={teamId} open onOpenChange={setMapOpen} />}
      {dialog && <ProjectBoardsDialog projectId={dialog.id} projectName={dialog.name} open onOpenChange={(o) => !o && setDialog(null)} />}
      <header className="flex flex-wrap items-center gap-2 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Quadros e horas</h3>
          <p className="text-xs text-muted-foreground">
            {[withHours.length ? `${fmtHours(unlinkedHours)} em ${withHours.length} quadro(s) sem projeto` : null,
              d.projects_without_board.length ? `${d.projects_without_board.length} projeto(s) sem quadro` : null,
              d.shared_boards.length ? `${fmtHours(pendingShared)} aguardando destino em ${d.shared_boards.length} quadro(s) compartilhado(s)` : null,
            ].filter(Boolean).join(" · ") || "Todos os quadros com horas estão em um projeto."}
          </p>
        </div>
        <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => setMapOpen(true)}><Columns3 className="h-3.5 w-3.5" />Abrir mapa</Button>
        <Button variant="outline" size="sm" className="h-8 gap-1" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Ocultar" : "Conferir"}<ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
        </Button>
      </header>
      {chips.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 border-t px-4 py-2 text-xs text-muted-foreground">
          {chips.map((c) => <span key={c.type} className="rounded-full border border-primary/40 bg-primary/5 px-2 py-0.5 text-[11px] font-medium text-foreground">{c.text}</span>)}
          <span>na equipe. A lista de cada projeto fica em Horas e custos › Conferência das horas.</span>
        </p>
      )}
      {open && (
        <div className="space-y-4 border-t p-4">
          {d.unlinked_boards.length > 0 && (
            <div>
              <OpsLabel className="text-muted-foreground">Quadros sem projeto · {d.unlinked_boards.length}</OpsLabel>
              <p className="mt-1 text-xs text-muted-foreground">As horas destes quadros não entram em nenhum projeto. Ao vincular, entra todo o histórico do quadro.</p>
              <ul className="mt-1.5 divide-y rounded-lg border text-sm">
                {boards.map((b) => (
                  <li key={b.board_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 font-medium"><Columns3 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{b.name}</span></span>
                      <span className="block text-xs text-muted-foreground">
                        {b.entries === 0 ? `${b.demands} demanda(s), nenhuma hora registrada` : `${b.entries} apontamento(s)${b.first_entry ? ` desde ${mmyy(b.first_entry)}` : ""}`}
                      </span>
                    </span>
                    <span className={cn("whitespace-nowrap tabular-nums", b.hours > 0 ? "font-semibold" : "text-muted-foreground")}>{fmtHours(b.hours)}</span>
                    {canLink && (
                      <span className="flex items-center gap-1.5">
                        <Select value={target[b.board_id] ?? ""} onValueChange={(v) => setTarget({ ...target, [b.board_id]: v })}>
                          <SelectTrigger aria-label={`Projeto para ${b.name}`} className="h-8 w-52 text-xs"><SelectValue placeholder="Escolher projeto" /></SelectTrigger>
                          <SelectContent>{d.projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                        </Select>
                        <Button size="sm" className="h-8 gap-1" disabled={!target[b.board_id] || busy === b.board_id} onClick={() => link(b.board_id, b.name)} aria-label={`Vincular ${b.name}`}>
                          <Link2 className="h-3.5 w-3.5" />Vincular
                        </Button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {d.unlinked_boards.length > FIRST && (
                <Button variant="ghost" size="sm" className="mt-1 h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => setAll(!all)}>
                  <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", all && "rotate-180")} />{all ? "Ver menos" : `Ver mais (${d.unlinked_boards.length - FIRST})`}
                </Button>
              )}
            </div>
          )}

          {d.projects_without_board.length > 0 && (
            <div>
              <OpsLabel className="text-muted-foreground">Projetos sem quadro · {d.projects_without_board.length}</OpsLabel>
              <p className="mt-1 text-xs text-muted-foreground">Sem quadro vinculado, o projeto não recebe horas: o zero dele é dado ausente, não trabalho que não aconteceu.</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {d.projects_without_board.map((p) => (
                  <li key={p.project_id}>
                    <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setDialog({ id: p.project_id, name: p.name })} aria-label={`Quadros de ${p.name}`}>
                      <FolderOpen className="h-3.5 w-3.5 text-muted-foreground" />{p.name}
                      {p.explicit_demands > 0 && <span className="text-muted-foreground">· {p.explicit_demands} demanda(s) adicionada(s)</span>}
                      {!p.finance_enabled && <span className="text-muted-foreground">· financeiro desligado</span>}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {d.shared_boards.length > 0 && (
            <div>
              <OpsLabel className="text-muted-foreground">Quadros em mais de um projeto · {d.shared_boards.length}</OpsLabel>
              <p className="mt-1 text-xs text-muted-foreground">As horas destes quadros aguardam a escolha do projeto de cada demanda. Abra um dos projetos para escolher.</p>
              <ul className="mt-1.5 divide-y rounded-lg border text-sm">
                {d.shared_boards.map((b) => (
                  <li key={b.board_id} className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Share2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate font-medium">{b.name}</span>
                      <span className={cn("whitespace-nowrap text-xs tabular-nums", b.pending_hours > 0 ? "font-semibold text-primary" : "text-muted-foreground")}>
                        {b.pending_hours > 0 ? `${fmtHours(b.pending_hours)} aguardando destino` : "Nada pendente"} · {fmtHours(b.hours)} no total
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {b.projects.map((p) => (
                        <Button key={p.id} variant="ghost" size="sm" className="h-7 rounded-full border px-2.5 text-xs" onClick={() => setDialog(p)} aria-label={`Escolher destino em ${p.name}`}>{p.name}</Button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
