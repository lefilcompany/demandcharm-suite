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
import { computeDre, otherDirectCosts, resolveRateSource, revenueDeductions, type Dre, type DreMonth, type Deductions, type RateRow } from "@/lib/finance/dre";

type DreRow = { l: string; v: number; h: string; sign: "+" | "−" | "="; total?: boolean; cat?: DirectCategory; margin?: number | null; detail?: boolean };
function dreRows(d: Dre, ded: Deductions, hours: number, months: DreMonth[]): DreRow[] {
  const x = d.values;
  const contracts = months.reduce((a, m) => a + (Number(m.gross) > 0 ? 1 : 0), 0);
  const active = months.length ? Number(months[months.length - 1].active_projects ?? 0) : 0;
  return [
    { l: "Receita bruta", v: x.gross, sign: "+", h: `Contratos do projeto distribuídos por mês (${contracts} ${contracts === 1 ? "mês com receita" : "meses com receita"}).` },
    { l: `Deduções sobre a receita · ${ded.weightedRate == null ? "—" : formatPct(ded.weightedRate)}${ded.distinctRates > 1 ? " (média)" : ""}`, v: x.tax, sign: "−", h: deductionHint(ded) },
    { l: "Receita líquida", v: x.net, sign: "=", total: true, h: "Receita bruta menos deduções." },
    { l: `Pessoal dedicado · ${d.peopleDedicated} ${d.peopleDedicated === 1 ? "pessoa" : "pessoas"}`, v: x.staffDedicated, sign: "−", h: "Custo mensal de quem está alocado só neste projeto." },
    { l: `Pessoal compartilhado · ${d.peopleShared} ${d.peopleShared === 1 ? "pessoa" : "pessoas"}`, v: x.staffShared, sign: "−", h: `Parcela de quem atua em vários projetos (custo dividido igualmente entre eles). Total de ${fmtHours(hours)} contratadas.` },
    { l: "Tecnologia", v: x.tech, sign: "−", cat: "tecnologia", h: "APIs, infraestrutura e licenças. Desenvolvimento da equipe já está no pessoal." },
    { l: "Terceiros", v: x.third, sign: "−", cat: "terceiros", h: "Fornecedores externos contratados para o projeto." },
    { l: "Outros custos diretos", v: otherDirectCosts(d), sign: "−", detail: true, h: "Custos variáveis, viagens, eventos, materiais e demais despesas diretas. Pessoal, tecnologia e terceiros não entram novamente." },
    { l: "Resultado direto", v: x.directResult, sign: "=", total: true, h: "Receita líquida menos os custos diretos." },
    { l: "Margem direta", v: 0, sign: "=", margin: d.directMargin, h: "Resultado direto dividido pela receita líquida. Indisponível quando a receita líquida é zero ou negativa." },
    { l: "Rateio indireto", v: x.indirect, sign: "−", h: `Custos fixos, operacionais e administrativos da equipe divididos entre ${active || "os"} projetos ativos.` },
    { l: "Resultado gerencial", v: x.managerialResult, sign: "=", total: true, h: "Resultado direto menos o rateio indireto." },
    { l: "Margem gerencial", v: 0, sign: "=", margin: d.managerialMargin, h: "Resultado gerencial dividido pela receita líquida. Indisponível quando a receita líquida é zero ou negativa." },
  ];
}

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

