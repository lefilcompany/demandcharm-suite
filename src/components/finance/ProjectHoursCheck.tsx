import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, CheckCircle2, ChevronDown, Columns3, RotateCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { OpsLabel } from "@/components/ops/OpsParts";
import { cn } from "@/lib/utils";
import { fmtHours } from "@/lib/finance/timeSlices";
import {
  HOURS_STATE_TEXT, ISSUE_LABEL, flaggedHours, hoursState, issueChips, reconciles, reconciliation,
  type HoursDiagnostics, type HoursIssue, type ReconRow,
} from "@/lib/finance/hoursCheck";

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const mmyy = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const ROWS = 8;

export function useProjectHoursCheck(projectId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-hours-check", projectId, user?.id],
    enabled: !!user && !!projectId,
    retry: (n, e: any) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async () => {
      const { data, error } = await (supabase.rpc as any)("get_project_hours_diagnostics", { _project_id: projectId });
      if (error) throw error;
      return data as HoursDiagnostics;
    },
  });
}

const issueWhen = (i: HoursIssue) =>
  i.type === "running" ? `ligado desde ${day(i.started_at)}`
    : i.ended_at ? (day(i.started_at) === day(i.ended_at) ? day(i.started_at) : `${day(i.started_at)} a ${day(i.ended_at)}`)
      : day(i.started_at);

function Figure({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 px-4 py-3">
      <OpsLabel className="text-muted-foreground">{label}</OpsLabel>
      <span className={cn("text-lg font-semibold leading-tight tabular-nums", warn && "text-primary")}>{value}</span>
      {note && <span className="text-[11px] leading-snug text-muted-foreground">{note}</span>}
    </div>
  );
}

