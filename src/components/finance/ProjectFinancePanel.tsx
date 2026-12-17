import { currentMonthSP } from "@/lib/finance/currentMonth";
import { useFinanceAccess } from "@/hooks/useFinance";
import { useCallback, useEffect, useRef, useState } from "react";
import { LineChart, Receipt, Clock, Tag, Wallet, GitCompareArrows, Target } from "lucide-react";
import { ProjectMarginTarget } from "./ProjectMarginTarget";
import { PlanVsActual } from "./PlanVsActual";
import { cn } from "@/lib/utils";
import { useCanManageFinance, useProjectBoards } from "@/hooks/useProjectFinance";
import { ProjectHoursCosts } from "./ProjectHoursCosts";
import { canRemoveFromProject } from "@/lib/finance/financePeople";
import { ProjectRevenue, useProjectBilling } from "./ProjectRevenue";
import { wholeProjectRange } from "@/lib/finance/revenueContract";
import { ProjectScenarioProposal } from "./ProjectScenarioProposal";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import type { Scenario } from "@/lib/finance/simulator";
import { ProjectFinanceSummary } from "./ProjectFinanceSummary";
import { ProjectDirectCosts } from "./ProjectDirectCosts";
import type { DirectCategory } from "@/lib/finance/directCosts";
import { useProjectProBono } from "@/hooks/useProBonoProjects";

const SECTIONS = [
  { v: "result", label: "Resultado", hint: "Lucro e margem do período", icon: LineChart },
  { v: "planVsActual", label: "Previsto × Realizado", hint: "Comparação por competência", icon: GitCompareArrows },
  { v: "revenue", label: "Faturamento", hint: "Contratos do projeto", icon: Receipt },
  { v: "direct", label: "Custos diretos", hint: "Tecnologia, terceiros, viagens e outros", icon: Wallet },
  { v: "hours", label: "Horas e custos", hint: "Horas contratadas × custo", icon: Clock },
  { v: "target", label: "Meta", hint: "Meta de margem em vigor", icon: Target },
  { v: "price", label: "Proposta simulada", hint: "Valores da simulação de origem", icon: Tag },
] as const;
type SectionId = (typeof SECTIONS)[number]["v"];

