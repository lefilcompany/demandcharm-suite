import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ArrowRightLeft, ChevronDown, ListChecks, RotateCw, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { boardLinkMessage } from "@/lib/finance/boardLinks";
import { useInvalidateBoardLinks } from "@/components/projects/ProjectBoardsDialog";
import {
  DISTRIBUTION_PAGE, EMPTY_DISTRIBUTION_FILTER, SITUATION_LABEL, filterBoardDemands, movePreview, situationCounts, situationOf,
  type BoardDemandRow, type DistributionFilter, type Situation,
} from "@/lib/projectDemands";

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);
const hrs = (h: number) => `${(Number(h) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
const day = (iso: string) => { const d = iso.substring(0, 10); return `${d.substring(8, 10)}/${d.substring(5, 7)}/${d.substring(0, 4)}`; };
const MOVE_CHUNK = 50;
const ALL_SERVICES = "__all__";

interface BoardDemandsInfo {
  can_manage: boolean; board: { id: string; name: string };
  projects: { id: string; name: string; can_manage: boolean }[]; demands: BoardDemandRow[];
}

export function useProjectBoardDemands(projectId: string | null, boardId: string | null, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-board-demands", projectId, boardId, user?.id],
    enabled: enabled && !!user && !!projectId && !!boardId,
    retry: (n, e: any) => !/FORBIDDEN|BOARD_NOT_LINKED/.test(String(e?.message)) && n < 2,
    queryFn: async (): Promise<BoardDemandsInfo> => {
      const { data, error } = await rpc("get_project_board_demands", { _project_id: projectId, _board_id: boardId });
      if (error) throw error;
      return data as BoardDemandsInfo;
    },
  });
}

const TONE: Record<Situation, string> = {
  here: "border-border bg-muted text-foreground",
  other: "border-border text-muted-foreground",
  both: "border-primary/50 bg-primary/10 text-foreground",
  none: "border-primary/50 bg-primary/10 text-foreground",
};

/** Aviso na tela do projeto: demandas de quadro compartilhado sem projeto ou em dois projetos. */
export function SharedBoardDemandsNotice({ projectId, boardId, boardName }: { projectId: string; boardId: string; boardName: string }) {
  const q = useProjectBoardDemands(projectId, boardId);
  const [open, setOpen] = useState(false);
  const counts = useMemo(() => situationCounts(q.data?.demands ?? [], projectId), [q.data, projectId]);
  if (!q.data) return null;
  // O que a lista do projeto mostra: tudo o que foi adicionado a ele, inclusive o que também está em outro projeto.
  const shownHere = q.data.demands.filter((d) => d.project_ids.includes(projectId)).length;
  const parts = [
    counts.none > 0 && `${counts.none} ${counts.none === 1 ? "demanda aguarda" : "demandas aguardam"} projeto`,
    counts.both > 0 && `${counts.both} ${counts.both === 1 ? "demanda está" : "demandas estão"} em dois projetos`,
  ].filter(Boolean);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-primary/40 bg-primary/5 px-4 py-2.5 text-sm">
        <AlertTriangle className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1">
          <span className="font-medium">{boardName}</span> é usado por mais de um projeto: aqui aparecem {shownHere} de {counts.all} demandas do quadro.
          {parts.length > 0 && <> {parts.join(" e ")}.</>}
        </p>
        <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setOpen(true)}>
          <ListChecks className="h-4 w-4" />{q.data.can_manage ? "Distribuir demandas" : "Ver distribuição"}
        </Button>
      </div>
      {open && <BoardDemandsDistribution projectId={projectId} boardId={boardId} boardName={boardName} open onOpenChange={setOpen} />}
    </>
  );
}

/** Todas as demandas de um quadro compartilhado, com o projeto de cada uma e a ação de mover. */
export function BoardDemandsDistribution({ projectId, boardId, boardName, open, onOpenChange }: {
  projectId: string; boardId: string; boardName: string; open: boolean; onOpenChange: (o: boolean) => void;
}) {
  const q = useProjectBoardDemands(projectId, boardId, open);
  const invalidate = useInvalidateBoardLinks();
  const [filter, setFilter] = useState<DistributionFilter>(EMPTY_DISTRIBUTION_FILTER);
  const [shown, setShown] = useState(DISTRIBUTION_PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setShown(DISTRIBUTION_PAGE); }, [filter]);

  const rows = useMemo(() => q.data?.demands ?? [], [q.data]);
  const counts = useMemo(() => situationCounts(rows, projectId), [rows, projectId]);
  const list = useMemo(() => filterBoardDemands(rows, projectId, filter), [rows, projectId, filter]);
  const services = useMemo(() => [...new Set(rows.map((r) => r.service).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, "pt-BR")), [rows]);
  const projectName = (id: string) => q.data?.projects.find((p) => p.id === id)?.name ?? "Outro projeto";
  const canMove = !!q.data?.can_manage;
  const targets = (q.data?.projects ?? []).filter((p) => p.can_manage);
  const preview = target ? movePreview([...selected], rows, target) : null;

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allFiltered = list.length > 0 && list.every((r) => selected.has(r.id));

  const move = async () => {
    if (!preview || !target) return;
    setBusy(true);
    let changed = 0, failed: string | null = null;
    for (let i = 0; i < preview.ids.length && !failed; i += MOVE_CHUNK) {
      const { data, error } = await rpc("move_board_demands_to_project", { _demand_ids: preview.ids.slice(i, i + MOVE_CHUNK), _project_id: target });
      if (error) failed = error.message; else changed += Number((data as any)?.changed) || 0;
    }
    setBusy(false);
    invalidate();
    if (failed) {
      toast.error(boardLinkMessage(failed), { description: changed > 0 ? `${changed} demanda(s) já foram movidas. Repetir a operação é seguro.` : undefined });
      return;
    }
    toast.success(changed === 0 ? "Nada a mover" : `${changed} demanda(s) em ${projectName(target)}`,
      { description: changed === 0 ? "As demandas escolhidas já estavam só nesse projeto." : "As horas dos meses abertos acompanham as demandas." });
    setSelected(new Set());
    setTarget(null);
  };

  const chips: { key: Situation | "all"; label: string; n: number }[] = [
    { key: "all", label: "Todas", n: counts.all },
    ...(["here", "other", "both", "none"] as Situation[]).map((k) => ({ key: k, label: SITUATION_LABEL[k], n: counts[k] })),
  ];

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="flex max-h-[90dvh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>Distribuir demandas · {boardName}</DialogTitle>
          <DialogDescription>
            Este quadro é usado por mais de um projeto. Cada demanda pertence a um só: mover não apaga nem altera a demanda, só o projeto em que ela aparece e para onde vão as horas.
          </DialogDescription>
        </DialogHeader>

        {q.isError ? (
          <div className="m-5 flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4" />Não foi possível carregar as demandas deste quadro.
            <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => q.refetch()}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar de novo</Button>
          </div>
        ) : q.isLoading || !q.data ? (
          <div className="space-y-2 p-5"><Skeleton className="h-8 w-full rounded-full" /><Skeleton className="h-64 w-full rounded-xl" /></div>
        ) : (
          <>
            <div className="space-y-3 border-b px-5 py-3">
              <div role="tablist" aria-label="Situação das demandas" className="flex flex-wrap gap-1.5">
                {chips.map((c) => (
                  <button key={c.key} type="button" role="tab" aria-selected={filter.situation === c.key}
                    onClick={() => setFilter({ ...filter, situation: c.key })}
                    className={cn("h-8 rounded-full border px-3 text-xs font-medium transition-colors",
                      filter.situation === c.key ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-primary hover:text-primary")}>
                    {c.label} <span className="tabular-nums opacity-80">{c.n}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[180px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input value={filter.term} onChange={(e) => setFilter({ ...filter, term: e.target.value })} placeholder="Buscar por título ou número"
                    aria-label="Buscar demanda do quadro" className="h-8 pl-8 text-xs" />
                </div>
                <Select value={filter.service || ALL_SERVICES} onValueChange={(v) => setFilter({ ...filter, service: v === ALL_SERVICES ? "" : v })}>
                  <SelectTrigger aria-label="Serviço" className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_SERVICES}>Todos os serviços</SelectItem>
                    {services.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input type="date" value={filter.from} max={filter.to || undefined} onChange={(e) => setFilter({ ...filter, from: e.target.value })} aria-label="Criadas a partir de" className="h-8 w-36 text-xs" />
                <Input type="date" value={filter.to} min={filter.from || undefined} onChange={(e) => setFilter({ ...filter, to: e.target.value })} aria-label="Criadas até" className="h-8 w-36 text-xs" />
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {list.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-muted-foreground">Nenhuma demanda do quadro com esses filtros.</p>
              ) : (
                <ul className="divide-y" aria-label="Demandas do quadro">
                  {list.slice(0, shown).map((d) => {
                    const s = situationOf(d, projectId);
                    const where = s === "here" ? "Neste projeto" : s === "none" ? "Sem projeto" : d.project_ids.map(projectName).join(" + ");
                    return (
                      <li key={d.id} className={cn("flex items-center gap-3 px-5 py-2 text-sm", selected.has(d.id) && "bg-primary/5")}>
                        {canMove && <Checkbox checked={selected.has(d.id)} onCheckedChange={() => toggle(d.id)} aria-label={`Selecionar ${d.title}`} />}
                        <span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">{d.number != null ? `#${d.number}` : "—"}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate" title={d.title}>{d.parent_id && <span className="text-muted-foreground">↳ </span>}{d.title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {day(d.created_at)}{d.service ? ` · ${d.service}` : ""}{d.stage ? ` · ${d.stage}` : ""}{d.hours > 0 ? ` · ${hrs(d.hours)}` : ""}
                          </span>
                        </span>
                        <span className={cn("max-w-[40%] shrink-0 truncate rounded-md border px-1.5 py-0.5 text-[11px] font-medium", TONE[s])} title={where}>
                          {s === "both" ? `Em dois projetos: ${where}` : where}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="space-y-2 border-t px-5 py-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>Exibindo {Math.min(shown, list.length)} de {list.length} {list.length === 1 ? "demanda" : "demandas"}</span>
                {list.length > shown && (
                  <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => setShown(shown + DISTRIBUTION_PAGE)}>
                    <ChevronDown className="h-3.5 w-3.5" />Ver mais
                  </Button>
                )}
                {canMove && list.length > 0 && (
                  <Button variant="ghost" size="sm" className="ml-auto h-7 px-2 text-xs" disabled={busy}
                    onClick={() => setSelected((sel) => { const n = new Set(sel); list.forEach((r) => (allFiltered ? n.delete(r.id) : n.add(r.id))); return n; })}>
                    {allFiltered ? "Limpar seleção do filtro" : `Selecionar todas do filtro (${list.length})`}
                  </Button>
                )}
              </div>
              {!canMove ? (
                <p className="text-xs text-muted-foreground">Você pode consultar a distribuição. Só quem gerencia os quadros do projeto pode mover demandas.</p>
              ) : preview ? (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 p-2.5 text-xs">
                  <span className="min-w-0 flex-1">
                    {preview.changing === 0
                      ? <>As {preview.total} demanda(s) escolhidas já estão só em <b>{projectName(target!)}</b>. Nada muda.</>
                      : <>Mover {preview.changing} demanda(s) para <b>{projectName(target!)}</b>? {hrs(preview.hours)} registradas acompanham; meses fechados não mudam.
                          {preview.total > selected.size && " Subdemandas vão junto."}{preview.already > 0 && ` ${preview.already} já estão lá.`}</>}
                  </span>
                  <Button size="sm" className="h-7 px-2.5 text-xs" disabled={busy || preview.changing === 0} onClick={move}>{busy ? "Movendo…" : "Confirmar"}</Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => setTarget(null)}>Cancelar</Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mr-auto text-xs font-medium">{selected.size} selecionada(s)</span>
                  {targets.map((p) => (
                    <Button key={p.id} size="sm" variant={p.id === projectId ? "default" : "outline"} className="h-8 max-w-full gap-1.5 text-xs" disabled={selected.size === 0}
                      onClick={() => setTarget(p.id)}>
                      <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{p.id === projectId ? "Trazer para este projeto" : `Enviar para ${p.name}`}</span>
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
