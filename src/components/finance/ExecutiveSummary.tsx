import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useTeamPerformances } from "@/hooks/useTeamPositions";
import { executiveSummary, type OperationMonth } from "@/lib/finance/executiveSummary";
import { otherDirectCosts } from "@/lib/finance/dre";
import type { PerfProjectInput } from "@/lib/finance/performanceRollup";
import { formatBRL, formatPct, resultLegendTones, resultTone } from "@/lib/finance/engine";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FinanceNotice } from "@/components/ops/FinanceUI";
import { cn } from "@/lib/utils";
import { Info } from "lucide-react";
import { Tooltip as UiTooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MarginIndicator } from "@/components/finance/MarginIndicator";
import { performanceBase, resultPerHead, revenuePerHead, teamBase, type AllocatedMonth } from "@/lib/finance/perHead";
import { NO_PERFORMANCE } from "@/lib/finance/performanceRollup";
import { allocNote, allocSummary, allocValueText } from "@/lib/finance/allocStatus";
import { NOT_APPLICABLE, groupRevenueText } from "@/lib/finance/dataPresence";
import { AllocGapBadge, AllocGapNotice, FinanceOffRevenueNotice } from "@/components/finance/AllocNotices";
import { AllocationBreakdown } from "@/components/finance/AllocationBreakdown";

const margin = (v: number | null) => v === null ? "Indisponível" : formatPct(v);
const ml = (v: string) => `${v.substring(5, 7)}/${v.substring(0, 4)}`;

