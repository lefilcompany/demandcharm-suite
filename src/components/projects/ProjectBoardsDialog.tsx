import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, Columns3, History, Link2, Link2Off, ListChecks, RotateCw, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { BoardDemandsDistribution } from "@/components/projects/BoardDemandsDistribution";
import {
  REASON_LABEL, boardLinkMessage, groupPending, isOpenLink, linkError, linkHistoryText, pendingPeriod,
  type BoardLink, type BoardLinksInfo, type PendingDemand,
} from "@/lib/finance/boardLinks";

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const hrs = (h: number) => `${(Number(h) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
const PENDING_FIRST = 6;
const PENDING_MORE = 15;

export function useProjectBoardLinks(projectId: string | null, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-board-links", "project", projectId, user?.id],
    enabled: enabled && !!user && !!projectId,
    retry: (n, e: any) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async (): Promise<BoardLinksInfo> => {
      const { data, error } = await rpc("get_project_board_links", { _project_id: projectId });
      if (error) throw error;
      return data as BoardLinksInfo;
    },
  });
}

/** Tudo o que depende de qual quadro pertence a qual projeto. */
export function useInvalidateBoardLinks() {
  const qc = useQueryClient();
  return () => ["project-board-links", "project-pending-hours", "project-boards", "team-projects-setup", "team-projects-hours", "team-projects-finance",
    "project-hours-costs", "project-finance-overview", "plan-vs-actual", "finance-pending-demands", "demand-folders",
    "project-linked-board-demands", "project-demand-board-links", "all-team-demands", "folder-demand-ids",
    "project-hours-check", "team-hours-check", "project-board-demands", "team-board-project-map"]
    .forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

/**
 * Demandas com horas em quadros do projeto, ainda sem destino (quadro em mais de um projeto).
 * A escolha vale para a demanda inteira: ela passa a fazer parte do projeto e leva as horas de todos os meses.
 */
export function PendingBoardHours({ projectId, className }: { projectId: string; className?: string }) {
  const { user } = useAuth();
  const invalidate = useInvalidateBoardLinks();
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState<Record<string, number>>({});
  const [bulk, setBulk] = useState<{ boardId: string; projectId: string } | null>(null);
  const q = useQuery({
    queryKey: ["project-pending-hours", projectId, "all", user?.id],
    enabled: !!user && !!projectId,
    retry: (n, e: any) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async () => {
      const { data, error } = await rpc("get_project_pending_hours", { _project_id: projectId, _competence: null });
      if (error) throw error;
      return data as { can_manage: boolean; demands: PendingDemand[] };
    },
  });
  const groups = useMemo(() => groupPending(q.data?.demands ?? []), [q.data]);
  if (q.isError) {
    if (String((q.error as any)?.message).includes("FORBIDDEN")) return null;
    return (
      <div className={cn("flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive", className)}>
        <AlertTriangle className="h-4 w-4" />Não foi possível carregar as horas aguardando destino.
        <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => q.refetch()}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar de novo</Button>
      </div>
    );
  }
  if (q.isLoading || !q.data) return <Skeleton className={cn("h-16 w-full rounded-xl", className)} />;
  if (groups.length === 0) return null;
  const canPick = q.data.can_manage;
  const total = q.data.demands.length;
  const term = search.trim().toLowerCase();

  const run = async (key: string, fn: string, args: Record<string, unknown>, ok: string, description?: string) => {
    setBusy(key);
    const { error } = await rpc(fn, args);
    setBusy(null);
    setBulk(null);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success(ok, description ? { description } : undefined);
    invalidate();
  };
  const sendDemand = (d: PendingDemand, target: { id: string; name: string }) =>
    run(d.demand_id, "assign_demand_project", { _demand_id: d.demand_id, _competence: null, _project_id: target.id },
      `Demanda enviada para ${target.name}`, "As horas de todos os meses dela passam a contar nesse projeto.");

  return (
    <section aria-label="Horas aguardando destino" className={cn("rounded-xl border bg-card", className)}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-medium">Horas aguardando destino</h4>
          <p className="text-xs text-muted-foreground">
            {hrs(groups.reduce((a, g) => a + g.hours, 0))} em {total} demanda(s) de quadro compartilhado, em todo o histórico. Escolha o projeto de cada demanda: a escolha vale para todos os meses dela.
          </p>
        </div>
        {total > PENDING_FIRST && (
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar demanda" aria-label="Buscar demanda aguardando destino" className="h-8 pl-8 text-xs" />
          </div>
        )}
      </header>
      <ul className="divide-y">
        {groups.map((g) => {
          const mine = g.candidates.find((c) => c.id === projectId);
          const others = g.candidates.filter((c) => c.id !== projectId);
          const list = term ? g.demands.filter((d) => d.title.toLowerCase().includes(term)) : g.demands;
          const limit = term ? list.length : shown[g.board_id] ?? PENDING_FIRST;
          const confirming = bulk?.boardId === g.board_id ? g.candidates.find((c) => c.id === bulk.projectId) : undefined;
          return (
            <li key={g.board_id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Columns3 className="h-4 w-4 text-muted-foreground" aria-hidden />
                <span className="text-sm font-medium">{g.board_name}</span>
                <span className="whitespace-nowrap rounded-md border border-primary/40 bg-primary/5 px-1.5 py-0.5 text-[11px] font-medium">{REASON_LABEL[g.reason]}</span>
                <span className="ml-auto text-xs tabular-nums text-muted-foreground">{hrs(g.hours)} · {g.demands.length} demanda(s)</span>
              </div>
              {g.candidates.length === 0 ? (
                <p className="mt-1.5 text-xs text-muted-foreground">Nenhum projeto disponível para receber estas horas. Vincule o quadro a um projeto.</p>
              ) : canPick && (
                confirming ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 p-2.5 text-xs">
                    <span className="min-w-0 flex-1">Enviar as {g.demands.length} demanda(s) de {g.board_name} para <b>{confirming.name}</b>? Elas passam a fazer parte desse projeto, com as horas de todos os meses.</span>
                    <Button size="sm" className="h-7 px-2.5 text-xs" disabled={!!busy}
                      onClick={() => run(`${g.board_id}:${confirming.id}`, "assign_board_pending_to_project", { _board_id: g.board_id, _competence: null, _project_id: confirming.id }, `Horas de ${g.board_name} enviadas para ${confirming.name}`)}>
                      Confirmar
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" onClick={() => setBulk(null)}>Cancelar</Button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">Enviar todas para</span>
                    {mine && <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={!!busy} onClick={() => setBulk({ boardId: g.board_id, projectId: mine.id })}>Este projeto</Button>}
                    {others.length > 0 && (
                      <Select value="" disabled={!!busy} onValueChange={(v) => setBulk({ boardId: g.board_id, projectId: v })}>
                        <SelectTrigger aria-label={`Enviar todas as demandas de ${g.board_name} para outro projeto`} className="h-7 w-48 text-xs"><SelectValue placeholder="Outro projeto" /></SelectTrigger>
                        <SelectContent>{others.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                  </div>
                )
              )}
              <ul className="mt-2 space-y-1">
                {list.slice(0, limit).map((d) => {
                  const dMine = d.candidates.find((c) => c.id === projectId);
                  const dOthers = d.candidates.filter((c) => c.id !== projectId);
                  return (
                    <li key={d.demand_id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className="min-w-0 flex-1 truncate" title={d.title}>{d.title}</span>
                      <span className="whitespace-nowrap text-muted-foreground">{pendingPeriod(d)}</span>
                      <span className="w-14 text-right tabular-nums text-muted-foreground">{hrs(d.hours)}</span>
                      {canPick && dMine && (
                        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!!busy} aria-label={`${d.title}: é deste projeto`} onClick={() => sendDemand(d, dMine)}>É deste projeto</Button>
                      )}
                      {canPick && dOthers.length > 0 && (
                        <Select value="" disabled={!!busy} onValueChange={(v) => { const c = dOthers.find((x) => x.id === v); if (c) sendDemand(d, c); }}>
                          <SelectTrigger aria-label={`Projeto de destino de ${d.title}`} className="h-7 w-40 text-xs"><SelectValue placeholder="Outro projeto" /></SelectTrigger>
                          <SelectContent>{dOthers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                        </Select>
                      )}
                    </li>
                  );
                })}
              </ul>
              {term && list.length === 0 && <p className="mt-2 text-xs text-muted-foreground">Nenhuma demanda deste quadro com esse nome.</p>}
              {!term && list.length > limit && (
                <Button variant="ghost" size="sm" className="mt-2 h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => setShown({ ...shown, [g.board_id]: limit + PENDING_MORE })}>
                  <ChevronDown className="h-3.5 w-3.5" />Ver mais ({list.length - limit})
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Quadros vinculados ao projeto: as horas registradas neles entram no Painel Financeiro do projeto. */
export function ProjectBoardsDialog({ projectId, projectName, open, onOpenChange, onEditStaff }: {
  projectId: string; projectName: string; open: boolean; onOpenChange: (o: boolean) => void; onEditStaff?: () => void;
}) {
  const q = useProjectBoardLinks(projectId, open);
  const invalidate = useInvalidateBoardLinks();
  const info = q.data;
  const [board, setBoard] = useState("");
  const [ending, setEnding] = useState<BoardLink | null>(null);
  const [distributing, setDistributing] = useState<BoardLink | null>(null);
  const [busy, setBusy] = useState(false);
  const t = today();

  useEffect(() => { if (!open) { setBoard(""); setEnding(null); } }, [open]);

  const active = (info?.links ?? []).filter((l) => isOpenLink(l, t));
  const err = info && board ? linkError(board, info) : null;

  const link = async () => {
    if (!info || !board || err) return;
    setBusy(true);
    const { error } = await rpc("link_project_board", { _project_id: projectId, _board_id: board });
    setBusy(false);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success("Quadro vinculado", { description: "As horas de todo o histórico do quadro passam a contar neste projeto." });
    setBoard("");
    invalidate();
  };
  const unlink = async () => {
    if (!ending) return;
    setBusy(true);
    const { error } = await rpc("unlink_project_board", { _project_id: projectId, _board_id: ending.board_id });
    setBusy(false);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success("Quadro desvinculado", { description: `${ending.board_name} não faz mais parte deste projeto.` });
    setEnding(null);
    invalidate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Quadros do projeto</DialogTitle>
          <DialogDescription>
            As horas registradas nas demandas dos quadros vinculados a <span className="font-medium text-foreground">{projectName}</span> entram no Painel Financeiro como horas reais, desde o primeiro apontamento do quadro. O custo do projeto continua vindo das pessoas alocadas.
          </DialogDescription>
        </DialogHeader>

        {q.isError ? (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4" />Não foi possível carregar os quadros deste projeto.
            <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => q.refetch()}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar de novo</Button>
          </div>
        ) : q.isLoading || !info ? (
          <Skeleton className="h-32 w-full rounded-xl" />
        ) : (
          <div className="space-y-4">
            {!info.finance_enabled && (
              <p className="flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                O financeiro deste projeto está desligado. As horas dos quadros já ficam guardadas no projeto, mas só aparecem no Painel Financeiro depois que o gestor financeiro ligar o financeiro dele.
              </p>
            )}
            {!info.has_staff && (
              <p className="flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                <span>Este projeto não tem participantes definidos. Sem eles o projeto fica sem custo de pessoal; os quadros vinculados trazem apenas as horas.
                  {onEditStaff && info.can_manage && <button type="button" className="ml-1 font-medium underline underline-offset-2" onClick={onEditStaff}>Definir participantes</button>}</span>
              </p>
            )}

            <section aria-label="Quadros vinculados" className="rounded-xl border">
              {active.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nenhum quadro vinculado. As horas registradas ainda não chegam a este projeto.</p>
              ) : (
                <ul className="divide-y">
                  {active.map((l) => (
                    <li key={l.id} className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Columns3 className="h-4 w-4 text-muted-foreground" aria-hidden />
                        <span className="text-sm font-medium">{l.board_name}</span>
                        {info.can_manage && ending?.id !== l.id && (
                          <Button size="sm" variant="ghost" className="ml-auto h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => setEnding(l)}>
                            <Link2Off className="h-3.5 w-3.5" />Desvincular
                          </Button>
                        )}
                      </div>
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <History className="h-3.5 w-3.5 shrink-0" aria-hidden />{linkHistoryText(l)}
                      </p>
                      {l.other_projects.length > 0 && (
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                            Também em {l.other_projects.join(", ")}. Cada demanda deste quadro pertence a um só projeto.
                          </p>
                          <Button size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-xs" onClick={() => setDistributing(l)}>
                            <ListChecks className="h-3.5 w-3.5" />Distribuir demandas
                          </Button>
                        </div>
                      )}
                      {ending?.id === l.id && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 p-2.5">
                          <Button size="sm" variant="destructive" className="h-8" disabled={busy} onClick={unlink}>Confirmar desvínculo</Button>
                          <Button size="sm" variant="ghost" className="h-8" onClick={() => setEnding(null)}>Cancelar</Button>
                          <p className="w-full text-xs text-muted-foreground">O vínculo é removido por completo: as horas e demandas deste quadro deixam de aparecer no projeto. Meses fechados não mudam.</p>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {info.can_manage && (
              <section aria-label="Vincular quadro" className="rounded-xl border p-4">
                <h4 className="text-sm font-medium">Vincular quadro</h4>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <div className="min-w-[200px] flex-1 space-y-1">
                    <Label className="text-xs">Quadro</Label>
                    <Select value={board} onValueChange={setBoard}>
                      <SelectTrigger aria-label="Quadro" className="h-9"><SelectValue placeholder="Escolher quadro" /></SelectTrigger>
                      <SelectContent>
                        {info.boards.map((b) => <SelectItem key={b.id} value={b.id} disabled={active.some((l) => l.board_id === b.id)}>{b.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button className="h-9 gap-1.5" disabled={busy || !board || !!err} onClick={link}><Link2 className="h-4 w-4" />Vincular</Button>
                </div>
                <p className={cn("mt-2 text-xs", err ? "text-destructive" : "text-muted-foreground")}>
                  {err ? boardLinkMessage(err) : "Entram as horas de todo o histórico do quadro, sem escolher mês. Meses fechados não mudam."}
                </p>
              </section>
            )}

            <PendingBoardHours projectId={projectId} />
          </div>
        )}
      </DialogContent>
      {distributing && (
        <BoardDemandsDistribution projectId={projectId} boardId={distributing.board_id} boardName={distributing.board_name}
          open onOpenChange={(o) => !o && setDistributing(null)} />
      )}
    </Dialog>
  );
}
