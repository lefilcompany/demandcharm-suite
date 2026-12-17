import { currentMonthSP } from "@/lib/finance/currentMonth";
import { MonthRangeField } from "@/components/ops/MonthRangeField";
import { MarginIndicator } from "@/components/finance/MarginIndicator";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { OpsLabel } from "@/components/ops/OpsParts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Info } from "lucide-react";
import { AlertTriangle, RotateCw, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBRL, formatPct, resultTone } from "@/lib/finance/engine";
import { projectResult, type ProjectMonth } from "@/lib/finance/projectRollup";
import { fmtHours } from "@/lib/finance/timeSlices";
import type { DirectCategory } from "@/lib/finance/directCosts";
import { ProBonoBudgetCard } from "./ProBonoBudgetCard";
import { useProjectProBono } from "@/hooks/useProBonoProjects";
import { computeDre, resolveRateSource, revenueDeductions, type DreMonth, type RateRow } from "@/lib/finance/dre";
import { ADJ_LABEL, dreRows, dreCsv } from "@/lib/finance/dreExport";
import { ExportReportButton } from "@/components/finance/ExportReportButton";
import { downloadFinancePdf } from "@/lib/finance/pdfExport";
import { AllocGapBadge, AllocGapNotice } from "@/components/finance/AllocNotices";
import { AllocationBreakdown } from "@/components/finance/AllocationBreakdown";
import type { ProjectBilling } from "@/lib/finance/revenueContract";

export function useProjectFinanceOverview(projectId: string, month: string, toMonth: string = month) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-finance-overview", projectId, month, toMonth, user?.id],
    enabled: !!user && !!projectId,
    retry: (n, e: any) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_project_finance_overview", { _project_id: projectId, _from: `${month}-01`, _to: `${toMonth}-01` });
      if (error) throw error;
      return (data ?? []) as unknown as ProjectMonth[];
    },
  });
}

const brDay = (iso: string) => `${iso.substring(8, 10)}/${iso.substring(5, 7)}/${iso.substring(0, 4)}`;

/** Referência do faturamento acima do resultado: o sazonal mantém o valor global; o mensal, a referência do mês. */
function BillingReference({ billing, gross, whole, isWhole, onWholeProject }: { billing: ProjectBilling; gross: number | null; whole?: { from: string; to: string; truncated: boolean } | null; isWhole: boolean; onWholeProject?: () => void }) {
  if (!billing.model) return null;
  const seasonal = billing.model !== "monthly";
  return (
    <div role="note" aria-label="Referência do faturamento" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      {seasonal && (
        <span className="min-w-0">
          <span className="text-xs text-muted-foreground">Projeto sazonal · valor global do projeto </span>
          <b className="tabular-nums">{formatBRL(billing.globalTotal)}</b>
          {billing.signed && billing.delivery && <span className="text-xs text-muted-foreground"> · vigência de {brDay(billing.signed)} a {brDay(billing.delivery)}</span>}
        </span>
      )}
      {billing.model !== "global" && (
        <span className="min-w-0">
          <span className="text-xs text-muted-foreground">Contrato mensal · faturamento bruto mensal </span>
          <b className="tabular-nums">{formatBRL(billing.monthlyReference ?? 0)}</b>
          {billing.referenceMonth && <span className="text-xs text-muted-foreground"> · referência de {billing.referenceMonth.substring(5, 7)}/{billing.referenceMonth.substring(0, 4)}</span>}
        </span>
      )}
      {seasonal && whole && (isWhole
        ? <span className="ml-auto text-xs text-muted-foreground">Período: projeto inteiro{whole.truncated ? " (primeiros 25 meses)" : ""}</span>
        : (
          <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {gross != null && <span>No período escolhido entram <b className="tabular-nums text-foreground">{formatBRL(gross)}</b> em parcelas</span>}
            {onWholeProject && <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={onWholeProject}>Ver projeto inteiro</Button>}
          </span>))}
    </div>
  );
}

