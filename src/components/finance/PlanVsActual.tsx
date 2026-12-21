import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { ChevronRight, GitCompareArrows, Info, RotateCw } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { formatBRL, formatPct, resultTone } from "@/lib/finance/engine";
import type { ProjectMonth } from "@/lib/finance/projectRollup";
import { compareMonth, metricTotals, sumByMonth, totals, variance, type ActualMonth, type MetricKey, type PvaMonth } from "@/lib/finance/planVsActual";

const tip = { background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 12, padding: "8px 10px" };
const compact = (v: number) => new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit" });
const hrs = (v: number) => `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(v)} h`;
const num = "px-4 py-3 text-right tabular-nums whitespace-nowrap";

type Metric = { key: MetricKey; label: string; fmt: (v: number) => string; hint: string; higherIsBetter: boolean | null };
const METRICS: Metric[] = [
  { key: "gross", label: "Receita", fmt: formatBRL, higherIsBetter: true, hint: "Previsto: parcelas do contrato e aditivos. Realizado: só parcelas marcadas como realizadas em meses já iniciados." },
  { key: "hours", label: "Horas", fmt: hrs, higherIsBetter: null, hint: "Previsto: carga contratada dos integrantes. Realizado: horas apontadas nas demandas." },
  { key: "costs", label: "Custos", fmt: formatBRL, higherIsBetter: false, hint: "Pessoal, custos diretos, rateio e custos variáveis. No realizado, os variáveis incidem sobre a receita realizada." },
  { key: "result", label: "Resultado", fmt: formatBRL, higherIsBetter: true, hint: "Receita líquida − custos, em cada lado." },
];

function Badge({ kind }: { kind: "prev" | "real" }) {
  return <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
    kind === "prev" ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>{kind === "prev" ? "Previsão" : "Realização"}</span>;
}

function NotLaunched({ future }: { future?: boolean }) {
  return <span className="text-muted-foreground italic" title={future ? "Mês futuro: só previsão" : "Nada lançado como realizado neste mês"}>{future ? "—" : "Não lançado"}</span>;
}