export function ExecutiveSummary({ teamId, from, to }: { teamId: string | null; from: string; to: string }) {
  const { user } = useAuth();
  const perfs = useTeamPerformances(teamId);
  const q = useQuery({
    queryKey: ["executive-summary", teamId, from, to, user?.id],
    enabled: !!user && !!teamId && from <= to,
    queryFn: async () => {
      if (!teamId) throw new Error("TEAM_REQUIRED");
      const args = { _team_id: teamId, _from: `${from}-01`, _to: `${to}-01` };
      const [projectResponse, outsideResponse] = await Promise.all([
        supabase.rpc("get_team_projects_finance", args), supabase.rpc("get_team_unattributed_summary", args),
      ]);
      if (projectResponse.error) throw projectResponse.error;
      if (outsideResponse.error) throw outsideResponse.error;
      const projects = (projectResponse.data ?? []) as unknown as PerfProjectInput[];
      const ids = projects.map((p) => p.project_id);
      const meta = ids.length ? await supabase.from("projects").select("id,performance_id,status,is_pro_bono").in("id", ids) : { data: [], error: null };
      if (meta.error) throw meta.error;
      const byId = new Map((meta.data ?? []).map((p) => [p.id, p]));
      return {
        projects: projects.map((p) => ({ ...p, performance_id: byId.get(p.project_id)?.performance_id ?? null, active: byId.get(p.project_id)?.status !== "inactive", proBono: !!byId.get(p.project_id)?.is_pro_bono })),
        outside: (outsideResponse.data ?? []) as unknown as OperationMonth[],
      };
    },
  });
  const heads = useQuery({
    queryKey: ["allocated-people", teamId, from, to, user?.id],
    enabled: !!user && !!teamId && from <= to,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_team_allocated_people" as never, { _team_id: teamId, _from: `${from}-01`, _to: `${to}-01` } as never);
      if (error) throw error;
      return (data ?? []) as unknown as AllocatedMonth[];
    },
  });
  if (q.isError || perfs.isError) return <FinanceNotice tone="error" action={<Button size="sm" variant="outline" onClick={() => { q.refetch(); perfs.refetch(); }}><RefreshCw />Tentar de novo</Button>}>Não foi possível carregar a DRE consolidada. Os valores não estão disponíveis.</FinanceNotice>;
  if (q.isLoading || perfs.isLoading || !q.data) return <Skeleton className="h-80 w-full" />;
  const summary = executiveSummary(q.data.projects, perfs.data ?? [], q.data.outside);
  const { dre, projectsResult: pr, operation, outside } = summary;
  const d = dre.values;
  const allMonths = q.data.projects.flatMap((p) => p.months);
  const alloc = allocSummary(allMonths);
  const noRevenue = groupRevenueText(allMonths);
  const lines: { label: string; value: number; subtotal?: boolean; result?: boolean; detail?: boolean; alloc?: boolean; pct?: number | null; text?: string | null; note?: string | null; quiet?: boolean }[] = [
    { label: "Faturamento bruto", value: d.gross, text: noRevenue, quiet: noRevenue === NOT_APPLICABLE, note: noRevenue && noRevenue !== NOT_APPLICABLE ? "Nenhuma nota lançada no período: dado ausente, não faturamento zero" : null },
    { label: `(−) Impostos${d.gross > 0 ? ` (${formatPct(d.tax / d.gross)})` : ""}`, value: d.tax },
    { label: "Receita após impostos", value: d.net, subtotal: true },
    { label: "(−) Pessoal dedicado", value: d.staffDedicated },
    { label: "(−) Pessoal compartilhado", value: d.staffShared },
    { label: "(−) Tecnologia", value: d.tech },
    { label: "(−) Terceiros", value: d.third },
    { label: "(−) Outros custos diretos", value: otherDirectCosts(dre), detail: true },
    { label: "Resultado direto", value: d.directResult, subtotal: true, result: true },
    { label: "Margem direta", value: 0, pct: dre.directMargin },
    { label: "(−) Rateio indireto", value: d.indirect, alloc: true, text: allocValueText(alloc), note: allocNote(alloc) },
    { label: "Resultado gerencial dos projetos", value: d.managerialResult, subtotal: true, result: true },
    { label: "Margem gerencial", value: 0, pct: dre.managerialMargin },
  ];
  const chart = summary.monthly.map((m) => ({ month: ml(m.competence), Receita: m.gross, "Custos + impostos": m.cost, Resultado: m.result }));
  return <div className="space-y-4">
    <section className="rounded-xl bg-ops-ink text-ops-ink-foreground shadow-xl overflow-hidden" aria-label="DRE consolidada">
      <div className="grid lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]">
        <div className="p-5 sm:p-6 lg:border-r border-ops-ink-foreground/10">
          <h2 className="text-sm font-semibold">Resultado gerencial da operação</h2>
          <p className={cn("mt-2 font-ops-display text-3xl font-semibold tabular-nums break-words", resultTone(operation.result))}>{formatBRL(operation.result)}</p>
          <p className="mt-2 text-sm text-ops-ink-foreground/80">Margem gerencial <strong className="font-ops-display">{margin(operation.margin)}</strong></p>
          <MarginIndicator className="mt-2 bg-background" result={operation.result} margin={operation.margin} target={summary.projectsResult.totals.marginTarget} />
          <AllocGapBadge months={allMonths} className="mt-2 text-xs" />
          <p className="mt-1 text-xs text-ops-ink-foreground/60">Sobre a receita líquida · {ml(from)}{from !== to && ` a ${ml(to)}`}</p>
          <dl className="mt-6 space-y-3 text-sm">
            <div className="flex flex-wrap justify-between gap-2"><dt>Resultado dos projetos</dt><dd className="tabular-nums font-semibold">{formatBRL(pr.result)}</dd></div>
            {summary.hasOutside && <div className="flex flex-wrap justify-between gap-2"><dt>Fora dos projetos</dt><dd className="tabular-nums font-semibold">{formatBRL(operation.result - pr.result)}</dd></div>}
          </dl>
        </div>
        <div className="p-4 sm:p-5 border-t lg:border-t-0 border-ops-ink-foreground/10">
          <h3 className="mb-3 text-sm font-semibold">DRE dos projetos</h3>
          <dl className="text-xs sm:text-sm">
            {lines.map((line) => <div key={line.label} className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5", line.subtotal && "border-t border-ops-ink-foreground/20 mt-1 py-2 font-semibold")}>
              <dt className="min-w-0 flex-1 text-ops-ink-foreground/80">{line.alloc ? <details><summary className="cursor-pointer">{line.label}</summary><AllocationBreakdown general={dre.generalBreakdown} performance={dre.performanceIndirect} details={dre.performanceDetails} />{line.note && <p className="mt-2 text-[11px] text-ops-ink-foreground/60">{line.note}</p>}</details> : line.detail ? <details><summary className="cursor-pointer">{line.label}</summary><dl className="mt-2 space-y-1 text-xs text-ops-ink-foreground/60">
                {[{ label: "Custos variáveis", value: d.variable }, { label: "Viagens", value: d.travel }, { label: "Eventos", value: d.events }, { label: "Materiais", value: d.materials }, { label: "Demais despesas diretas", value: d.otherDirect }].map((item) => <div key={item.label} className="flex justify-between gap-3"><dt>{item.label}</dt><dd className="tabular-nums">{formatBRL(item.value)}</dd></div>)}
              </dl></details> : <>{line.label}{line.note && <span className="block text-[11px] font-normal leading-snug text-ops-ink-foreground/60">{line.note}</span>}</>}</dt>
              <dd className={cn("tabular-nums shrink-0", line.result && resultTone(line.value))}>{"pct" in line ? margin(line.pct ?? null) : line.text ? <span className={cn("font-normal", line.quiet ? "text-ops-ink-foreground/50" : "text-primary")}>{line.text}</span> : formatBRL(line.value)}</dd>
            </div>)}
          </dl>
        </div>
      </div>
    </section>
    <AllocGapNotice months={allMonths} teamId={teamId} />
    <FinanceOffRevenueNotice teamId={teamId} from={from} to={to} />
    <PerHeadCard months={heads.data} error={heads.isError} result={operation.result} groups={summary.groups} period={`${ml(from)}${from !== to ? ` a ${ml(to)}` : ""}`} />
    <RevenuePerHeadCard months={heads.data} gross={operation.gross} net={operation.netRevenue} groups={summary.groups} period={`${ml(from)}${from !== to ? ` a ${ml(to)}` : ""}`} />
    {summary.incompleteMonths.length > 0 && <FinanceNotice tone="warn">Fechamentos antigos sem registro dos valores fora dos projetos: {summary.incompleteMonths.map(ml).join(", ")}. O total exibido inclui apenas os valores preservados; esses meses não foram recalculados.</FinanceNotice>}
    {!summary.check.ok && <FinanceNotice tone="error">A soma das performances diverge dos projetos: receita bruta {formatBRL(summary.check.diff.gross)}, receita líquida {formatBRL(summary.check.diff.netRevenue)}, resultado {formatBRL(summary.check.diff.result)}.</FinanceNotice>}
    <p className="text-xs text-muted-foreground">Projetos {formatBRL(pr.result)} · Performances {formatBRL(summary.check.total.result)} · Resultado gerencial</p>
    {(summary.hasOutside || summary.adjustments.length > 0) && <section className="border-y py-4 space-y-3" aria-label="Fora dos projetos">
      <h3 className="text-sm font-semibold">Fora dos projetos e ajustes</h3>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
        <div><dt className="text-xs text-muted-foreground">Faturamento sem projeto</dt><dd className="font-semibold tabular-nums">{formatBRL(outside.gross)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Impostos sem projeto</dt><dd className="font-semibold tabular-nums">{formatBRL(outside.tax)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Custos diretos sem projeto</dt><dd className="font-semibold tabular-nums">{formatBRL(outside.direct_expenses + outside.team_cost)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Custos gerais não atribuídos / resíduos</dt><dd className="font-semibold tabular-nums">{formatBRL(outside.allocated_expenses)}</dd></div>
      </dl>
      {summary.sources.length > 0 && <details className="text-xs"><summary className="cursor-pointer font-medium">Lançamentos de origem ({summary.sources.length})</summary><ul className="mt-2 divide-y">{summary.sources.map((s) => <li key={`${s.competence}-${s.kind}-${s.id}`} className="flex justify-between gap-3 py-2"><span>{s.description} · {ml(s.competence)}</span><span className="tabular-nums whitespace-nowrap">{formatBRL(s.amount)}</span></li>)}</ul></details>}
      {summary.adjustments.length > 0 && <div><h4 className="text-xs font-semibold">Ajustes pós-fechamento</h4><ul className="mt-2 divide-y text-xs">{summary.adjustments.map((a) => <li key={a.id} className="flex flex-wrap justify-between gap-2 py-2"><span>{a.reason} · {ml(a.competence)}<span className="block text-muted-foreground">{a.attributed ? "Já incorporado ao projeto · não somado novamente" : "Sem projeto · incluído no total da operação"}</span></span><span className="tabular-nums">{formatBRL(a.amount)}</span></li>)}</ul></div>}
      <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-sm font-semibold"><span>Total geral da operação · resultado</span><span className={cn("tabular-nums", resultTone(operation.result))}>{formatBRL(operation.result)}</span></div>
    </section>}
    <section className="rounded-xl border bg-card p-4" aria-label="Evolução mensal da operação">
      <h3 className="text-sm font-semibold">Evolução mensal</h3>
      <div className="h-64 mt-2"><ResponsiveContainer width="100%" height="100%"><BarChart data={chart}>
        <CartesianGrid strokeDasharray="2 4" vertical={false} stroke="hsl(var(--border))" />
        <XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} width={40} />
        <Tooltip formatter={(v: number) => formatBRL(v)} contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }} />
        <Legend content={() => <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground pt-2">
          <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: "hsl(var(--chart-receita))" }} />Receita</li>
          <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: "hsl(var(--chart-custo))" }} />Custos + impostos</li>
          {resultLegendTones(chart.map((m) => m.Resultado)).map((t) => <li key={t.label} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: t.color }} />{t.label}</li>)}
        </ul>} />
        <Bar dataKey="Receita" fill="hsl(var(--chart-receita))" radius={[2, 2, 0, 0]} />
        <Bar dataKey="Custos + impostos" fill="hsl(var(--chart-custo))" radius={[2, 2, 0, 0]} />
        <Bar dataKey="Resultado" radius={[2, 2, 0, 0]}>{chart.map((m) => <Cell key={m.month} fill={m.Resultado < 0 ? "hsl(var(--destructive))" : "hsl(var(--success))"} />)}</Bar>
      </BarChart></ResponsiveContainer></div>
    </section>
  </div>;
}