export function ProjectFinancePanel({ projectId, teamId, status, canManageProject }: { projectId: string; teamId: string | null; status?: string; canManageProject?: boolean }) {
  const competence = `${currentMonthSP()}-01`;
  const { data: canManage } = useCanManageFinance(teamId);
  const fin = useFinanceAccess(teamId);
  const { isError } = useProjectBoards(teamId);
  const { user } = useAuth();
  const proposal = useQuery({
    queryKey: ["project-source-scenario", projectId, user?.id],
    enabled: !!user,
    queryFn: async (): Promise<Scenario | null> => {
      const { data: p, error } = await supabase.from("projects").select("source_scenario_id").eq("id", projectId).maybeSingle();
      if (error) throw error;
      if (!p?.source_scenario_id) return null;
      const { data: s, error: e2 } = await supabase.from("finance_scenarios").select("*").eq("id", p.source_scenario_id).maybeSingle();
      if (e2) throw e2;
      if (!s) return null;
      const n = (k: keyof typeof s) => Number(s[k]);
      return { ...s, gross: n("gross"), tax_rate: n("tax_rate"), variable_rate: n("variable_rate"), margin_target: n("margin_target"), team_cost: n("team_cost"), planned_hours: n("planned_hours"), direct_expenses: n("direct_expenses"), shared_costs: n("shared_costs") } as Scenario;
    },
  });
  const proBono = useProjectProBono(projectId);
  const isProBono = !!proBono.data?.is_pro_bono;
  const sections = SECTIONS.filter((s) =>
    (s.v !== "price" || !!proposal.data) &&
    (!isProBono || !["planVsActual", "revenue", "target"].includes(s.v))
  );
  const [from, setFrom] = useState(competence.substring(0, 7));
  const [to, setTo] = useState(competence.substring(0, 7));
  const [active, setActive] = useState<SectionId>("result");
  // Projeto sazonal (valor global): o resultado abre no projeto inteiro, da assinatura à última parcela.
  const billing = useProjectBilling(projectId, !isProBono);
  const whole = billing && billing.model !== "monthly" ? wholeProjectRange(billing) : null;
  const [rangeTouched, setRangeTouched] = useState(false);
  useEffect(() => {
    if (billing?.model === "global" && whole && !rangeTouched && !isProBono) { setFrom(whole.from); setTo(whole.to); }
  }, [billing?.model, whole?.from, whole?.to, rangeTouched, isProBono]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!sections.some((s) => s.v === active)) setActive("result");
  }, [sections, active]);
  const [costFilter, setCostFilter] = useState<DirectCategory | null>(null);
  const [hoursFocus, setHoursFocus] = useState<{ month: string; at: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<Partial<Record<SectionId, HTMLElement | null>>>({});
  const jumping = useRef<number | null>(null);

  const computeActive = useCallback(() => {
    const root = scrollRef.current;
    if (!root) return;
    if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) {
      setActive(sections[sections.length - 1].v);
      return;
    }
    const top = root.getBoundingClientRect().top + 24;
    let current: SectionId = sections[0].v;
    for (const s of sections) {
      const el = sectionRefs.current[s.v];
      if (el && el.getBoundingClientRect().top <= top) current = s.v;
    }
    setActive(current);
  }, [sections]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const onScroll = () => { if (jumping.current === null) computeActive(); };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => root.removeEventListener("scroll", onScroll);
  }, [computeActive, isError]);

  const jumpTo = (id: SectionId) => {
    const root = scrollRef.current;
    const el = sectionRefs.current[id];
    if (!root || !el) return;
    setActive(id);
    const target = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 8;
    if (jumping.current) window.clearTimeout(jumping.current);
    jumping.current = window.setTimeout(() => { jumping.current = null; }, 700);
    root.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  };

  // Fill down to the bottom of the content card instead of a fixed guess, so nothing is cut off.
  const [scrollH, setScrollH] = useState<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const card = el.closest("main") as HTMLElement | null;
      const bottom = card ? card.getBoundingClientRect().bottom : window.innerHeight;
      const top = el.getBoundingClientRect().top + (card ? card.scrollTop : 0);
      setScrollH(Math.max(320, Math.floor(bottom - top - 24)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [isError]);

  if (isError) return null;

  return (
    <div className="grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <nav aria-label="Seções financeiras" className="flex w-full gap-1 overflow-x-auto lg:flex-col lg:self-start">
        {sections.map(({ v, label, hint, icon: Icon }) => {
          const on = active === v;
          return (
            <button key={v} type="button" onClick={() => jumpTo(v)} aria-current={on ? "true" : undefined}
              className={cn("group flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                on ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}>
              <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-md border bg-background", on && "border-primary/40 text-primary")}><Icon className="h-3.5 w-3.5" /></span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold leading-tight">{label}</span>
                <span className="hidden text-[11px] leading-tight text-muted-foreground lg:block">{isProBono && v === "result" ? "Investimento e custos do período" : hint}</span>
              </span>
            </button>
          );
        })}
      </nav>
      <div ref={scrollRef} className="scroll-on-hover min-w-0 space-y-10 overflow-y-auto pr-1 min-h-[20rem]" style={{ height: scrollH ? `${scrollH}px` : "calc(100dvh - 16rem)" }}>
        {sections.map(({ v, label, hint, icon: Icon }) => (
          <section key={v} ref={(el) => { sectionRefs.current[v] = el; }} aria-label={label} className="scroll-mt-2">
            <header className="mb-3 border-b pb-2">
              <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md border bg-muted/50 text-primary"><Icon className="h-3.5 w-3.5" /></span>
                {label}
              </h2>
              <p className="mt-1 pl-8 text-[11px] leading-tight text-muted-foreground">{isProBono && v === "result" ? "Investimento e custos do período" : hint}</p>
            </header>
            {v === "result" && <ProjectFinanceSummary canExport={fin.canAny("finance.export")} projectId={projectId} from={from} to={to} onRange={(f, t) => { setRangeTouched(true); setFrom(f); setTo(t); }}
              billing={isProBono ? null : billing} wholeRange={isProBono ? null : whole} onWholeProject={whole ? () => { setRangeTouched(true); setFrom(whole.from); setTo(whole.to); } : undefined}
              onCategory={(c) => { setCostFilter(c); jumpTo("direct"); }}
              onPeople={sections.some((x) => x.v === "hours") ? () => { setHoursFocus({ month: to, at: Date.now() }); jumpTo("hours"); } : undefined}
              onRevenue={sections.some((x) => x.v === "revenue") ? () => jumpTo("revenue") : undefined} />}
            {v === "direct" && <ProjectDirectCosts projectId={projectId} teamId={teamId} canManage={!!canManage} from={from} to={to} filter={costFilter} onFilter={setCostFilter} />}
            {v === "planVsActual" && <PlanVsActual teamId={teamId} projectId={projectId} from={from} to={to} />}
            {v === "revenue" && <ProjectRevenue projectId={projectId} teamId={teamId} canManage={!!canManage} />}
            {v === "hours" && <ProjectHoursCosts focus={hoursFocus} projectId={projectId} teamId={teamId} canExport={!!canManage} canRemove={canRemoveFromProject(status, !!canManageProject)} />}
            {v === "target" && <ProjectMarginTarget projectId={projectId} teamId={teamId} canEdit={!!canManage} readOnly />}
            {v === "price" && proposal.data && <ProjectScenarioProposal scenario={proposal.data} />}
          </section>
        ))}
      </div>
    </div>
  );
}
