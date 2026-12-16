import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CalendarClock, Columns3, Link2, Link2Off, RotateCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MonthField } from "@/components/ops/MonthField";
import { cn } from "@/lib/utils";
import {
  REASON_LABEL, boardLinkMessage, groupPending, isOpenLink, linkError, restartError, startsAfterProject, suggestedStart, unlinkDateError,
  type BoardLink, type BoardLinksInfo, type PendingDemand,
} from "@/lib/finance/boardLinks";

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const brDate = (iso: string) => `${iso.substring(8, 10)}/${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const mmyy = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const hrs = (h: number) => `${(Number(h) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;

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
    "project-linked-board-demands", "project-demand-board-links", "all-team-demands", "folder-demand-ids"]
    .forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

/** Demandas com horas no mês, em quadros do projeto, ainda sem destino — com escolha do projeto. */
export function PendingBoardHours({ projectId, month, className }: { projectId: string; month: string; className?: string }) {
  const { user } = useAuth();
  const invalidate = useInvalidateBoardLinks();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["project-pending-hours", projectId, month, user?.id],
    enabled: !!user && !!projectId,
    retry: (n, e: any) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async () => {
      const { data, error } = await rpc("get_project_pending_hours", { _project_id: projectId, _competence: `${month}-01` });
      if (error) throw error;
      return data as { can_manage: boolean; closed: boolean; demands: PendingDemand[] };
    },
  });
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
  const groups = groupPending(q.data.demands);
  if (groups.length === 0) return null;
  const canPick = q.data.can_manage && !q.data.closed;

  const run = async (key: string, fn: string, args: Record<string, unknown>, ok: string) => {
    setBusy(key);
    const { error } = await rpc(fn, args);
    setBusy(null);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success(ok);
    invalidate();
  };

  return (
    <section aria-label="Horas aguardando destino" className={cn("rounded-xl border bg-card", className)}>
      <header className="flex flex-wrap items-baseline gap-x-2 border-b px-4 py-2.5">
        <h4 className="text-sm font-medium">Horas aguardando destino</h4>
        <span className="text-xs text-muted-foreground">{mmyy(`${month}-01`)} · {hrs(groups.reduce((a, g) => a + g.hours, 0))} em quadros deste projeto</span>
      </header>
      <ul className="divide-y">
        {groups.map((g) => (
          <li key={g.board_id} className="px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Columns3 className="h-4 w-4 text-muted-foreground" aria-hidden />
              <span className="text-sm font-medium">{g.board_name}</span>
              <span className="whitespace-nowrap rounded-md border border-primary/40 bg-primary/5 px-1.5 py-0.5 text-[11px] font-medium">{REASON_LABEL[g.reason]}</span>
              <span className="ml-auto text-xs tabular-nums text-muted-foreground">{hrs(g.hours)} · {g.demands.length} demanda(s)</span>
            </div>
            {g.candidates.length === 0 ? (
              <p className="mt-1.5 text-xs text-muted-foreground">Ligue o financeiro do projeto para que estas horas entrem no painel.</p>
            ) : canPick && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Enviar todas para</span>
                {g.candidates.map((c) => (
                  <Button key={c.id} size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={!!busy}
                    onClick={() => run(`${g.board_id}:${c.id}`, "assign_board_pending_to_project", { _board_id: g.board_id, _competence: `${month}-01`, _project_id: c.id }, `Horas de ${g.board_name} enviadas para ${c.name}`)}>
                    {c.name}
                  </Button>
                ))}
              </div>
            )}
            <ul className="mt-2 space-y-1">
              {g.demands.map((d) => (
                <li key={d.demand_id} className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate" title={d.title}>{d.title}</span>
                  <span className="tabular-nums text-muted-foreground">{hrs(d.hours)}</span>
                  {canPick && d.candidates.length > 0 && (
                    <Select disabled={!!busy} onValueChange={(v) => run(d.demand_id, "assign_demand_project", { _demand_id: d.demand_id, _competence: `${month}-01`, _project_id: v }, "Destino definido")}>
                      <SelectTrigger aria-label={`Projeto de destino de ${d.title}`} className="h-7 w-44 text-xs"><SelectValue placeholder="Escolher projeto" /></SelectTrigger>
                      <SelectContent>{d.candidates.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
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
  const [month, setMonth] = useState("");
  const [ending, setEnding] = useState<{ link: BoardLink; date: string } | null>(null);
  const [restart, setRestart] = useState<{ link: BoardLink; month: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const t = today();

  useEffect(() => { if (info && !month) setMonth(suggestedStart(info.project_start, info.last_closed, t)); }, [info]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) { setBoard(""); setMonth(""); setEnding(null); setRestart(null); } }, [open]);

  const active = (info?.links ?? []).filter((l) => isOpenLink(l, t));
  const past = (info?.links ?? []).filter((l) => !isOpenLink(l, t));
  const err = info && board ? linkError(board, month, info) : null;
  const endErr = ending ? unlinkDateError(ending.date, ending.link.valid_from, t) : null;
  const restartErr = restart && info ? restartError(restart.month, restart.link.valid_from, info.last_closed) : null;
  const projectFrom = info ? suggestedStart(info.project_start, info.last_closed, t) : "";

  const link = async () => {
    if (!info || !board || err) return;
    setBusy(true);
    const { error } = await rpc("link_project_board", { _project_id: projectId, _board_id: board, _valid_from: `${month}-01` });
    setBusy(false);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success("Quadro vinculado", { description: `As horas desde ${mmyy(`${month}-01`)} passam a contar neste projeto.` });
    setBoard("");
    invalidate();
  };
  const changeStart = async () => {
    if (!restart || restartErr) return;
    setBusy(true);
    const { error } = await rpc("link_project_board", { _project_id: projectId, _board_id: restart.link.board_id, _valid_from: `${restart.month}-01` });
    setBusy(false);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success("Início do vínculo alterado", { description: `${restart.link.board_name} conta desde ${mmyy(`${restart.month}-01`)}.` });
    setRestart(null);
    invalidate();
  };
  const unlink = async () => {
    if (!ending || endErr) return;
    setBusy(true);
    const { error } = await rpc("unlink_project_board", { _project_id: projectId, _board_id: ending.link.board_id, _valid_to: ending.date });
    setBusy(false);
    if (error) { toast.error(boardLinkMessage(error.message)); return; }
    toast.success("Quadro desvinculado", { description: `${ending.link.board_name} conta até ${brDate(ending.date)}.` });
    setEnding(null);
    invalidate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Quadros do projeto</DialogTitle>
          <DialogDescription>
            As horas registradas nas demandas dos quadros vinculados a <span className="font-medium text-foreground">{projectName}</span> entram no Painel Financeiro como horas reais. O custo do projeto continua vindo das pessoas alocadas.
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
                O financeiro deste projeto está desligado. O vínculo fica salvo, mas as horas só aparecem no painel depois que o gestor financeiro ligar o financeiro do projeto.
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
                        <span className="text-xs text-muted-foreground">desde {mmyy(l.valid_from)}{l.valid_to ? ` · até ${brDate(l.valid_to)}` : ""}</span>
                        {info.can_manage && !l.valid_to && ending?.link.id !== l.id && restart?.link.id !== l.id && (
                          <div className="ml-auto flex items-center gap-1">
                            <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => { setEnding(null); setRestart({ link: l, month: projectFrom < l.valid_from.substring(0, 7) ? projectFrom : "" }); }}>
                              <CalendarClock className="h-3.5 w-3.5" />Alterar início
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => { setRestart(null); setEnding({ link: l, date: t }); }}>
                              <Link2Off className="h-3.5 w-3.5" />Desvincular
                            </Button>
                          </div>
                        )}
                      </div>
                      {!l.valid_to && startsAfterProject(l, info.project_start, info.last_closed, t) && restart?.link.id !== l.id && (
                        <p className="mt-1 flex items-start gap-1.5 text-xs text-primary">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                          <span>O projeto conta desde {mmyy(`${projectFrom}-01`)}, mas as horas deste quadro só entram a partir de {mmyy(l.valid_from)}. As horas anteriores ficam sem projeto.</span>
                        </p>
                      )}
                      {restart?.link.id === l.id && (
                        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-muted/50 p-2.5">
                          <div className="space-y-1">
                            <Label className="text-xs">Horas contam desde</Label>
                            <MonthField aria-label="Novo início do vínculo" value={restart.month} onChange={(m) => setRestart({ link: l, month: m })} className="w-40" />
                          </div>
                          <Button size="sm" className="h-8" disabled={busy || !!restartErr} onClick={changeStart}>Salvar início</Button>
                          <Button size="sm" variant="ghost" className="h-8" onClick={() => setRestart(null)}>Cancelar</Button>
                          <p className={cn("w-full text-xs", restartErr && restart.month ? "text-destructive" : "text-muted-foreground")}>
                            {restartErr && restart.month ? boardLinkMessage(restartErr) : "As horas já registradas a partir desse mês passam a entrar no projeto. O custo não muda; meses fechados também não."}
                          </p>
                        </div>
                      )}
                      {l.other_projects.length > 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Também em {l.other_projects.join(", ")}. As horas deste quadro ficam aguardando destino até alguém escolher o projeto de cada demanda.
                        </p>
                      )}
                      {ending?.link.id === l.id && (
                        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-muted/50 p-2.5">
                          <div className="space-y-1">
                            <Label htmlFor="unlink-date" className="text-xs">Conta até</Label>
                            <Input id="unlink-date" type="date" className="h-8 w-40" min={l.valid_from.substring(0, 10)} max={t} value={ending.date} onChange={(e) => setEnding({ link: l, date: e.target.value })} />
                          </div>
                          <Button size="sm" variant="destructive" className="h-8" disabled={busy || !!endErr} onClick={unlink}>Confirmar desvínculo</Button>
                          <Button size="sm" variant="ghost" className="h-8" onClick={() => setEnding(null)}>Cancelar</Button>
                          <p className="w-full text-xs text-muted-foreground">{endErr ? boardLinkMessage(endErr) : "O histórico até essa data fica preservado; meses fechados não mudam."}</p>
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
                        {info.boards.map((b) => <SelectItem key={b.id} value={b.id} disabled={active.some((l) => l.board_id === b.id && !l.valid_to)}>{b.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Horas contam desde</Label>
                    <MonthField aria-label="Horas contam desde" value={month} onChange={setMonth} className="w-40" />
                  </div>
                  <Button className="h-9 gap-1.5" disabled={busy || !board || !!err} onClick={link}><Link2 className="h-4 w-4" />Vincular</Button>
                </div>
                <p className={cn("mt-2 text-xs", err ? "text-destructive" : "text-muted-foreground")}>
                  {err ? boardLinkMessage(err) : `As horas já registradas a partir desse mês entram no projeto. Este projeto conta desde ${mmyy(`${projectFrom}-01`)}. Meses fechados não mudam.`}
                </p>
              </section>
            )}

            <PendingBoardHours projectId={projectId} month={t.substring(0, 7)} />

            {past.length > 0 && (
              <section aria-label="Vínculos encerrados">
                <h4 className="text-xs font-medium text-muted-foreground">Vínculos encerrados</h4>
                <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  {past.map((l) => <li key={l.id}>{l.board_name} · {mmyy(l.valid_from)} a {brDate(l.valid_to!)}</li>)}
                </ul>
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