export function ProjectFinanceSummary({ projectId, from, to, onRange, onCategory, onPeople, onRevenue, canExport, billing, wholeRange, onWholeProject }: { projectId: string; from: string; to: string; onRange: (from: string, to: string) => void; onCategory?: (c: DirectCategory) => void; onPeople?: () => void; onRevenue?: () => void; canExport?: boolean; billing?: ProjectBilling | null; wholeRange?: { from: string; to: string; truncated: boolean } | null; onWholeProject?: () => void }) {
  const q = useProjectFinanceOverview(projectId, from, to);
  const { user } = useAuth();
  const rh = useRateHistory(projectId);
  const pb = useProjectProBono(projectId);
  const proBono = !!pb.data?.is_pro_bono;
  const info = useQuery({
    queryKey: ["project-export-info", projectId, user?.id],
    enabled: !!user && !!canExport,
    queryFn: async () => {
      const { data } = await supabase.from("projects").select("name, client:finance_clients(name), performance:team_performances(name)").eq("id", projectId).maybeSingle();
      return data as unknown as { name: string; client: { name: string } | null; performance: { name: string } | null } | null;
    },
  });
  if (q.isError && String((q.error as any)?.message).includes("FORBIDDEN"))
    return <p className="text-sm text-muted-foreground">Você ainda não tem acesso aos números deste projeto. O dono da equipe pode liberar em Configurações da equipe.</p>;
  const r = q.data && q.data.length ? projectResult(q.data, { proBono }) : null;
  const m0 = q.data?.[0];
  const single = from === to;
  const closedCount = (q.data ?? []).filter((m) => m.period_status !== "open").length;
  const ded = revenueDeductions(((q.data ?? []) as DreMonth[]).map((m) => ({
    ...m, source: rh.data ? resolveRateSource(m.competence, m.period_status !== "open", rh.data.team, Number(m.tax_rate)) : undefined,
  })));
  const dre = q.data && q.data.length ? computeDre(q.data as DreMonth[]) : null;
  const adjustments = (q.data ?? []).flatMap((m) => m.adjustments ?? []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium flex-1">{proBono ? "Investimento e custos do projeto" : "Resultado do projeto"}</h3>
        {closedCount > 0 && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Lock className="h-3 w-3" />{single ? (m0?.has_adjustments ? "Fechado + ajustes" : "Mês fechado") : `${closedCount} ${closedCount === 1 ? "mês fechado" : "meses fechados"}`}</span>}
        <MonthRangeField from={from} to={to} onChange={onRange} />
        {canExport && <ExportReportButton className="h-9" disabled={!q.data?.length || !r} onExport={(f) => {
          const months = (q.data ?? []) as DreMonth[];
          const csv = dreCsv(months, ded, r?.totals.hours ?? 0, { project: info.data?.name ?? "Projeto", client: info.data?.client?.name, performance: info.data?.performance?.name,
            from, to, generatedBy: (user?.user_metadata as any)?.full_name ?? user?.email, marginTarget: r?.totals.marginTarget ?? null, proBono });
          const base = `dre-${(info.data?.name ?? "projeto").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${from}-a-${to}`;
          if (f === "pdf") downloadFinancePdf(csv, `DRE · ${info.data?.name ?? "Projeto"} · ${from.substring(5)}/${from.substring(0, 4)} a ${to.substring(5)}/${to.substring(0, 4)}`, `${base}.pdf`);
          else { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); a.download = `${base}.csv`; a.click(); URL.revokeObjectURL(a.href); }
        }} />}
      </div>
      {billing && !proBono && <BillingReference billing={billing} gross={dre ? dre.values.gross : null} whole={wholeRange} isWhole={!!wholeRange && wholeRange.from === from && wholeRange.to === to} onWholeProject={onWholeProject} />}
      {r && pb.data?.is_pro_bono && <>
        <ProBonoBudgetCard info={pb.data} cost={r.totalCost} />
        <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">Sem faturamento comercial. O custo considera as pessoas alocadas e os custos diretos lançados; margem e meta não se aplicam.</p>
      </>}
      {q.isError ? (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4" />Não foi possível carregar o resultado.
          <Button variant="ghost" size="sm" className="h-7 ml-auto" onClick={() => q.refetch()}><RotateCw className="h-3.5 w-3.5 mr-1" />Tentar de novo</Button>
        </div>
      ) : !r || !m0 || !dre ? <Skeleton className="h-28 w-full rounded-xl" /> : (
        <section aria-label="Resultado do projeto" className="rounded-xl bg-ops-ink text-ops-ink-foreground shadow-xl overflow-hidden">
          {/* Mesmo "ledger" do Sumário do Painel Financeiro: resultado em destaque + entradas/saídas */}
          <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="px-5 py-5 sm:px-6 border-b lg:border-b-0 lg:border-r border-ops-ink-foreground/10 flex flex-col justify-center gap-4">
              <div>
                <div className="text-sm font-semibold uppercase tracking-wider text-ops-ink-foreground/80">Resultado gerencial</div>
                <div className={cn("mt-1 font-ops-display text-2xl sm:text-3xl xl:text-4xl font-semibold tabular-nums leading-tight break-words", resultTone(dre.values.managerialResult))}>
                  {formatBRL(dre.values.managerialResult)}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-ops-ink-foreground/80">
                  <span>Margem gerencial</span>
                  <span className={cn("font-ops-display text-xl font-semibold tabular-nums", resultTone(dre.values.managerialResult))}>{proBono ? "Não se aplica · pró-bono" : dre.managerialMargin == null ? "Indisponível" : formatPct(dre.managerialMargin)}</span>
                  {hint(proBono ? "Projeto pró-bono: sem receita comercial, então não há margem. Custos e horas continuam contando." : "Resultado gerencial ÷ receita líquida. Indisponível quando não há receita líquida.")}
                </div>
                <MarginIndicator className="mt-2 bg-background" result={dre.values.managerialResult} margin={dre.managerialMargin ?? null} target={r.totals.marginTarget} proBono={proBono} />
                <AllocGapBadge months={q.data ?? []} className="mt-2 text-xs" />
              </div>
              <div className="border-t border-ops-ink-foreground/10 pt-3">
                <OpsLabel>Resultado direto</OpsLabel>
                <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3">
                  <span className={cn("font-ops-display text-lg font-semibold tabular-nums", resultTone(dre.values.directResult))}>{formatBRL(dre.values.directResult)}</span>
                  <span className="text-sm text-ops-ink-foreground/70">margem direta {proBono ? "não se aplica" : dre.directMargin == null ? "indisponível" : formatPct(dre.directMargin)}</span>
                </div>
              </div>
            </div>
            <div className="px-4 py-3 sm:px-5">
              <OpsLabel>DRE gerencial</OpsLabel>
              <dl className="mt-1.5 text-sm">
                {dreRows(dre, ded, r.totals.hours, (q.data ?? []) as DreMonth[]).map((row) => (
                  <div key={row.l} className={cn("flex items-center gap-2 py-1",
                    row.total && "border-t border-ops-ink-foreground/15 mt-1 pt-1.5 font-semibold",
                    !row.total && row.v === 0 && !("margin" in row) && !row.valueText && "text-ops-ink-foreground/40")}>
                    <dt className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="w-4 shrink-0 text-ops-ink-foreground/50 tabular-nums">{row.sign}</span>
                      {row.cat && onCategory
                        ? <Button variant="link" onClick={() => { if (row.cat) onCategory(row.cat); }} className="h-auto p-0 text-inherit whitespace-normal text-left underline decoration-dotted underline-offset-2" aria-label={`Ver lançamentos de ${row.l}`}>{row.l}</Button>
                        : row.alloc ? <details className="min-w-0"><summary className="cursor-pointer">{row.l}</summary><AllocationBreakdown general={dre.generalBreakdown} performance={dre.performanceIndirect} details={dre.performanceDetails} />{row.note && <p className="mt-2 text-[11px] text-ops-ink-foreground/65">{row.note}</p>}</details>
                        : row.detail ? <details className="min-w-0"><summary className="cursor-pointer">{row.l}</summary><ul className="mt-1 space-y-1 text-xs text-ops-ink-foreground/70">
                            <li>Custos variáveis{dre.values.gross > 0 ? ` · ${formatPct(dre.values.variable / dre.values.gross)} da receita bruta` : ""}: {formatBRL(dre.values.variable)}</li>
                            {([{ label: "Viagens", category: "viagens", value: dre.values.travel }, { label: "Eventos", category: "eventos", value: dre.values.events }, { label: "Materiais", category: "materiais", value: dre.values.materials }, { label: "Demais despesas", category: "outros", value: dre.values.otherDirect }] as const).map((item) => <li key={item.category}>{onCategory ? <Button variant="link" className="h-auto p-0 text-xs text-inherit" onClick={() => onCategory(item.category)}>{item.label}</Button> : item.label}: {formatBRL(item.value)}</li>)}
                          </ul></details> : <span className="min-w-0 break-words">{row.l}{row.note && (
                            <span className="block text-[11px] font-normal leading-snug text-ops-ink-foreground/65">{row.note}
                              {row.people && onPeople && row.v !== 0 && !row.valueText && <> · <button type="button" onClick={onPeople} className="underline decoration-dotted underline-offset-2 hover:text-ops-ink-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">Ver cálculo por pessoa</button></>}
                            </span>)}</span>}{hint(row.h)}
                    </dt>
                    <dd className={cn("tabular-nums whitespace-nowrap text-right", "margin" in row && "max-w-[45%] whitespace-normal", row.total && resultTone(row.v))}>{"margin" in row ? (proBono ? "Não se aplica · pró-bono" : row.margin == null ? "Indisponível" : formatPct(row.margin)) : (row.restricted ? "Restrito" : row.valueText ? <span className={cn("font-normal", row.quiet ? "text-ops-ink-foreground/50" : "text-primary")}>{row.valueText}</span> : formatBRL(row.sign === "−" ? -row.v : row.v))}</dd>
                  </div>
                ))}
              </dl>
              {dre.undetailedMonths > 0 && <p className="mt-2 text-xs text-ops-ink-foreground/60">{dre.undetailedMonths} {dre.undetailedMonths === 1 ? "mês fechado antes" : "meses fechados antes"} do detalhamento: pessoal aparece todo como dedicado e despesas como outros custos diretos.</p>}
            </div>
          </div>
          {r.totals.hoursWithoutCost > 0 && (
            <p className="px-4 pb-3 text-xs text-primary">Custo incompleto: {fmtHours(r.totals.hoursWithoutCost)} de pessoas sem custo cadastrado no período.</p>
          )}
          {(q.data ?? []).every((m) => m.board_ids.length === 0) && <p className="px-4 pb-3 text-xs text-ops-ink-foreground/70">Nenhum quadro vinculado no período.</p>}
        </section>
      )}
      {!q.isError && <AllocGapNotice months={q.data ?? []} scope="project" onRevenue={proBono ? undefined : onRevenue} onPeople={onPeople} />}
      {ded.missing.length > 0 && (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/40 px-3 py-2 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Alíquota não definida para {ded.missing.map((m) => m.split("-").reverse().join("/")).join(", ")}. As deduções desses meses ficam zeradas até o gestor financeiro cadastrar a alíquota em Configurações Gerais.
        </p>
      )}
      {adjustments.length > 0 && (
        <div className="rounded-lg border text-sm">
          <p className="px-3 py-2 text-xs font-medium text-muted-foreground border-b">Ajustes depois do fechamento</p>
          <ul className="divide-y">
            {adjustments.map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2">
                <span className="font-medium">{a.board_name ?? "Quadro"}</span>
                <span className="text-muted-foreground">{ADJ_LABEL[a.target] ?? a.target}</span>
                <span className={cn("tabular-nums ml-auto", a.amount < 0 && "text-destructive")}>{formatBRL(Number(a.amount))}</span>
                <span className="basis-full text-xs text-muted-foreground">
                  {a.reason} · {a.author ?? "—"} · {a.created_at.substring(0, 10).split("-").reverse().join("/")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}


function useRateHistory(projectId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-rate-history", projectId, user?.id],
    enabled: !!user && !!projectId,
    queryFn: async () => {
      const { data: p, error } = await supabase.from("projects").select("team_id").eq("id", projectId).single();
      if (error) throw error;
      const team = await supabase.from("finance_team_defaults").select("valid_from, tax_rate").eq("team_id", p.team_id);
      if (team.error) throw team.error;
      return { team: (team.data ?? []) as RateRow[] };
    },
  });
}

const hint = (t: string) => (
  <Tooltip><TooltipTrigger asChild><button type="button" className="text-ops-ink-foreground/60 hover:text-ops-ink-foreground" aria-label="Explicação"><Info className="h-3 w-3" /></button></TooltipTrigger>
    <TooltipContent className="max-w-[18rem] whitespace-pre-line text-xs leading-snug">{t}</TooltipContent></Tooltip>
);


/** Team-wide financial values. Every project uses them — the project tab is read-only. */
export function ProjectFinanceSettings({ projectId }: { projectId: string; canManage?: boolean }) {
  const thisMonth = currentMonthSP();
  const team = useQuery({
    queryKey: ["project-finance-team", projectId],
    queryFn: async () => {
      const { data, error } = await supabase.from("projects").select("team_id").eq("id", projectId).single();
      if (error) throw error;
      return (data?.team_id ?? null) as string | null;
    },
  });
  const def = useQuery({
    queryKey: ["finance-team-defaults", team.data],
    enabled: !!team.data,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_team_defaults")
        .select("valid_from, tax_rate, variable_rate, margin_target, allocation_pct")
        .eq("team_id", team.data!).order("valid_from", { ascending: false }).limit(1);
      if (error) throw error;
      return (data?.[0] ?? null) as { valid_from: string; tax_rate: number; variable_rate: number; margin_target: number; allocation_pct: number } | null;
    },
  });

  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Estes valores são gerais da equipe e valem para todos os projetos. Não é preciso configurar nada aqui.
      </p>
      {def.isError ? (
        <p className="text-sm text-muted-foreground">Não foi possível carregar os valores da equipe.</p>
      ) : !def.data ? (
        <p className="text-sm text-muted-foreground">A equipe ainda não definiu esses valores.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {[
            { k: "Impostos (NF)", v: formatPct(Number(def.data.tax_rate)) },
            { k: "Custos variáveis", v: formatPct(Number(def.data.variable_rate)) },
            { k: "Meta de margem", v: formatPct(Number(def.data.margin_target)) },
            { k: "Rateio", v: formatPct(Number(def.data.allocation_pct)) },
          ].map((x) => (
            <li key={x.k} className="flex items-center justify-between px-3 py-2">
              <span className="text-muted-foreground">{x.k}</span>
              <span className="tabular-nums font-medium">{x.v}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">Em vigor desde {thisMonth.split("-").reverse().join("/")}. Para mudar, use Custos da equipe na Gestão Financeira.</p>
    </div>
  );
}