function PerHeadCard({ months, error, result, groups, period }: { months?: AllocatedMonth[]; error: boolean; result: number; groups: { id: string; name: string; color: string; r: { result: number } }[]; period: string }) {
  if (error) return <FinanceNotice tone="error">Não foi possível carregar o resultado por cabeça.</FinanceNotice>;
  if (!months) return <Skeleton className="h-28 w-full" />;
  const base = teamBase(months);
  const value = resultPerHead(result, base);
  const fmtBase = base.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  return <section className="rounded-xl border bg-card p-4" aria-label="Resultado por cabeça">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">Resultado por cabeça
          <UiTooltip><TooltipTrigger aria-label="Metodologia"><Info className="size-3.5 text-muted-foreground" /></TooltipTrigger>
            <TooltipContent className="max-w-xs text-xs">Resultado gerencial da operação ÷ média mensal de pessoas alocadas. Conta cada pessoa interna alocada em ao menos um projeto ativo no mês, uma única vez, mesmo se compartilhada ou se seu papel na equipe for solicitante. Externos do cliente e prestadores ficam de fora. Meses fechados usam a contagem do fechamento.</TooltipContent></UiTooltip>
        </h3>
        <p className={cn("mt-1 font-ops-display text-2xl font-semibold tabular-nums", value !== null && resultTone(value))}>{value === null ? "Indisponível" : formatBRL(value)}</p>
        <p className="mt-1 text-xs text-muted-foreground">{value === null ? "Sem pessoas alocadas no período" : `${fmtBase} ${base === 1 ? "pessoa alocada" : "pessoas alocadas"} (média) · ${period}`}</p>
      </div>
      <ul className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        {groups.map((g) => { const b = performanceBase(months, g.id === NO_PERFORMANCE ? "none" : g.id); const v = resultPerHead(g.r.result, b);
          return <li key={g.id} className="flex items-center justify-between gap-3"><span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: g.color }} />{g.name} · {b.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</span><span className={cn("tabular-nums font-medium", v !== null && resultTone(v))}>{v === null ? "Indisponível" : formatBRL(v)}</span></li>; })}
      </ul>
    </div>
  </section>;
}

