import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, GitCompareArrows, Info, RotateCw } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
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
const num = "px-3 py-2 text-right tabular-nums whitespace-nowrap";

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
    {v.pct == null ? (v.diff > 0 ? "+" : "") + compact(v.diff) : `${v.pct > 0 ? "+" : ""}${(v.pct * 100).toFixed(1)}%`}</span>;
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
  const chart = months.map((m) => ({ mes: monthLabel(m.month), Previsto: m.planned.result, Realizado: m.realized?.result ?? null,
    "Receita prevista": m.planned.gross, "Receita realizada": m.realized?.gross ?? null }));

  return (
    <div className="space-y-4">
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Contrato futuro aparece só como previsão. O realizado considera meses já iniciados e compara com o previsto desses mesmos meses.</p>
      <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
        {METRICS.map((mt) => {
          const mtot = metricTotals(months, mt.key); const p = mtot.monthsLaunched ? mtot.planned : t.plannedToDate[mt.key]; const r = mtot.realized;
          return (
            <div key={mt.key} className="rounded-xl border bg-card p-3 shadow-sm">
              <Tooltip><TooltipTrigger asChild><p className="flex items-center gap-1 text-xs font-medium text-muted-foreground cursor-help">{mt.label}<Info className="h-3 w-3" /></p></TooltipTrigger>
                <TooltipContent className="max-w-xs text-xs">{mt.hint}</TooltipContent></Tooltip>
              <div className="mt-2 space-y-1 text-sm">
                <div className="flex items-center justify-between gap-2"><Badge kind="prev" /><span className="tabular-nums">{mt.fmt(p)}</span></div>
                <div className="flex items-center justify-between gap-2"><Badge kind="real" />
                  <span className={cn("tabular-nums font-semibold", mt.key === "result" && r != null && resultTone(r))}>{r == null ? <NotLaunched /> : mt.fmt(r)}</span></div>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Realizado em {mtot.monthsLaunched} de {mtot.monthsStarted} {mtot.monthsStarted === 1 ? "mês iniciado" : "meses iniciados"}</p>
              <p className="mt-1.5 text-right text-[11px]">Diferença <Delta planned={p} realized={r} good={mt.higherIsBetter} /></p>
            </div>
          );
        })}
      </div>
      {t.planned.gross !== t.plannedToDate.gross && (
        <p className="text-xs text-muted-foreground">Receita prevista no período inteiro, incluindo meses futuros: <b className="text-foreground tabular-nums">{formatBRL(t.planned.gross)}</b> <Badge kind="prev" /></p>
      )}
      <div className="rounded-xl border bg-card p-3 shadow-sm">
        <p className="mb-2 text-xs font-semibold">Resultado previsto × realizado por mês</p>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart} barGap={2}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="mes" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis tickFormatter={compact} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={48} />
              <RTooltip contentStyle={tip} formatter={(v: any) => (v == null ? "—" : formatBRL(Number(v)))} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="Previsto" fill="hsl(var(--muted-foreground) / 0.45)" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Realizado" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card shadow-sm">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr><th className="px-3 py-2 text-left">Competência</th>
              {METRICS.map((m) => <th key={m.key} colSpan={3} className="px-3 py-2 text-center border-l">{m.label}</th>)}</tr>
            <tr className="text-[10px]"><th />{METRICS.map((m) => [
              <th key={m.key + "p"} className={cn(num, "border-l font-medium")}>Previsto</th>,
              <th key={m.key + "r"} className={cn(num, "font-medium")}>Realizado</th>,
              <th key={m.key + "d"} className={cn(num, "font-medium")}>Dif.</th>])}</tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <Fragment key={m.month}>
              <tr className="border-t cursor-pointer hover:bg-muted/30" onClick={() => setOpen(open === m.month ? null : m.month)} aria-expanded={open === m.month}>
                <td className="px-3 py-2 whitespace-nowrap font-medium"><ChevronRight className={cn("mr-1 inline h-3 w-3 transition-transform", open === m.month && "rotate-90")} />{monthLabel(m.month)}{m.future && <span className="ml-1.5"><Badge kind="prev" /></span>}</td>
                {METRICS.map((mt) => {
                  const p = m.planned[mt.key]; const r = m.realized ? m.realized[mt.key] : null;
                  return [
                    <td key={mt.key + "p"} className={cn(num, "border-l text-muted-foreground")}>{mt.fmt(p)}</td>,
                    <td key={mt.key + "r"} className={cn(num, "font-medium", mt.key === "result" && r != null && resultTone(r))}>{r == null ? <NotLaunched future={m.future} /> : mt.fmt(r)}</td>,
                    <td key={mt.key + "d"} className={num}><Delta planned={p} realized={r} good={mt.higherIsBetter} /></td>];
                })}
              </tr>
              {open === m.month && (
                <tr className="bg-muted/20"><td colSpan={1 + METRICS.length * 3} className="px-4 py-3">
                  <p className="mb-1.5 text-[11px] font-semibold">Origem do mês</p>
                  <ul className="space-y-1">
                    {m.sources.map((src, i) => (
                      <li key={src.project_id + i} className="text-[11px]">
                        <span className="text-muted-foreground">Horas apontadas: </span>{src.hours == null ? <NotLaunched future={m.future} /> : hrs(src.hours)}
                        {src.installments.length === 0 ? <span className="ml-3 text-muted-foreground">Sem parcelas no mês</span> : (
                          <span className="ml-3 inline-flex flex-wrap gap-1.5">{src.installments.map((it) => (
                            <span key={it.id} className="inline-flex items-center gap-1 rounded border bg-card px-1.5 py-0.5">
                              <span className="tabular-nums">{formatBRL(Number(it.gross))}</span><Badge kind={it.status === "realized" ? "real" : "prev"} />
                              {it.description && <span className="text-muted-foreground max-w-[160px] truncate">{it.description}</span>}
                            </span>))}</span>)}
                      </li>))}
                  </ul>
                </td></tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">Margem realizada no período: {t.realized?.margin == null ? "indisponível" : formatPct(t.realized.margin)} · prevista para os mesmos meses: {formatPct(t.plannedLaunched.margin)}{t.realized?.margin != null && t.plannedLaunched.margin != null && ` · desvio ${((t.realized.margin - t.plannedLaunched.margin) * 100).toFixed(1).replace(".", ",")} p.p.`}</p>
    </div>
  );
}