function ReconList({ title, rows }: { title: string; rows: ReconRow[] }) {
  return (
    <div className="rounded-lg border p-3">
      <OpsLabel className="text-muted-foreground">{title}</OpsLabel>
      <dl className="mt-1.5 text-sm">
        {rows.map((r) => (
          <div key={r.key} className={cn("flex items-baseline gap-2 py-1", r.sign === "=" && "mt-1 border-t pt-1.5 font-semibold", r.sign !== "=" && r.hours === 0 && "text-muted-foreground")}>
            <dt className="min-w-0 flex-1">
              <span className="mr-1.5 inline-block w-3 text-muted-foreground tabular-nums">{r.sign}</span>{r.label}
              {r.hint && <span className="block pl-[1.125rem] text-[11px] font-normal leading-snug text-muted-foreground">{r.hint}</span>}
            </dt>
            <dd className="whitespace-nowrap tabular-nums">{fmtHours(r.hours)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Conferência das horas do projeto, em todo o histórico: o que foi registrado nas demandas, o que foi
 * contado e para onde foi — com os apontamentos que precisam de correção na origem. Nada é estimado.
 */
export function ProjectHoursCheck({ projectId, onOpenBoards }: { projectId: string; onOpenBoards?: () => void }) {
  const q = useProjectHoursCheck(projectId);
  const [open, setOpen] = useState(false);
  const [issuesShown, setIssuesShown] = useState(ROWS);
  const [emptyShown, setEmptyShown] = useState(ROWS);

  if (q.isError) {
    if (String((q.error as any)?.message).includes("FORBIDDEN")) return null;
    return (
      <div className="flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
        <AlertTriangle className="h-4 w-4" />Não foi possível carregar a conferência das horas.
        <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => q.refetch()}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar de novo</Button>
      </div>
    );
  }
  if (q.isLoading || !q.data) return <Skeleton className="h-24 w-full rounded-xl" />;

  const d = q.data;
  const t = d.totals;
  const state = hoursState(d);
  const chips = issueChips(d.issue_counts);
  const flagged = flaggedHours(d.issues);
  const rec = reconciliation(t);
  const ok = reconciles(t);
  const attention = state !== "ok" || chips.length > 0 || d.without_hours.count > 0 || !ok;
  const period = t.first_entry && t.last_entry ? `${mmyy(t.first_entry)} a ${mmyy(t.last_entry)}` : null;

  return (
    <section aria-label="Conferência das horas" className="overflow-hidden rounded-xl border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-medium">Conferência das horas</h4>
          <p className="text-xs text-muted-foreground">Todo o histórico dos quadros vinculados{period ? ` · apontamentos de ${period}` : ""}. O mês escolhido acima não filtra esta conferência.</p>
        </div>
        {attention ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"><AlertTriangle className="h-3 w-3" />Verifique</span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground"><CheckCircle2 className="h-3 w-3" />Tudo certo</span>
        )}
        <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Ocultar detalhes" : "Ver detalhes"}<ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
        </Button>
      </header>

      {state !== "ok" && (
        <p role="status" className="flex flex-wrap items-start gap-2 border-b bg-primary/5 px-4 py-2.5 text-xs">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1"><b>{HOURS_STATE_TEXT[state].title}.</b> {HOURS_STATE_TEXT[state].text}</span>
          {state === "no_board" && onOpenBoards && <button type="button" className="font-medium underline underline-offset-2" onClick={onOpenBoards}>{d.can_manage ? "Vincular quadro" : "Ver quadros"}</button>}
        </p>
      )}

      <div className="grid grid-cols-2 divide-x divide-y md:grid-cols-4 md:divide-y-0 [&>*:nth-child(odd)]:border-l-0 md:[&>*]:border-l md:[&>*:first-child]:border-l-0">
        <Figure label="Registrado" value={fmtHours(t.raw_hours)} note={`${t.entries} apontamento(s) em ${t.demands_with_hours} de ${t.demands} demanda(s)`} />
        <Figure label="Contado" value={fmtHours(t.counted_hours)} note={t.raw_hours > t.counted_hours ? `${fmtHours(t.raw_hours - t.counted_hours)} fora por sobreposição ou limite de 16 h/dia` : "Sem descontos"} />
        <Figure label="Neste projeto" value={fmtHours(t.project_hours)} note={t.other_hours > 0 ? `${fmtHours(t.other_hours)} em outros projetos` : undefined} />
        <Figure label="Aguardando destino" value={fmtHours(t.pending_hours)} note={t.pending_hours > 0 ? "Quadro em mais de um projeto" : "Nada pendente"} warn={t.pending_hours > 0} />
      </div>

      {(chips.length > 0 || d.without_hours.count > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 border-t px-4 py-2.5">
          {chips.map((c) => (
            <span key={c.type} title={ISSUE_LABEL[c.type].hint} className="rounded-full border border-primary/40 bg-primary/5 px-2 py-0.5 text-[11px] font-medium">{c.text}</span>
          ))}
          {d.without_hours.count > 0 && (
            <span className="rounded-full border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{d.without_hours.count} demanda(s) sem nenhuma hora registrada</span>
          )}
          {flagged > 0 && (
            <span className="basis-full text-xs text-muted-foreground">
              {fmtHours(flagged)} das horas contadas vêm de apontamentos sinalizados (provável timer esquecido). Elas continuam contando até serem corrigidas na demanda; nada foi apagado.
            </span>
          )}
        </div>
      )}

      {open && (
        <div className="space-y-4 border-t p-4">
          {!ok && (
            <p role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/40 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />As contas abaixo não fecham por mais do que o arredondamento. Avise o suporte antes de usar estes números.
            </p>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <ReconList title="Do registrado ao contado" rows={rec.capture} />
            <ReconList title="Para onde foram as horas contadas" rows={rec.destination} />
          </div>

          {d.boards.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[34rem] text-sm">
                <caption className="sr-only">Horas por quadro vinculado</caption>
                <thead className="bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr><th scope="col" className="px-3 py-1.5 text-left font-medium">Quadro</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Demandas com horas</th>
                    <th scope="col" className="px-3 py-1.5 text-right font-medium">Contado</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Neste projeto</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Aguardando</th></tr>
                </thead>
                <tbody className="divide-y">
                  {d.boards.map((b) => (
                    <tr key={b.board_id}>
                      <th scope="row" className="px-3 py-2 text-left font-medium">
                        <span className="flex items-center gap-1.5"><Columns3 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />{b.name}</span>
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          {!b.linked ? "Quadro não vinculado: só as demandas adicionadas ao projeto" : b.other_projects.length ? `Também em ${b.other_projects.join(", ")}` : b.entries === 0 ? "Nenhum apontamento neste quadro" : b.first_entry ? `Apontamentos desde ${mmyy(b.first_entry)}` : ""}
                        </span>
                      </th>
                      <td className="px-3 py-2 text-right tabular-nums">{b.demands_with_hours} de {b.demands}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtHours(b.counted_hours)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtHours(b.project_hours)}</td>
                      <td className={cn("px-3 py-2 text-right tabular-nums", b.pending_hours > 0 && "font-medium text-primary")}>{fmtHours(b.pending_hours)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {d.issues.length > 0 && (
            <div>
              <OpsLabel className="text-muted-foreground">Apontamentos para corrigir na demanda</OpsLabel>
              <ul className="mt-1.5 divide-y rounded-lg border text-sm">
                {d.issues.slice(0, issuesShown).map((i) => (
                  <li key={i.entry_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <span title={ISSUE_LABEL[i.type].hint} className="whitespace-nowrap rounded-md border border-primary/40 bg-primary/5 px-1.5 py-0.5 text-[11px] font-medium">{ISSUE_LABEL[i.type].tag}</span>
                    <span className="min-w-0 flex-1">
                      <Link to={`/app/demands/${i.demand_id}`} target="_blank" rel="noopener" className="inline-flex max-w-full items-center gap-1 font-medium underline decoration-dotted underline-offset-2 hover:text-primary">
                        <span className="truncate">{i.title}</span><ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden /></Link>
                      <span className="block text-xs text-muted-foreground">{i.user_name} · {issueWhen(i)} · {i.board_name}</span>
                    </span>
                    <span className="whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground">
                      {fmtHours(i.raw_hours)} corridas<span className="block font-medium text-foreground">{fmtHours(i.counted_hours)} contadas</span>
                    </span>
                  </li>
                ))}
              </ul>
              {d.issues.length > issuesShown && (
                <Button variant="ghost" size="sm" className="mt-1 h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => setIssuesShown(issuesShown + 15)}>
                  <ChevronDown className="h-3.5 w-3.5" />Ver mais ({d.issues.length - issuesShown})
                </Button>
              )}
            </div>
          )}

          {d.without_hours.count > 0 && (
            <div>
              <OpsLabel className="text-muted-foreground">Demandas sem nenhuma hora registrada · {d.without_hours.count}</OpsLabel>
              <p className="mt-1 text-xs text-muted-foreground">Estas demandas não somam horas porque ninguém ligou o timer nelas. Se houve trabalho, o registro precisa ser feito na demanda.</p>
              <ul className="mt-1.5 divide-y rounded-lg border text-sm">
                {d.without_hours.sample.slice(0, emptyShown).map((x) => (
                  <li key={x.demand_id} className="flex items-center gap-3 px-3 py-1.5">
                    <Link to={`/app/demands/${x.demand_id}`} target="_blank" rel="noopener" className="min-w-0 flex-1 truncate underline decoration-dotted underline-offset-2 hover:text-primary">{x.title}</Link>
                    <span className="hidden whitespace-nowrap text-xs text-muted-foreground sm:inline">{x.board_name}</span>
                    <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">criada em {day(x.created_at)}</span>
                  </li>
                ))}
              </ul>
              {Math.min(d.without_hours.sample.length, d.without_hours.count) > emptyShown ? (
                <Button variant="ghost" size="sm" className="mt-1 h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => setEmptyShown(emptyShown + 15)}>
                  <ChevronDown className="h-3.5 w-3.5" />Ver mais ({d.without_hours.count - emptyShown})
                </Button>
              ) : d.without_hours.count > d.without_hours.sample.length && (
                <p className="mt-1 text-xs text-muted-foreground">Mostrando as {d.without_hours.sample.length} mais recentes de {d.without_hours.count}.</p>
              )}
            </div>
          )}

          {d.months.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[30rem] text-sm">
                <caption className="sr-only">Horas por mês</caption>
                <thead className="bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr><th scope="col" className="px-3 py-1.5 text-left font-medium">Mês</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Registrado</th>
                    <th scope="col" className="px-3 py-1.5 text-right font-medium">Contado</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Neste projeto</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Aguardando</th></tr>
                </thead>
                <tbody className="divide-y">
                  {d.months.map((m) => (
                    <tr key={m.competence}>
                      <th scope="row" className="px-3 py-1.5 text-left font-medium tabular-nums">{mmyy(m.competence)}</th>
                      <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{fmtHours(m.raw_hours)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtHours(m.counted_hours)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtHours(m.project_hours)}</td>
                      <td className={cn("px-3 py-1.5 text-right tabular-nums", m.pending_hours > 0 && "font-medium text-primary")}>{fmtHours(m.pending_hours)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