function Delta({ planned, realized, good }: { planned: number; realized: number | null; good: boolean | null }) {
  const v = variance(planned, realized);
  if (v.diff == null) return <span className="text-muted-foreground">—</span>;
  // Hours have no "better" side: far fewer or far more than planned are both deviations.
  const tone = v.diff === 0 ? "text-muted-foreground"
    : good == null ? (v.pct != null && Math.abs(v.pct) >= 0.1 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")
    : (good ? v.diff >= 0 : v.diff <= 0) ? "text-success" : "text-destructive";
  return <span className={cn("tabular-nums", tone)}>
    {v.pct == null ? (v.diff > 0 ? "+" : "") + compact(v.diff) : `${v.pct > 0 ? "+" : ""}${(v.pct * 100).toFixed(1).replace(".", ",")}%`}</span>;
}

export function PlanVsActual({ teamId, from, to, projectId }: { teamId: string | null; from: string; to: string; projectId?: string }) {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["plan-vs-actual", teamId, projectId ?? null, from, to, user?.id],
    enabled: !!user && !!teamId && from <= to,
    queryFn: async (): Promise<PvaMonth[]> => {
      const range = { _from: `${from}-01`, _to: `${to}-01` };
      const [plan, act] = await Promise.all([
        projectId ? supabase.rpc("get_project_finance_overview", { _project_id: projectId, ...range })
          : supabase.rpc("get_team_projects_finance", { _team_id: teamId!, ...range }),
        supabase.rpc("get_team_plan_vs_actual" as any, { _team_id: teamId!, ...range, _project_id: projectId ?? null }),
      ]);
      if (plan.error) throw plan.error;
      if (act.error) throw act.error;
      const months: ProjectMonth[] = projectId ? (plan.data as any[]) ?? []
        : ((plan.data as any[]) ?? []).flatMap((p) => (p.months as any[]).map((m) => ({ ...m, project_id: p.project_id })));
      const key = (p: string, c: string) => `${p}|${c.substring(0, 7)}`;
      const actual = new Map(((act.data as ActualMonth[]) ?? []).map((a) => [key(a.project_id, a.competence), a]));
      return sumByMonth(months.map((m) => compareMonth(m, actual.get(key(projectId ?? m.project_id, m.competence)))));
    },
  });
  const t = useMemo(() => totals(q.data ?? []), [q.data]);
  const [open, setOpen] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const selected = METRICS.find((m) => m.key === params.get("indicador")) ?? METRICS[3];
  const selectMetric = (key: MetricKey) => setParams((prev) => { const next = new URLSearchParams(prev); next.set("indicador", key); return next; }, { replace: true });

  if (q.isError) return (
    <div className="rounded-xl border p-6 text-center space-y-2">
      <p className="text-sm">Não foi possível carregar a comparação previsto × realizado.</p>
      <Button size="sm" variant="outline" onClick={() => q.refetch()}><RotateCw className="h-4 w-4 mr-1" />Tentar de novo</Button>
    </div>
  );
  if (q.isLoading) return <div className="space-y-3"><Skeleton className="h-28" /><Skeleton className="h-64" /></div>;
  const months = q.data ?? [];
  if (!months.length) return (
    <div className="rounded-xl border border-dashed p-8 text-center space-y-1">
      <GitCompareArrows className="mx-auto h-6 w-6 text-muted-foreground" />
      <p className="text-sm font-medium">Sem dados financeiros no período</p>
    </div>
  );
  const chart = months.map((m) => ({ mes: monthLabel(m.month), Previsto: m.planned[selected.key], Realizado: m.realized?.[selected.key] ?? null }));
  const selectedTotal = metricTotals(months, selected.key);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <p>Compare os mesmos meses. Valores ainda não realizados aparecem como <span className="font-medium text-foreground">Não lançado</span>, nunca como zero. Meses futuros têm apenas previsão.</p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3" role="group" aria-label="Indicador da comparação">
        {METRICS.map((mt) => {
          const mtot = metricTotals(months, mt.key); const p = mtot.monthsLaunched ? mtot.planned : t.plannedToDate[mt.key]; const r = mtot.realized;
          const active = selected.key === mt.key;
          return (
            <button type="button" key={mt.key} onClick={() => selectMetric(mt.key)} aria-pressed={active} title={mt.hint}
              className={cn("relative min-w-0 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none sm:p-4",
                active && "border-primary/50 bg-primary/[0.03] ring-1 ring-primary/20")}>
              <div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold">{mt.label}</span><span className={cn("h-1.5 w-1.5 rounded-full", active ? "bg-primary" : "bg-border")} aria-hidden /></div>
              <p className="mt-2 text-[10px] uppercase tracking-wider text-muted-foreground">Realizado</p>
              <p className={cn("mt-0.5 break-words text-lg font-semibold tabular-nums leading-tight sm:text-xl", mt.key === "result" && r != null && resultTone(r))}>{r == null ? <span className="text-sm font-medium text-muted-foreground">Não lançado</span> : mt.fmt(r)}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs"><span className="text-muted-foreground">Previsto <span className="font-medium tabular-nums text-foreground">{mt.fmt(p)}</span></span><Delta planned={p} realized={r} good={mt.higherIsBetter} /></div>
              <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">{mtot.monthsLaunched} de {mtot.monthsStarted} meses iniciados com realização</p>
            </button>
          );
        })}
      </div>
      {t.planned.gross !== t.plannedToDate.gross && (
        <p className="px-1 text-xs text-muted-foreground">Receita prevista no período completo, incluindo meses futuros: <b className="font-medium text-foreground tabular-nums">{formatBRL(t.planned.gross)}</b></p>
      )}
      <section className="overflow-hidden rounded-xl border bg-card" aria-label="Comparação mensal">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">{selected.label} por mês
              <Tooltip><TooltipTrigger asChild><button type="button" className="rounded text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Como comparar ${selected.label.toLowerCase()}`}><Info className="h-3.5 w-3.5" /></button></TooltipTrigger><TooltipContent className="max-w-xs text-xs">{selected.hint}</TooltipContent></Tooltip>
            </h3>
            <p className="mt-1 text-[11px] text-muted-foreground">{months.length} competências · selecione um mês para conferir a origem</p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground" aria-label="Legenda da comparação">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-muted-foreground/40" aria-hidden />Previsto</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-primary" aria-hidden />Realizado</span>
          </div>
        </header>
        {selectedTotal.realized == null && <p className="mx-4 mt-3 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">Não há valores realizados para este indicador no período. O gráfico mostra apenas a previsão.</p>}
        <div className="h-48 px-2 pt-3 sm:px-4" role="img" aria-label={`Gráfico de ${selected.label.toLowerCase()} previsto e realizado por mês`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart} barGap={3} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="2 4" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="mes" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
              <YAxis tickFormatter={compact} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} width={48} />
              <ReferenceLine y={0} stroke="hsl(var(--border))" />
              <RTooltip contentStyle={tip} cursor={{ fill: "hsl(var(--muted) / 0.6)" }} formatter={(v: any) => (v == null ? "Não lançado" : selected.fmt(Number(v)))} />
              <Bar dataKey="Previsto" fill="hsl(var(--muted-foreground) / 0.4)" radius={[3, 3, 0, 0]} maxBarSize={36} />
              <Bar dataKey="Realizado" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="hidden sm:block">
          <table className="w-full text-xs" aria-label={`Comparação mensal de ${selected.label.toLowerCase()}`}>
            <thead className="border-y bg-muted/40 text-muted-foreground"><tr>
              <th className="px-4 py-2.5 text-left font-medium">Competência</th>
              <th className={cn(num, "py-2.5 font-medium")}>Previsto</th>
              <th className={cn(num, "py-2.5 font-medium")}>Realizado</th>
              <th className={cn(num, "py-2.5 font-medium")}>Diferença</th>
            </tr></thead>
            <tbody>
              {months.map((m) => {
                const p = m.planned[selected.key]; const r = m.realized?.[selected.key] ?? null;
                return <Fragment key={m.month}>
                  <tr className="border-t hover:bg-muted/20">
                    <td className="px-4 py-3"><button type="button" aria-expanded={open === m.month} aria-label={`Origem de ${monthLabel(m.month)}`} onClick={() => setOpen(open === m.month ? null : m.month)} className="flex items-center gap-1.5 rounded text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronRight className={cn("h-3.5 w-3.5 shrink-0 transition-transform motion-reduce:transition-none", open === m.month && "rotate-90")} aria-hidden />{monthLabel(m.month)}{m.future && <Badge kind="prev" />}</button></td>
                    <td className={cn(num, "text-muted-foreground")}>{selected.fmt(p)}</td>
                    <td className={cn(num, "font-semibold", selected.key === "result" && r != null && resultTone(r))}>{r == null ? <NotLaunched future={m.future} /> : selected.fmt(r)}</td>
                    <td className={num}><Delta planned={p} realized={r} good={selected.higherIsBetter} /></td>
                  </tr>
                  {open === m.month && <tr className="border-t bg-muted/20"><td colSpan={4} className="px-4 py-3"><MonthSources month={m} /></td></tr>}
                </Fragment>;
              })}
            </tbody>
          </table>
        </div>
        <div className="divide-y border-t sm:hidden">
          {months.map((m) => {
            const p = m.planned[selected.key]; const r = m.realized?.[selected.key] ?? null;
            return <div key={m.month} className="p-3">
              <button type="button" className="flex w-full items-center gap-1.5 rounded text-left text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-expanded={open === m.month} aria-label={`Origem de ${monthLabel(m.month)}`} onClick={() => setOpen(open === m.month ? null : m.month)}><ChevronRight className={cn("h-3.5 w-3.5", open === m.month && "rotate-90")} aria-hidden />{monthLabel(m.month)}{m.future && <Badge kind="prev" />}<span className="ml-auto"><Delta planned={p} realized={r} good={selected.higherIsBetter} /></span></button>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-xs"><div><dt className="text-[10px] text-muted-foreground">Previsto</dt><dd className="mt-0.5 tabular-nums">{selected.fmt(p)}</dd></div><div><dt className="text-[10px] text-muted-foreground">Realizado</dt><dd className="mt-0.5 font-semibold tabular-nums">{r == null ? <NotLaunched future={m.future} /> : selected.fmt(r)}</dd></div></dl>
              {open === m.month && <div className="mt-3 border-t pt-3"><MonthSources month={m} /></div>}
            </div>;
          })}
        </div>
      </section>
      <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">Margem realizada no período: {t.realized?.margin == null ? "indisponível" : formatPct(t.realized.margin)} · prevista para os mesmos meses: {formatPct(t.plannedLaunched.margin)}{t.realized?.margin != null && t.plannedLaunched.margin != null && ` · desvio ${((t.realized.margin - t.plannedLaunched.margin) * 100).toFixed(1).replace(".", ",")} p.p.`}</p>
    </div>
  );
}

function MonthSources({ month: m }: { month: PvaMonth }) {
  return <div>
    <p className="mb-2 text-xs font-semibold">Origem do mês</p>
    <ul className="space-y-2">
      {m.sources.map((src, i) => <li key={src.project_id + i} className="text-[11px] leading-relaxed">
        <p><span className="text-muted-foreground">Horas apontadas: </span>{src.hours == null ? <NotLaunched future={m.future} /> : hrs(src.hours)}</p>
        {src.installments.length === 0 ? <p className="mt-1 text-muted-foreground">Sem parcelas no mês</p> : <div className="mt-1 flex flex-wrap gap-1.5">{src.installments.map((it) => <span key={it.id} className="inline-flex flex-wrap items-center gap-1 rounded-md border bg-card px-2 py-1"><span className="tabular-nums">{formatBRL(Number(it.gross))}</span><Badge kind={it.status === "realized" ? "real" : "prev"} />{it.description && <span className="max-w-[180px] truncate text-muted-foreground" title={it.description}>{it.description}</span>}</span>)}</div>}
      </li>)}
    </ul>
  </div>;
}