function RevenuePerHeadCard({ months, gross, net, groups, period }: { months?: AllocatedMonth[]; gross: number; net: number; groups: { id: string; name: string; color: string; r: { gross: number; netRevenue: number } }[]; period: string }) {
  if (!months) return null;
  const base = teamBase(months);
  const fb = (b: number) => b.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  const v = revenuePerHead(gross, net, base);
  const val = (x: number | null) => x === null ? "Indisponível" : formatBRL(x);
  const rows = [{ id: "op", name: "Operação total", color: "hsl(var(--foreground))", gross, net, base }, ...groups.map((g) => ({ id: g.id, name: g.name, color: g.color, gross: g.r.gross, net: g.r.netRevenue, base: performanceBase(months, g.id === NO_PERFORMANCE ? "none" : g.id) }))];
  return <section className="rounded-xl border bg-card p-4" aria-label="Receita por cabeça">
    <h3 className="flex items-center gap-1.5 text-sm font-semibold">Receita por cabeça
      <UiTooltip><TooltipTrigger aria-label="Metodologia da receita por cabeça"><Info className="size-3.5 text-muted-foreground" /></TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs">Receita bruta e receita líquida (bruta − deduções) do período ÷ média mensal de pessoas alocadas — a mesma base do resultado por cabeça. Cada pessoa interna alocada em projeto ativo conta uma vez. Meses fechados usam a contagem do fechamento.</TooltipContent></UiTooltip>
    </h3>
    <div className="mt-2 grid gap-4 sm:grid-cols-2">
      <div><p className="text-xs text-muted-foreground">Bruta por cabeça</p><p className="font-ops-display text-2xl font-semibold tabular-nums">{val(v.gross)}</p><p className="text-xs text-muted-foreground tabular-nums">{formatBRL(gross)} ÷ {fb(base)} pessoas (média) · {period}</p></div>
      <div><p className="text-xs text-muted-foreground">Líquida por cabeça</p><p className="font-ops-display text-2xl font-semibold tabular-nums">{val(v.net)}</p><p className="text-xs text-muted-foreground tabular-nums">{formatBRL(net)} ÷ {fb(base)} pessoas (média) · {period}</p></div>
    </div>
    <table className="mt-3 w-full text-xs"><thead><tr className="text-muted-foreground text-left"><th className="font-medium py-1">Recorte</th><th className="font-medium text-right">Pessoas</th><th className="font-medium text-right">Bruta/cabeça</th><th className="font-medium text-right">Líquida/cabeça</th></tr></thead>
      <tbody>{rows.map((r) => { const x = revenuePerHead(r.gross, r.net, r.base); return <tr key={r.id} className="border-t"><td className="py-1"><span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: r.color }} />{r.name}</span></td><td className="text-right tabular-nums">{fb(r.base)}</td><td className="text-right tabular-nums">{val(x.gross)}</td><td className="text-right tabular-nums">{val(x.net)}</td></tr>; })}</tbody></table>
  </section>;
}
