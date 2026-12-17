import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, ChevronDown, Columns3, FolderOpen, Link2, ListChecks, RotateCw, Search, Settings2, Sparkles } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { boardLinkMessage } from "@/lib/finance/boardLinks";
import { ProjectBoardsDialog, useInvalidateBoardLinks } from "@/components/projects/ProjectBoardsDialog";
import { BoardDemandsDistribution } from "@/components/projects/BoardDemandsDistribution";
import {
  BOARD_SITUATION_LABEL, MAP_PAGE, PROJECT_SITUATION_LABEL, SUGGESTION_REASON, boardSituation, hoursReconcile, linkNeedsReview,
  projectSituation, searchBoards, searchProjects, similarBoards, suggestBoards,
  type BoardProjectMap, type BoardSituation, type MapBoard, type MapProject, type ProjectSituation,
} from "@/lib/boardProjectMap";

const hrs = (h: number) => `${(Number(h) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
const mmyy = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const STATUS_LABEL: Record<string, string> = { inactive: "inativo", paused: "pausado" };

export function useBoardProjectMap(teamId: string | null, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["team-board-project-map", teamId, user?.id],
    enabled: enabled && !!user && !!teamId,
    retry: (n, e: any) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async (): Promise<BoardProjectMap> => {
      const { data, error } = await (supabase.rpc as any)("get_team_board_project_map", { _team_id: teamId });
      if (error) throw error;
      return data as BoardProjectMap;
    },
  });
}

type View = "projects" | "boards";
type Pending = { projectId: string; projectName: string; boardId: string; boardName: string };

const Chip = ({ on, alert, onClick, children }: { on: boolean; alert?: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" role="tab" aria-selected={on} onClick={onClick}
    className={cn("h-8 rounded-full border px-3 text-xs font-medium transition-colors",
      on ? "border-primary bg-primary text-primary-foreground" : alert ? "border-primary/50 text-foreground hover:border-primary hover:text-primary" : "border-border hover:border-primary hover:text-primary")}>
    {children}
  </button>
);
const Tag = ({ tone = "muted", children, title }: { tone?: "muted" | "alert" | "ok"; children: React.ReactNode; title?: string }) => (
  <span title={title} className={cn("shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium",
    tone === "alert" ? "border-primary/50 bg-primary/10 text-foreground" : tone === "ok" ? "border-border bg-muted text-foreground" : "border-border text-muted-foreground")}>
    {children}
  </span>
);

/** Mapa da equipe: cada projeto com seus quadros e cada quadro com seus projetos, para localizar e corrigir vínculos. */
export function BoardProjectMapDialog({ teamId, open, onOpenChange, initialView = "projects" }: {
  teamId: string | null; open: boolean; onOpenChange: (o: boolean) => void; initialView?: View;
}) {
  const q = useBoardProjectMap(teamId, open);
  const invalidate = useInvalidateBoardLinks();
  const [view, setView] = useState<View>(initialView);
  const [pFilter, setPFilter] = useState<ProjectSituation | "all">("all");
  const [bFilter, setBFilter] = useState<BoardSituation | "similar" | "all">("all");
  const [term, setTerm] = useState("");
  const [shown, setShown] = useState(MAP_PAGE);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [manage, setManage] = useState<{ id: string; name: string } | null>(null);
  const [distribute, setDistribute] = useState<{ projectId: string; boardId: string; boardName: string } | null>(null);

  useEffect(() => { setShown(MAP_PAGE); }, [view, pFilter, bFilter, term]);

  const data = q.data;
  const boards = useMemo(() => data?.boards ?? [], [data]);
  const projects = useMemo(() => data?.projects ?? [], [data]);
  const similar = useMemo(() => similarBoards(boards), [boards]);
  const pSit = useMemo(() => new Map(projects.map((p) => [p.id, projectSituation(p, boards)])), [projects, boards]);
  const pCounts = useMemo(() => {
    const c = { all: projects.length, none: 0, shared: 0, ok: 0 };
    projects.forEach((p) => { c[pSit.get(p.id)!] += 1; });
    return c;
  }, [projects, pSit]);
  const bCounts = useMemo(() => {
    const c = { all: boards.length, unlinked: 0, shared: 0, single: 0, similar: 0 };
    boards.forEach((b) => { c[boardSituation(b)] += 1; if (similar.has(b.id)) c.similar += 1; });
    return c;
  }, [boards, similar]);
  const manageable = projects.filter((p) => p.can_manage);
  const canManageAny = manageable.length > 0;
  const boardById = useMemo(() => new Map(boards.map((b) => [b.id, b])), [boards]);
  const reconcile = data ? hoursReconcile(data.hours) : null;

  const projectList = useMemo(() => searchProjects(projects, term).filter((p) => pFilter === "all" || pSit.get(p.id) === pFilter), [projects, term, pFilter, pSit]);
  const boardList = useMemo(() => searchBoards(boards, term).filter((b) => bFilter === "all" || (bFilter === "similar" ? similar.has(b.id) : boardSituation(b) === bFilter)), [boards, term, bFilter, similar]);
  const total = view === "projects" ? projectList.length : boardList.length;

  const confirmLink = async () => {
    if (!pending) return;
    setBusy(true);
    const { error } = await (supabase.rpc as any)("link_project_board", { _project_id: pending.projectId, _board_id: pending.boardId });
    setBusy(false);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success(`${pending.boardName} vinculado a ${pending.projectName}`, { description: "As demandas e as horas de todo o histórico do quadro passam a contar nesse projeto." });
    setPending(null);
    setChoice({});
    invalidate();
  };

  const confirmBar = (key: string) => pending && `${pending.projectId}:${pending.boardId}` === key && (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 p-2.5 text-xs">
      <span className="min-w-0 flex-1">Vincular <b>{pending.boardName}</b> a <b>{pending.projectName}</b>? Entra todo o histórico do quadro. Nada é apagado, e meses fechados não mudam.</span>
      <Button size="sm" className="h-7 px-2.5 text-xs" disabled={busy} onClick={confirmLink}>{busy ? "Vinculando…" : "Confirmar vínculo"}</Button>
      <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => setPending(null)}>Cancelar</Button>
    </div>
  );

  const projectRow = (p: MapProject) => {
    const s = pSit.get(p.id)!;
    const suggestions = s === "none" ? suggestBoards(p, boards) : [];
    const picked = boardById.get(choice[p.id] ?? "");
    return (
      <li key={p.id} className="px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium" title={p.name}>{p.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {p.client ? `Cliente ${p.client}` : "Sem cliente"}{STATUS_LABEL[p.status] ? ` · ${STATUS_LABEL[p.status]}` : ""}{!p.finance_enabled ? " · financeiro desligado" : ""}
              {p.hours > 0 ? ` · ${hrs(p.hours)} recebidas` : ""}{p.added_demands > 0 ? ` · ${p.added_demands} demanda(s) adicionada(s)` : ""}
            </span>
          </span>
          <Tag tone={s === "ok" ? "ok" : "alert"}>{PROJECT_SITUATION_LABEL[s]}</Tag>
          {p.can_manage && (
            <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs text-muted-foreground" aria-label={`Gerenciar quadros de ${p.name}`} onClick={() => setManage({ id: p.id, name: p.name })}>
              <Settings2 className="h-3.5 w-3.5" />Gerenciar
            </Button>
          )}
        </div>
        {p.boards.length > 0 && (
          <ul className="mt-2 space-y-1 pl-6">
            {p.boards.map((b) => {
              const info = boardById.get(b.id);
              const others = (info?.projects ?? []).filter((x) => x.id !== p.id);
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-2 text-xs">
                  <Columns3 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 truncate">{b.name}</span>
                  {info && <span className="text-muted-foreground">· {info.demands} demanda(s)</span>}
                  {linkNeedsReview(p, b.name) && <Tag title="O nome do quadro não tem relação com o projeto nem com o cliente. Confira se é o quadro certo; nada foi alterado.">Conferir vínculo</Tag>}
                  {others.length > 0 && (
                    <>
                      <Tag tone="alert" title={`Também em ${others.map((x) => x.name).join(", ")}`}>Também em {others.length} projeto(s)</Tag>
                      <Button size="sm" variant="outline" className="ml-auto h-7 gap-1 px-2 text-xs" onClick={() => setDistribute({ projectId: p.id, boardId: b.id, boardName: b.name })}>
                        <ListChecks className="h-3.5 w-3.5" />Distribuir demandas{info && info.undistributed_demands > 0 ? ` (${info.undistributed_demands} a definir)` : ""}
                      </Button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {s === "none" && (
          <div className="mt-2 space-y-2 pl-6">
            {suggestions.map((sg) => (
              <div key={sg.board.id}>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 flex-1"><span className="font-medium">Sugestão: {sg.board.name}</span>
                    <span className="text-muted-foreground"> · {sg.board.demands} demanda(s) · {sg.board.entries} apontamento(s) · {SUGGESTION_REASON[sg.reason]}</span></span>
                  {p.can_manage && (
                    <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" aria-label={`Vincular ${sg.board.name} a ${p.name}`}
                      onClick={() => setPending({ projectId: p.id, projectName: p.name, boardId: sg.board.id, boardName: sg.board.name })}>
                      <Link2 className="h-3.5 w-3.5" />Vincular
                    </Button>
                  )}
                </div>
                {confirmBar(`${p.id}:${sg.board.id}`)}
              </div>
            ))}
            {suggestions.length === 0 && <p className="text-xs text-muted-foreground">Nenhum quadro sem projeto tem nome parecido com o cliente ou com o projeto.</p>}
            {p.can_manage && (
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={choice[p.id] ?? ""} onValueChange={(v) => setChoice({ ...choice, [p.id]: v })}>
                    <SelectTrigger aria-label={`Quadro para ${p.name}`} className="h-8 w-64 text-xs"><SelectValue placeholder="Escolher outro quadro" /></SelectTrigger>
                    <SelectContent>{boards.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}{b.projects.length > 0 ? ` · em ${b.projects.length} projeto(s)` : ""}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button size="sm" className="h-8 gap-1 text-xs" disabled={!picked}
                    onClick={() => picked && setPending({ projectId: p.id, projectName: p.name, boardId: picked.id, boardName: picked.name })}>
                    <Link2 className="h-3.5 w-3.5" />Vincular
                  </Button>
                </div>
                {picked && !suggestions.some((sg) => sg.board.id === picked.id) && confirmBar(`${p.id}:${picked.id}`)}
              </div>
            )}
          </div>
        )}
      </li>
    );
  };

  const boardRow = (b: MapBoard) => {
    const s = boardSituation(b);
    const alike = similar.get(b.id);
    const picked = manageable.find((p) => p.id === choice[b.id]);
    const visibleProject = b.projects.find((x) => projects.some((p) => p.id === x.id));
    return (
      <li key={b.id} className="px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Columns3 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium" title={b.name}>{b.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {b.demands} demanda(s) · {b.entries === 0 ? "nenhuma hora registrada" : `${b.entries} apontamento(s)${b.first_entry ? ` desde ${mmyy(b.first_entry)}` : ""} · ${hrs(b.hours)}`}
              {s !== "unlinked" && b.pending_hours > 0 ? ` · ${hrs(b.pending_hours)} aguardando destino` : ""}
            </span>
          </span>
          <Tag tone={s === "single" ? "ok" : "alert"}>{s === "shared" ? `Em ${b.projects.length} projetos` : BOARD_SITUATION_LABEL[s]}</Tag>
        </div>
        {b.projects.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6 text-xs">
            <span className="min-w-0 flex-1 text-muted-foreground">{b.projects.map((p) => p.name).join(" · ")}</span>
            {s === "shared" && visibleProject && (
              <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" aria-label={`Distribuir demandas de ${b.name}`}
                onClick={() => setDistribute({ projectId: visibleProject.id, boardId: b.id, boardName: b.name })}>
                <ListChecks className="h-3.5 w-3.5" />Distribuir demandas{b.undistributed_demands > 0 ? ` (${b.undistributed_demands} a definir)` : ""}
              </Button>
            )}
          </div>
        )}
        {alike && (
          <p className="mt-1.5 pl-6 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Nome parecido com</span> {alike.join(" · ")}. São quadros distintos: confira qual pertence a cada projeto. Nenhum é fundido ou apagado.
          </p>
        )}
        {s === "unlinked" && canManageAny && (
          <div className="mt-2 pl-6">
            <div className="flex flex-wrap items-center gap-2">
              <Select value={choice[b.id] ?? ""} onValueChange={(v) => setChoice({ ...choice, [b.id]: v })}>
                <SelectTrigger aria-label={`Projeto para ${b.name}`} className="h-8 w-64 text-xs"><SelectValue placeholder="Escolher projeto" /></SelectTrigger>
                <SelectContent>{manageable.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}{p.client ? ` · ${p.client}` : ""}</SelectItem>)}</SelectContent>
              </Select>
              <Button size="sm" className="h-8 gap-1 text-xs" disabled={!picked} aria-label={`Vincular ${b.name}`}
                onClick={() => picked && setPending({ projectId: picked.id, projectName: picked.name, boardId: b.id, boardName: b.name })}>
                <Link2 className="h-3.5 w-3.5" />Vincular
              </Button>
            </div>
            {picked && confirmBar(`${picked.id}:${b.id}`)}
          </div>
        )}
      </li>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="flex max-h-[90dvh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>Quadros e projetos</DialogTitle>
          <DialogDescription>
            Onde cada quadro conta e quais projetos ainda estão sem quadro. Vincular traz o histórico inteiro do quadro; demandas e horas nunca são fundidas nem apagadas.
          </DialogDescription>
        </DialogHeader>

        {q.isError ? (
          <div className="m-5 flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4" />
            {String((q.error as any)?.message).includes("FORBIDDEN") ? "Você não tem permissão para consultar os vínculos de quadros desta equipe." : "Não foi possível carregar os quadros e projetos."}
            <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => q.refetch()}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar de novo</Button>
          </div>
        ) : q.isLoading || !data ? (
          <div className="space-y-2 p-5"><Skeleton className="h-8 w-full rounded-full" /><Skeleton className="h-64 w-full rounded-xl" /></div>
        ) : (
          <>
            <div className="space-y-3 border-b px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <div role="tablist" aria-label="Visão" className="inline-flex rounded-full border p-0.5">
                  {([["projects", "Por projeto"], ["boards", "Por quadro"]] as [View, string][]).map(([v, label]) => (
                    <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
                      className={cn("h-7 rounded-full px-3 text-xs font-medium transition-colors", view === v ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</button>
                  ))}
                </div>
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Buscar projeto, cliente ou quadro" aria-label="Buscar projeto, cliente ou quadro" className="h-8 pl-8 text-xs" />
                </div>
              </div>
              {view === "projects" ? (
                <div role="tablist" aria-label="Situação dos projetos" className="flex flex-wrap gap-1.5">
                  <Chip on={pFilter === "all"} onClick={() => setPFilter("all")}>Todos <span className="tabular-nums opacity-80">{pCounts.all}</span></Chip>
                  {(["none", "shared", "ok"] as ProjectSituation[]).map((k) => (
                    <Chip key={k} on={pFilter === k} alert={k !== "ok" && pCounts[k] > 0} onClick={() => setPFilter(k)}>{PROJECT_SITUATION_LABEL[k]} <span className="tabular-nums opacity-80">{pCounts[k]}</span></Chip>
                  ))}
                </div>
              ) : (
                <div role="tablist" aria-label="Situação dos quadros" className="flex flex-wrap gap-1.5">
                  <Chip on={bFilter === "all"} onClick={() => setBFilter("all")}>Todos <span className="tabular-nums opacity-80">{bCounts.all}</span></Chip>
                  {(["unlinked", "shared", "single"] as BoardSituation[]).map((k) => (
                    <Chip key={k} on={bFilter === k} alert={k !== "single" && bCounts[k] > 0} onClick={() => setBFilter(k)}>{BOARD_SITUATION_LABEL[k]} <span className="tabular-nums opacity-80">{bCounts[k]}</span></Chip>
                  ))}
                  <Chip on={bFilter === "similar"} onClick={() => setBFilter("similar")}>Nome parecido <span className="tabular-nums opacity-80">{bCounts.similar}</span></Chip>
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {total === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-muted-foreground">{view === "projects" ? "Nenhum projeto com esses filtros." : "Nenhum quadro com esses filtros."}</p>
              ) : view === "projects" ? (
                <ul className="divide-y" aria-label="Projetos e seus quadros">{projectList.slice(0, shown).map(projectRow)}</ul>
              ) : (
                <ul className="divide-y" aria-label="Quadros e seus projetos">{boardList.slice(0, shown).map(boardRow)}</ul>
              )}
            </div>

            <div className="space-y-1.5 border-t px-5 py-3 text-xs text-muted-foreground">
              <div className="flex flex-wrap items-center gap-2">
                <span>Exibindo {Math.min(shown, total)} de {total} {view === "projects" ? "projeto(s)" : "quadro(s)"}</span>
                {total > shown && (
                  <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => setShown(shown + MAP_PAGE)}><ChevronDown className="h-3.5 w-3.5" />Ver mais</Button>
                )}
                {!canManageAny && <span className="ml-auto">Somente consulta: você não gerencia os quadros de nenhum projeto.</span>}
              </div>
              {reconcile && (
                <p className="flex flex-wrap items-center gap-1.5" aria-label="Conferência das horas">
                  {reconcile.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-foreground" aria-hidden /> : <AlertTriangle className="h-3.5 w-3.5 text-destructive" aria-hidden />}
                  <span>
                    {hrs(data.hours.registered)} registradas = {hrs(data.hours.in_projects)} em projetos + {hrs(data.hours.pending)} aguardando destino + {hrs(data.hours.unlinked)} em quadros sem projeto.
                    {reconcile.ok ? " Nenhuma hora é contada duas vezes." : " A soma não fecha: avise o suporte antes de usar estes números."}
                  </span>
                </p>
              )}
            </div>
          </>
        )}
      </DialogContent>
      {manage && <ProjectBoardsDialog projectId={manage.id} projectName={manage.name} open onOpenChange={(o) => !o && setManage(null)} />}
      {distribute && (
        <BoardDemandsDistribution projectId={distribute.projectId} boardId={distribute.boardId} boardName={distribute.boardName}
          open onOpenChange={(o) => !o && setDistribute(null)} />
      )}
    </Dialog>
  );
}