export function ProjectFinanceSummary({ projectId, from, to, onRange, onCategory }: { projectId: string; from: string; to: string; onRange: (from: string, to: string) => void; onCategory?: (c: DirectCategory) => void }) {
  const q = useProjectFinanceOverview(projectId, from, to);
  if (q.isError && String((q.error as any)?.message).includes("FORBIDDEN"))
    return <p className="text-sm text-muted-foreground">Você ainda não tem acesso aos números deste projeto. O dono da equipe pode liberar em Configurações da equipe.</p>;
  const r = q.data && q.data.length ? projectResult(q.data) : null;
  const m0 = q.data?.[0];
  const single = from === to;
  const closedCount = (q.data ?? []).filter((m) => m.period_status !== "open").length;
  const rh = useRateHistory(projectId);
  const pb = useProjectProBono(projectId);
  const proBono = !!pb.data?.is_pro_bono;
  const ded = revenueDeductions(((q.data ?? []) as DreMonth[]).map((m) => ({
    ...m, source: rh.data ? resolveRateSource(m.competence, m.period_status !== "open", rh.data.preset, rh.data.team) : undefined,
  })));
  const dre = q.data && q.data.length ? computeDre(q.data as DreMonth[]) : null;
  const adjustments = (q.data ?? []).flatMap((m) => m.adjustments ?? []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium flex-1">Resultado do projeto</h3>
        {closedCount > 0 && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Lock className="h-3 w-3" />{single ? (m0?.has_adjustments ? "Fechado + ajustes" : "Mês fechado") : `${closedCount} ${closedCount === 1 ? "mês fechado" : "meses fechados"}`}</span>}
        <MonthRangeField from={from} to={to} onChange={onRange} />
      </div>
      {r && pb.data?.is_pro_bono && <ProBonoBudgetCard info={pb.data} cost={r.totalCost} />}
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
                    !row.total && row.v === 0 && !("margin" in row) && "text-ops-ink-foreground/40")}>
                    <dt className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span className="w-4 shrink-0 text-ops-ink-foreground/50 tabular-nums">{row.sign}</span>
                      {row.cat && onCategory
                        ? <Button variant="link" onClick={() => { if (row.cat) onCategory(row.cat); }} className="h-auto p-0 text-inherit whitespace-normal text-left underline decoration-dotted underline-offset-2" aria-label={`Ver lançamentos de ${row.l}`}>{row.l}</Button>
                        : row.detail ? <details className="min-w-0"><summary className="cursor-pointer">{row.l}</summary><ul className="mt-1 space-y-1 text-xs text-ops-ink-foreground/70">
                            <li>Custos variáveis{dre.values.gross > 0 ? ` · ${formatPct(dre.values.variable / dre.values.gross)} da receita bruta` : ""}: {formatBRL(dre.values.variable)}</li>
                            {([{ label: "Viagens", category: "viagens", value: dre.values.travel }, { label: "Eventos", category: "eventos", value: dre.values.events }, { label: "Materiais", category: "materiais", value: dre.values.materials }, { label: "Demais despesas", category: "outros", value: dre.values.otherDirect }] as const).map((item) => <li key={item.category}>{onCategory ? <Button variant="link" className="h-auto p-0 text-xs text-inherit" onClick={() => onCategory(item.category)}>{item.label}</Button> : item.label}: {formatBRL(item.value)}</li>)}
                          </ul></details> : <span className="break-words">{row.l}</span>}{hint(row.h)}
                    </dt>
                    <dd className={cn("tabular-nums whitespace-nowrap text-right", "margin" in row && "max-w-[45%] whitespace-normal", row.total && resultTone(row.v))}>{"margin" in row ? (proBono ? "Não se aplica · pró-bono" : row.margin == null ? "Indisponível" : formatPct(row.margin)) : formatBRL(row.sign === "−" ? -row.v : row.v)}</dd>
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

const SRC_LABEL = (k: string, since: string | null) =>
  k === "closed" ? "alíquota do fechamento" : k === "missing" ? "sem alíquota definida"
  : `${k === "preset" ? "perfil do projeto" : "valores da equipe"}${since ? ` desde ${since.split("-").reverse().join("/")}` : ""}`;
function deductionHint(d: Deductions): string {
  const lines = d.months.filter((m) => m.gross > 0).map((m) =>
    `${m.competence.split("-").reverse().join("/")}: ${m.rate == null ? "—" : formatPct(m.rate)} (${SRC_LABEL(m.source.kind, m.source.since)}) → ${formatBRL(m.tax)}`);
  return `Receita bruta × alíquota gerencial vigente em cada mês. Tributos sobre o lucro não entram aqui.${d.distinctRates > 1 ? " Alíquotas diferentes no período: a % mostrada é a média ponderada." : ""}\n${lines.join("\n")}`;
}

function useRateHistory(projectId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-rate-history", projectId, user?.id],
    enabled: !!user && !!projectId,
    queryFn: async () => {
      const { data: p, error } = await supabase.from("projects").select("team_id, finance_preset_id").eq("id", projectId).single();
      if (error) throw error;
      const [team, preset] = await Promise.all([
        supabase.from("finance_team_defaults").select("valid_from, tax_rate").eq("team_id", p.team_id),
        p.finance_preset_id ? supabase.from("finance_project_settings").select("valid_from, tax_rate").eq("project_id", projectId) : Promise.resolve({ data: null, error: null }),
      ]);
      if (team.error) throw team.error;
      return { team: (team.data ?? []) as RateRow[], preset: (preset.data ?? null) as RateRow[] | null };
    },
  });
}

const hint = (t: string) => (
  <Tooltip><TooltipTrigger asChild><button type="button" className="text-ops-ink-foreground/60 hover:text-ops-ink-foreground" aria-label="Explicação"><Info className="h-3 w-3" /></button></TooltipTrigger>
    <TooltipContent className="max-w-[18rem] whitespace-pre-line text-xs leading-snug">{t}</TooltipContent></Tooltip>
);

const ADJ_LABEL: Record<string, string> = {
  gross: "Faturamento", tax: "Impostos", direct_expenses: "Despesas diretas", allocated_expenses: "Rateios", team_cost: "Custo de pessoal",
};

/** Team-wide financial values. Every project uses them — the project tab is read-only. */
export function ProjectFinanceSettings({ projectId }: { projectId: string; canManage?: boolean }) {
  const thisMonth = new Date().toISOString().substring(0, 7);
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
