import { currentMonthSP } from "@/lib/finance/currentMonth";
import type { ReactNode } from "react";
import { CurrencyInput } from "@/components/ui/currency-input";
import { downloadFinancePdf } from "@/lib/finance/pdfExport";
import { MonthField } from "@/components/ops/MonthField";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import { Calculator, Check, FolderOpen, FolderPlus, Plus, RefreshCw, Save, Trash2, Users, Sparkles } from "lucide-react";
import { ExportReportButton } from "@/components/finance/ExportReportButton";
import { supabase } from "@/integrations/supabase/client";
import { useFinancePeople, type FinancePermission } from "@/hooks/useFinance";
import { useFinanceScenarios } from "@/hooks/useFinanceScenarios";
import { useFinancePresets } from "@/hooks/useFinancePresets";
import { useTeamDefaults } from "@/hooks/useTeamDefaults";
import { DEFAULT_MARGIN_TARGET, DEFAULT_TAX_RATE, costPerHour, formatBRL, formatPct, resultTone } from "@/lib/finance/engine";
import { useContractTypes } from "./ContractTypesPanel";
import { useFinanceClients } from "@/hooks/useFinanceClients";
import { suggestScenarioTarget } from "@/lib/finance/marginTarget";
import { INFEASIBLE_LABEL, MAX_COMPARISON, discountEffect, infeasibleReason, scenarioCsv, simulatePricing, suggestIndirectShare, toggleComparison, type TeamCostRow, validScenario, type Scenario, type ScenarioInputs } from "@/lib/finance/simulator";
import { MarginRuler } from "./MarginRuler";
import { OpsLabel } from "@/components/ops/OpsParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type Draft = ScenarioInputs & { name: string; client_label: string; board_id: string; competence: string; contract_type_id?: string | null; client_id?: string | null };
type PersonPlan = { userId: string; hours: number; rate: number };
type Props = { teamId: string; boards: { id: string; name: string }[]; can: (p: FinancePermission, boardId?: string) => boolean; isLoading: boolean };

const blank = (boardId: string): Draft => ({ name: "", client_label: "", board_id: boardId, competence: currentMonthSP() + "-01", gross: 0, tax_rate: DEFAULT_TAX_RATE, variable_rate: 0, margin_target: DEFAULT_MARGIN_TARGET, team_cost: 0, planned_hours: 0, direct_expenses: 0, direct_tech: 0, direct_third: 0, direct_other: 0, discount_pct: 0, shared_costs: 0 });

function Numeric({ label, value, onChange, percent = false, max }: { label: string; value: number; onChange: (v: number) => void; percent?: boolean; max?: number }) {
  if (!percent && label.includes("R$")) return <label className="block min-w-0 space-y-1.5"><span className="text-xs text-muted-foreground">{label}</span>
    <CurrencyInput aria-label={label} value={value} onValueChange={(v) => onChange(v === "" ? 0 : Number(v))} className="h-9" /></label>;
  return <label className="block min-w-0 space-y-1.5"><span className="text-xs text-muted-foreground">{label}</span>
    <Input aria-label={label} type="number" inputMode="decimal" min={0} max={max ?? (percent ? 100 : undefined)} step={percent ? "0.1" : "0.01"} value={Number.isFinite(value) ? Number((value * (percent ? 100 : 1)).toFixed(6)) : ""} onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value) / (percent ? 100 : 1))} className="h-9 tabular-nums" />
  </label>;
}

function Step({ n, title, hint, total, totalLabel, children, action }: { n: number; title: string; hint: string; total?: string; totalLabel?: string; children: ReactNode; action?: ReactNode }) {
  return <section className="rounded-xl border bg-card p-4 space-y-4">
    <header className="flex flex-wrap items-start gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary tabular-nums">{n}</span>
      <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold leading-7">{title}</h3><p className="text-xs text-muted-foreground">{hint}</p></div>
      {action}
      {total && <div className="text-right"><div className="text-[11px] uppercase tracking-wide text-muted-foreground">{totalLabel}</div><div className="text-sm font-semibold tabular-nums">{total}</div></div>}
    </header>
    {children}
  </section>;
}

export function PricingSimulator({ teamId, boards, can, isLoading }: Props) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const createProject = async (s: Scenario) => {
    if (!user || busy) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.from("projects").insert({ name: s.client_label?.trim() || s.name, team_id: teamId, created_by: user.id, source_scenario_id: s.id } as never).select("id").single();
      if (error) throw error;
      const ct = (s as Scenario & { contract_type_id?: string | null }).contract_type_id;
      if (ct) await supabase.rpc("set_project_contract_type", { _project_id: (data as { id: string }).id, _contract_type_id: ct }); // never blocks creation
      const cl = (s as Scenario & { client_id?: string | null }).client_id;
      if (cl) await supabase.rpc("set_project_client", { _project_id: (data as { id: string }).id, _client_id: cl }); // never blocks creation
      toast({ title: "Projeto criado a partir da simulação", description: "O projeto começa vazio; a proposta simulada fica no financeiro dele." });
      navigate(`/app/projects/${(data as { id: string }).id}/finance`);
    } catch { fail("Não foi possível criar o projeto"); }
    finally { setBusy(false); }
  };
  const scenarios = useFinanceScenarios(teamId, true);
  // O cenário continua vinculado a um quadro no banco (é o que autoriza salvar/exportar),
  // mas isso é interno: a simulação não pede que a pessoa escolha um quadro.
  const defaultBoardId = boards.find((b) => can("finance.manage_revenue", b.id))?.id ?? boards[0]?.id ?? "";
  const [draft, setDraft] = useState<Draft>(() => blank(defaultBoardId));
  const [editing, setEditing] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<Scenario | null>(null);
  const [busy, setBusy] = useState(false);
  const [person, setPerson] = useState("");
  const [personHours, setPersonHours] = useState(0);
  const [personPlans, setPersonPlans] = useState<PersonPlan[]>([]);
  const [costMode, setCostMode] = useState(false);
  const presets = useFinancePresets(teamId);
  const [presetId, setPresetId] = useState("");
  const teamDefaults = useTeamDefaults(teamId);
  const ratesTouched = useRef(false);
  const sharedTouched = useRef(false);
  const [sharedSuggested, setSharedSuggested] = useState(false);
  const applyPreset = (id: string) => {
    ratesTouched.current = true;
    const pr = presets.data?.find((x) => x.id === id);
    setPresetId(id);
    // contract type beats copied preset (same precedence as projects)
    if (pr) setDraft((d) => ({ ...d, tax_rate: Number(pr.tax_rate), variable_rate: Number(pr.variable_rate), margin_target: typeSuggestion?.suggested ? d.margin_target : Number(pr.margin_target) }));
  };
  const contractTypes = useContractTypes(teamId);
  const clients = useFinanceClients(teamId);
  const targetTouched = useRef(false);
  const selectedType = contractTypes.data?.find((t) => t.id === draft.contract_type_id) ?? null;
  const typeSuggestion = selectedType ? suggestScenarioTarget(selectedType.targets, draft.competence, draft.margin_target) : null;
  useEffect(() => {
    if (!typeSuggestion?.suggested || targetTouched.current) return;
    setDraft((d) => (d.margin_target === typeSuggestion.target ? d : { ...d, margin_target: typeSuggestion.target }));
  }, [typeSuggestion?.target, typeSuggestion?.suggested]);
  const boardId = draft.board_id || defaultBoardId;
  // Valores padrão da equipe em vigor na competência (mesma fonte de _finance_team_rates).
  const inForce = useMemo(() => (teamDefaults.data ?? []).find((r) => r.valid_from.substring(0, 10) <= draft.competence.substring(0, 10)) ?? null, [teamDefaults.data, draft.competence]);
  const maxDiscount = Number(inForce?.max_discount ?? 0);
  useEffect(() => {
    if (editing || ratesTouched.current || !inForce) return;
    setDraft((d) => ({ ...d, tax_rate: Number(inForce.tax_rate), variable_rate: Number(inForce.variable_rate), margin_target: Number(inForce.margin_target) }));
  }, [inForce, editing]);
  const indirectBase = useQuery({
    queryKey: ["sim-indirect-base", teamId, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async () => {
      const [costs, projects] = await Promise.all([
        supabase.from("finance_team_costs" as any).select("cost_type, monthly_amount, valid_from").eq("team_id", teamId),
        supabase.from("projects").select("id", { count: "exact", head: true }).eq("team_id", teamId).eq("status", "active").eq("is_pro_bono", false),
      ]);
      if (costs.error) throw costs.error;
      if (projects.error) throw projects.error;
      return { rows: (costs.data ?? []) as unknown as TeamCostRow[], active: projects.count ?? 0 };
    },
  });
  const suggestedShared = indirectBase.data ? suggestIndirectShare(indirectBase.data.rows, draft.competence, indirectBase.data.active) : null;
  useEffect(() => {
    if (editing || sharedTouched.current || suggestedShared === null) return;
    setDraft((d) => ({ ...d, shared_costs: suggestedShared }));
    setSharedSuggested(true);
  }, [suggestedShared, editing]);
  const canCosts = can("finance.view_employee_costs");
  const people = useFinancePeople(teamId, draft.competence, draft.competence, canCosts);
  const availablePeople = useMemo(() => {
    const map = new Map<string, { id: string; name: string; rate: number }>();
    for (const p of people.data ?? []) {
      if (!p.user_id || p.monthly_cost === null || p.productive_hours === null) continue;
      const rate = costPerHour(p.monthly_cost, p.productive_hours);
      if (rate !== null) map.set(p.user_id, { id: p.user_id, name: p.full_name ?? "Colaborador", rate });
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [people.data]);
  const boardMembers = useQuery({
    queryKey: ["sim-board-members", boardId],
    enabled: !!boardId && canCosts,
    queryFn: async () => {
      const { data, error } = await supabase.from("board_members").select("user_id").eq("board_id", boardId);
      if (error) throw error;
      return (data ?? []).map((r) => r.user_id as string);
    },
  });
  // Pessoas do quadro com custo e horas produtivas lançados na competência.
  const autoPlans = useMemo(() => {
    const ids = new Set(boardMembers.data ?? []);
    const seen = new Set<string>();
    const out: (PersonPlan & { name: string; monthly: number })[] = [];
    for (const p of people.data ?? []) {
      if (!p.user_id || !ids.has(p.user_id) || seen.has(p.user_id) || p.monthly_cost === null || !p.productive_hours) continue;
      const rate = costPerHour(p.monthly_cost, p.productive_hours);
      if (rate === null) continue;
      seen.add(p.user_id);
      out.push({ userId: p.user_id, hours: p.productive_hours, rate, name: p.full_name ?? "Colaborador", monthly: p.monthly_cost });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [boardMembers.data, people.data]);
  const [autoFilled, setAutoFilled] = useState(false);
  const manualRef = useRef(false);
  const autoKey = `${boardId}|${draft.competence}`;
  useEffect(() => { manualRef.current = false; }, [autoKey]);
  useEffect(() => {
    if (editing || manualRef.current || !boardMembers.isSuccess || !people.isSuccess) return;
    if (!autoPlans.length) { if (autoFilled) { setAutoFilled(false); setPersonPlans([]); setDraft((d) => ({ ...d, team_cost: 0, planned_hours: 0 })); } return; }
    setPersonPlans(autoPlans.map(({ userId, hours, rate }) => ({ userId, hours, rate })));
    setDraft((d) => ({ ...d, team_cost: autoPlans.reduce((s, p) => s + p.hours * p.rate, 0), planned_hours: autoPlans.reduce((s, p) => Math.max(s, p.hours), 0) }));
    setAutoFilled(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoKey, autoPlans, editing, boardMembers.isSuccess, people.isSuccess]);
  const markManual = () => { manualRef.current = true; setAutoFilled(false); };
  const result = simulatePricing(draft, maxDiscount);
  const infeasible = infeasibleReason(draft);
  const effect = discountEffect(draft);
  const valid = validScenario(draft);
  const canSave = !!boardId && boards.some((b) => b.id === boardId) && can("finance.manage_revenue", boardId);
  const compared = (scenarios.data ?? []).filter((s) => selected.includes(s.id));
  const canExport = compared.length > 0 && compared.every((s) => can("finance.export", s.board_id));
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((s) => ({ ...s, [key]: value }));
  const fail = (message: string) => toast({ title: message, description: "Confira sua conexão e suas permissões e tente novamente.", variant: "destructive" });

  const save = async () => {
    if (!canSave || !valid || !draft.name.trim() || busy) return;
    setBusy(true);
    try {
      const payload = { ...draft, direct_expenses: draft.direct_tech + draft.direct_third + draft.direct_other, name: draft.name.trim(), board_id: boardId, team_id: teamId };
      const response = editing
        ? await supabase.from("finance_scenarios").update(payload).eq("id", editing).eq("team_id", teamId).select("id").single()
        : await supabase.from("finance_scenarios").insert(payload).select("id").single();
      if (response.error) throw response.error;
      setEditing(response.data.id);
      await scenarios.refetch();
      toast({ title: "Cenário salvo", description: "Os lançamentos reais não foram alterados." });
    } catch { fail("Não foi possível salvar o cenário"); }
    finally { setBusy(false); }
  };

  const open = (s: Scenario) => {
    setDraft({ name: s.name, client_label: s.client_label, board_id: s.board_id, competence: s.competence.substring(0, 10), gross: s.gross,
      tax_rate: s.tax_rate, variable_rate: s.variable_rate, margin_target: s.margin_target, team_cost: s.team_cost,
      planned_hours: s.planned_hours, direct_expenses: s.direct_expenses, shared_costs: s.shared_costs, discount_pct: Number(s.discount_pct ?? 0),
      direct_tech: Number(s.direct_tech ?? 0), direct_third: Number(s.direct_third ?? 0), contract_type_id: (s as Scenario & { contract_type_id?: string | null }).contract_type_id ?? null, client_id: (s as Scenario & { client_id?: string | null }).client_id ?? null,
      direct_other: Number(s.direct_tech ?? 0) + Number(s.direct_third ?? 0) + Number(s.direct_other ?? 0) > 0 ? Number(s.direct_other ?? 0) : Number(s.direct_expenses ?? 0) });
    setSharedSuggested(false);
    targetTouched.current = true; setEditing(s.id); setPersonPlans([]); setCostMode(false); setAutoFilled(false);
  };
  const reset = () => { manualRef.current = false; ratesTouched.current = false; sharedTouched.current = false; setAutoFilled(false); setDraft(blank(defaultBoardId)); targetTouched.current = false; setPresetId(""); setEditing(null); setPersonPlans([]); setCostMode(false); };
  const remove = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("finance_scenarios").delete().eq("id", deleting.id).eq("team_id", teamId).select("id").single();
      if (error) throw error;
      if (editing === deleting.id) reset();
      setSelected((ids) => ids.filter((id) => id !== deleting.id));
      setDeleting(null); await scenarios.refetch(); toast({ title: "Cenário excluído" });
    } catch { fail("Não foi possível excluir o cenário"); }
    finally { setBusy(false); }
  };
  const exportSelected = async (format: "csv" | "pdf" = "csv") => {
    if (!canExport || busy) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("export_finance_scenarios", { _team_id: teamId, _ids: compared.map((s) => s.id) });
      if (error) throw error;
      const saved = data as unknown as (Scenario & { board_name: string })[];
      if (format === "pdf") { downloadFinancePdf(scenarioCsv(saved), "Cenários de precificação", "cenarios-precificacao.pdf"); return; }
      const url = URL.createObjectURL(new Blob([scenarioCsv(saved)], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a"); a.href = url; a.download = "cenarios-precificacao.csv"; a.click(); URL.revokeObjectURL(url);
    } catch { fail("Não foi possível exportar os cenários"); }
    finally { setBusy(false); }
  };
  const applyPlans = (plans: PersonPlan[]) => {
    markManual();
    setPersonPlans(plans);
    setDraft((d) => ({ ...d, team_cost: plans.reduce((sum, p) => sum + p.hours * p.rate, 0), planned_hours: plans.reduce((m, p) => Math.max(m, p.hours), 0) }));
  };

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (!boards.length) return <p className="py-8 text-center text-sm text-muted-foreground">Nenhum quadro autorizado para simulação.</p>;

  return <div className="space-y-6">
    <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(280px,2fr)]">
      <form className="min-w-0 space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="flex items-center justify-between border-b pb-3 gap-2"><div className="flex items-center gap-2"><Calculator className="h-4 w-4 text-primary" /><h2 className="font-medium">{editing ? "Cenário salvo" : "Nova simulação"}</h2></div>
          <Button type="button" variant="ghost" size="sm" onClick={reset}><Plus className="mr-1.5 h-4 w-4" />Novo</Button></div>
        <div className="grid gap-3 sm:grid-cols-3 rounded-xl border bg-muted/30 p-4">
          <label className="space-y-1.5 text-xs text-muted-foreground">Nome do cenário<Input aria-label="Nome do cenário" value={draft.name} maxLength={160} required onChange={(e) => update("name", e.target.value)} className="h-9" /></label>
          <label className="space-y-1.5 text-xs text-muted-foreground">Cliente / proposta<Input aria-label="Cliente / proposta" value={draft.client_label} maxLength={160} onChange={(e) => update("client_label", e.target.value)} className="h-9" /></label>
          {(clients.data?.filter((c) => c.is_active || c.id === draft.client_id).length ?? 0) > 0 && (
            <div className="space-y-1.5"><span className="text-xs text-muted-foreground">Cliente cadastrado</span>
              <Select value={draft.client_id ?? "none"} onValueChange={(v) => update("client_id", v === "none" ? null : v)}>
                <SelectTrigger aria-label="Cliente cadastrado" className="h-9"><SelectValue placeholder="Sem cliente" /></SelectTrigger>
                <SelectContent><SelectItem value="none">Sem cliente</SelectItem>{clients.data!.filter((c) => c.is_active || c.id === draft.client_id).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>
            </div>
          )}
          <label className="space-y-1.5 text-xs text-muted-foreground">Competência<MonthField aria-label="Competência do cenário" value={draft.competence.substring(0, 7)} onChange={(v) => { update("competence", `${v}-01`); setPerson(""); }} /></label>
        </div>
        <Step n={1} title="Receita e meta" hint="Quanto você pretende cobrar e qual margem quer alcançar." totalLabel="Receita líquida" total={valid ? formatBRL(result.netRevenue) : "—"}><div className="grid gap-3 sm:grid-cols-2">
          {(presets.data?.length ?? 0) > 0 && (
            <div className="space-y-1.5 sm:col-span-2"><span className="text-xs text-muted-foreground">Perfil de configuração</span>
              <Select value={presetId} onValueChange={applyPreset}><SelectTrigger aria-label="Perfil de configuração" className="h-9"><SelectValue placeholder="Aplicar impostos, custos e meta de um perfil" /></SelectTrigger>
                <SelectContent>{presets.data!.map((pr) => <SelectItem key={pr.id} value={pr.id}>{pr.name}{pr.is_default ? " · padrão" : ""} — impostos {formatPct(Number(pr.tax_rate))}, meta {formatPct(Number(pr.margin_target))}</SelectItem>)}</SelectContent></Select>
            </div>
          )}
          {(contractTypes.data?.filter((t) => t.active).length ?? 0) > 0 && (
            <div className="space-y-1.5 sm:col-span-2"><span className="text-xs text-muted-foreground">Tipo de contrato</span>
              <Select value={draft.contract_type_id ?? "none"} onValueChange={(v) => { targetTouched.current = false; ratesTouched.current = true; update("contract_type_id", v === "none" ? null : v); }}>
                <SelectTrigger aria-label="Tipo de contrato" className="h-9"><SelectValue placeholder="Sem tipo" /></SelectTrigger>
                <SelectContent><SelectItem value="none">Sem tipo</SelectItem>{contractTypes.data!.filter((t) => t.active).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent></Select>
              {selectedType && <p className="text-xs text-muted-foreground">{typeSuggestion?.suggested ? <>Meta sugerida pelo tipo: {selectedType.name} ({formatPct(typeSuggestion.target)}). Você pode editar.</> : "Sem meta vigente para este tipo nesta competência."}</p>}
            </div>
          )}
          <Numeric label="Preço de tabela (R$)" value={draft.gross} onChange={(v) => update("gross", v)} />
          <Numeric label="Desconto (%)" percent max={99} value={draft.discount_pct} onChange={(v) => update("discount_pct", Math.min(Math.max(v, 0), 0.99))} />
          <Numeric label="Impostos estimados (%)" percent value={draft.tax_rate} onChange={(v) => { ratesTouched.current = true; update("tax_rate", v); }} />
          <Numeric label="Custos variáveis sobre receita (%)" percent value={draft.variable_rate} onChange={(v) => { ratesTouched.current = true; update("variable_rate", v); }} />
          <Numeric label="Meta de margem (%)" percent value={draft.margin_target} onChange={(v) => { ratesTouched.current = true; targetTouched.current = true; update("margin_target", v); }} />
          <p className="self-end pb-2 text-xs text-muted-foreground">{inForce ? <>Padrões da equipe em vigor · desconto máximo {formatPct(maxDiscount)}</> : "Sem padrões da equipe cadastrados para este mês."}</p>
        </div></Step>
        <Step n={2} title="Equipe" hint="Horas e custo das pessoas que vão trabalhar no projeto." totalLabel="Custo da equipe" total={formatBRL(draft.team_cost)}
          action={canCosts ? <Button type="button" size="sm" variant={costMode ? "secondary" : "outline"} onClick={() => { setCostMode(!costMode); if (!autoFilled) setPersonPlans([]); }}><Users className="mr-1.5 h-4 w-4" />Montar por pessoa</Button> : undefined}>
          <div className="grid gap-3 sm:grid-cols-2"><Numeric label="Horas previstas" value={draft.planned_hours} onChange={(v) => { markManual(); update("planned_hours", v); setPersonPlans([]); }} /><Numeric label="Custo estimado da equipe (R$)" value={draft.team_cost} onChange={(v) => { markManual(); update("team_cost", v); setPersonPlans([]); }} /></div>
          {autoFilled && autoPlans.length > 0 && <div role="note" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs space-y-2">
            <p className="flex items-start gap-1.5 font-medium text-foreground"><Sparkles className="h-3.5 w-3.5 mt-0.5 shrink-0 text-primary" />Preenchido automaticamente com os custos cadastrados</p>
            <p className="text-muted-foreground">{autoPlans.length === 1 ? "1 participante" : `${autoPlans.length} participantes`} de “{boards.find((b) => b.id === boardId)?.name ?? "quadro"}” têm custo lançado em {draft.competence.substring(5, 7)}/{draft.competence.substring(0, 4)}. Custo de cada pessoa = horas × valor da hora.</p>
            <ul className="divide-y divide-primary/15">{autoPlans.map((p) => <li key={p.userId} className="flex justify-between gap-2 py-1 tabular-nums"><span className="truncate">{p.name}</span><span className="shrink-0 text-muted-foreground">{p.hours.toLocaleString("pt-BR")} h × {formatBRL(p.rate)}/h = <span className="text-foreground font-medium">{formatBRL(p.hours * p.rate)}</span></span></li>)}</ul>
            <p className="text-muted-foreground">Horas previstas usam a maior carga individual, pois as pessoas trabalham em paralelo. Edite os campos acima para usar outros valores.</p>
          </div>}
          {canCosts && costMode && <div className="border-l-2 border-primary pl-3 space-y-3">
            {people.isError ? <Button type="button" variant="outline" size="sm" onClick={() => people.refetch()}><RefreshCw className="mr-1 h-3 w-3" />Tentar carregar custos novamente</Button>
              : people.isLoading ? <Skeleton className="h-9 w-full" /> : availablePeople.length === 0 ? <p className="text-xs text-muted-foreground">Nenhum custo individual cadastrado nesta competência.</p> : <>
                <div className="flex flex-wrap items-end gap-2"><div className="flex-1 min-w-[150px]"><Select value={person} onValueChange={setPerson}><SelectTrigger aria-label="Colaborador para simulação" className="h-9"><SelectValue placeholder="Colaborador" /></SelectTrigger><SelectContent>{availablePeople.map((p) => <SelectItem key={p.id} value={p.id}>{p.name} · {formatBRL(p.rate)}/h</SelectItem>)}</SelectContent></Select></div>
                  <div className="w-28"><Numeric label="Horas da pessoa" value={personHours} onChange={setPersonHours} /></div>
                  <Button type="button" variant="outline" size="icon" aria-label="Adicionar horas à equipe" disabled={!person || personHours <= 0 || !Number.isFinite(personHours)} onClick={() => { const p = availablePeople.find((v) => v.id === person); if (p) applyPlans([...personPlans, { userId: p.id, hours: personHours, rate: p.rate }]); }}><Plus className="h-4 w-4" /></Button>
                </div>
                <ul className="divide-y text-xs">{personPlans.map((p, idx) => <li key={idx} className="flex items-center justify-between py-1 gap-2"><span className="truncate">{availablePeople.find((v) => v.id === p.userId)?.name ?? "Colaborador"} · {p.hours} h × {formatBRL(p.rate)}</span><Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Remover horas da pessoa" onClick={() => applyPlans(personPlans.filter((_, i) => i !== idx))}><Trash2 className="h-3 w-3" /></Button></li>)}</ul>
              </>}
          </div>}
        </Step>
        <Step n={3} title="Outros custos diretos" hint="Gastos do próprio projeto. O custo das pessoas já está na etapa 2 e não entra aqui." totalLabel="Custos diretos" total={formatBRL(result.otherDirect)}><div className="grid gap-3 sm:grid-cols-3"><Numeric label="Tecnologia (R$)" value={draft.direct_tech} onChange={(v) => update("direct_tech", v)} /><Numeric label="Terceiros (R$)" value={draft.direct_third} onChange={(v) => update("direct_third", v)} /><Numeric label="Outros custos diretos (R$)" value={draft.direct_other} onChange={(v) => update("direct_other", v)} /></div></Step>
        <Step n={4} title="Rateio indireto" hint="A parte do projeto nos custos fixos, operacionais e administrativos da equipe." totalLabel="Rateio" total={formatBRL(draft.shared_costs)}>
          <div className="grid gap-3 sm:grid-cols-2"><Numeric label="Rateio de despesas indiretas (R$)" value={draft.shared_costs} onChange={(v) => { sharedTouched.current = true; setSharedSuggested(false); update("shared_costs", v); }} />
            <div className="self-end pb-1 text-xs text-muted-foreground space-y-1">{sharedSuggested && indirectBase.data ? <p className="flex items-start gap-1.5"><Sparkles className="h-3.5 w-3.5 mt-0.5 shrink-0 text-primary" />Sugerido: custos gerais do mês ÷ {indirectBase.data.active + 1} projetos ativos (contando este).</p>
              : suggestedShared !== null && <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => { sharedTouched.current = false; setSharedSuggested(true); update("shared_costs", suggestedShared); }}>Usar sugestão ({formatBRL(suggestedShared)})</Button>}</div></div>
        </Step>
        <div className="flex flex-wrap items-center gap-3"><Button type="submit" disabled={!canSave || !valid || busy || !draft.name.trim()}><Save className="mr-2 h-4 w-4" />{busy ? "Aguarde…" : editing ? "Salvar alterações" : "Salvar cenário"}</Button>
          {!canSave && <span className="text-xs text-muted-foreground">Salvar exige permissão de lançamento de faturamento neste quadro.</span>}</div>
      </form>

      <aside className="min-w-0 space-y-4 self-start xl:sticky xl:top-4">
        <section className="rounded-xl bg-ops-ink text-ops-ink-foreground shadow-xl overflow-hidden">
          <div className="p-5 border-b border-ops-ink-foreground/15"><OpsLabel>Preço mínimo · meta de {formatPct(draft.margin_target)}</OpsLabel><p className="mt-2 font-ops-display text-4xl tabular-nums font-semibold break-words">{valid && !infeasible && result.minimum !== null ? formatBRL(result.minimum) : "Indisponível"}</p>
            {valid && result.listForMaxDiscount !== null && maxDiscount > 0 && <p className="mt-1 text-xs text-ops-ink-foreground/70 tabular-nums">Preço de tabela para dar até {formatPct(maxDiscount)} de desconto: {formatBRL(result.listForMaxDiscount)}</p>}</div>
          <div className="px-5 py-4 border-b border-ops-ink-foreground/15 grid grid-cols-2 gap-3 text-sm tabular-nums"><div><OpsLabel>Preço final</OpsLabel><p className="font-semibold">{valid ? formatBRL(result.price) : "—"}</p>{result.discount > 0 && <p className="text-xs text-ops-ink-foreground/70">− {formatBRL(result.discount)} de desconto</p>}</div>
            <div><OpsLabel>Desconto ainda possível</OpsLabel><p className="font-semibold">{valid && result.discountRoom !== null ? formatPct(Math.max(0, result.discountRoom - draft.discount_pct)) : "—"}</p><p className="text-xs text-ops-ink-foreground/70">até chegar ao preço mínimo</p></div></div>
          <div className="px-5 py-4"><OpsLabel>Margem gerencial estimada</OpsLabel><p className={cn("font-ops-display text-3xl font-semibold tabular-nums", result.result < 0 && "text-destructive")}>{valid ? formatPct(result.margin) : "—"}</p><div className="mt-2 [&_*]:!text-ops-ink-foreground/70"><MarginRuler margin={valid ? result.margin : null} target={draft.margin_target} /></div></div>
        </section>
        {!valid ? <p role="alert" className="text-sm text-destructive">Confira os valores: use números positivos e percentuais entre 0 e 100.</p> : infeasible && <p role="alert" className="text-sm text-destructive border-l-2 border-destructive pl-3">{INFEASIBLE_LABEL[infeasible]}</p>}
        {valid && !infeasible && result.discount > 0 && <section aria-label="Efeito do desconto" className="rounded-xl border bg-card p-4 text-sm"><h3 className="text-sm font-semibold mb-2">Efeito do desconto</h3>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums text-xs">{([["Receita que deixa de entrar", effect.revenue], ["Impostos a menos", -effect.tax], ["Variáveis a menos", -effect.variable], ["Impacto no resultado", effect.result]] as [string, number][]).map(([l, v]) => <Fragment key={l}><dt className="text-muted-foreground">{l}</dt><dd className="text-right">{formatBRL(v)}</dd></Fragment>)}
            <dt className="text-muted-foreground">Margem vs. preço de tabela</dt><dd className="text-right">{effect.marginPp == null ? "—" : `${effect.marginPp > 0 ? "+" : ""}${effect.marginPp.toFixed(1).replace(".", ",")} p.p.`}</dd></dl></section>}
        {valid && result.belowMinimum && <p role="alert" className="text-sm text-destructive border-l-2 border-destructive pl-3">Com esse desconto, o preço final fica abaixo do preço mínimo e a meta de margem não é atingida.</p>}
        {valid && result.overMaxDiscount && <p role="alert" className="text-sm text-warning border-l-2 border-warning pl-3">O desconto passa do máximo da equipe ({formatPct(maxDiscount)}).</p>}
        <section className="rounded-xl border bg-card p-4"><h3 className="text-sm font-semibold mb-1">Como chegamos ao resultado</h3><p className="text-xs text-muted-foreground mb-3">Do preço final, saem impostos e custos até sobrar o resultado. Cada custo entra uma vez só.</p>
          <dl className="text-sm">{([["Receita bruta (preço final)", result.price, "base"], ["Impostos estimados", -result.tax, "out"], ["Receita líquida", result.netRevenue, "sub"], ["Pessoal", -draft.team_cost, "out"], ["Tecnologia", -draft.direct_tech, "out"], ["Terceiros", -draft.direct_third, "out"], ["Outros custos diretos", -(result.otherDirect - draft.direct_tech - draft.direct_third), "out"], ["Custos variáveis", -result.variableCost, "out"], [`Resultado direto · ${formatPct(result.directMargin)}`, result.directResult, "sub"], ["Rateio indireto", -result.indirect, "out"], [`Resultado gerencial · ${formatPct(result.margin)}`, result.result, "total"]] as [string, number, string][]).map(([label, value, kind]) => {
            const pct = result.price > 0 ? Math.min(100, Math.abs(value) / result.price * 100) : 0;
            return <div key={label} className={cn("py-2", kind === "sub" && "border-t mt-1 pt-2.5", kind === "total" && "border-t-2 border-foreground/20 mt-1 pt-3")}>
              <div className="flex justify-between gap-3"><dt className={cn(kind === "out" ? "text-muted-foreground pl-3" : "font-medium")}>{kind === "out" ? "− " : ""}{label}</dt>
                <dd className={cn("tabular-nums text-right", kind === "total" || kind === "sub" ? cn("font-semibold", resultTone(value)) : kind === "out" ? "text-muted-foreground" : "font-medium")}>{valid ? formatBRL(kind === "out" ? Math.abs(value) : value) : "—"}</dd></div>
              {valid && result.price > 0 && <div className="mt-1 h-1 rounded-full bg-muted overflow-hidden"><div className={cn("h-full rounded-full", kind === "out" ? "bg-muted-foreground/40" : kind === "total" ? (value < 0 ? "bg-destructive" : "bg-primary") : "bg-foreground/70")} style={{ width: `${pct}%` }} /></div>}
            </div>;
          })}</dl></section>
        <p className="text-xs text-muted-foreground">Estimativa · alíquota e meta sujeitas à validação financeira.</p>
      </aside>
    </div>

    <section className="border-t pt-5 space-y-3"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-medium">Cenários salvos</h2><div className="flex items-center gap-3"><span className="text-xs text-muted-foreground">{compared.length}/{MAX_COMPARISON} em comparação</span>{canExport && <ExportReportButton label="Exportar cenários" onExport={(f) => exportSelected(f)} disabled={busy} />}</div></div>
      {scenarios.isLoading ? <Skeleton className="h-28 w-full" /> : scenarios.isError ? <div className="space-y-2 py-4"><p className="text-sm">Não foi possível carregar os cenários salvos.</p><Button variant="outline" size="sm" onClick={() => scenarios.refetch()}><RefreshCw className="mr-1.5 h-4 w-4" />Tentar novamente</Button></div> : !scenarios.data?.length ? <p className="py-5 text-sm text-muted-foreground">Nenhum cenário salvo nesta equipe.</p> : <ul className="divide-y">{scenarios.data.map((s) => {
        const r = simulatePricing(s);
        return <li key={s.id} className={cn("flex flex-wrap items-center gap-3 py-3", editing === s.id && "bg-muted/40")}>
          <Checkbox aria-label={`Comparar ${s.name}`} checked={selected.includes(s.id)} disabled={!selected.includes(s.id) && selected.length >= MAX_COMPARISON} onCheckedChange={() => setSelected((ids) => toggleComparison(ids, s.id))} />
          <div className="flex-1 min-w-0"><div className="font-medium text-sm truncate">{s.name}</div><p className="text-xs text-muted-foreground truncate">{boards.find((b) => b.id === s.board_id)?.name ?? "Quadro"} · {s.competence.substring(5, 7)}/{s.competence.substring(0, 4)}{s.client_label ? ` · ${s.client_label}` : ""}</p></div>
          <span className="font-ops-label text-xs tabular-nums">{formatPct(r.margin)}</span>
          <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label={`Abrir ${s.name}`} onClick={() => open(s)}><FolderOpen className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>Abrir e renomear cenário</TooltipContent></Tooltip>
          {can("finance.manage_revenue", s.board_id) && <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label={`Criar projeto de ${s.name}`} disabled={busy} onClick={() => void createProject(s)}><FolderPlus className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>Criar projeto a partir desta simulação</TooltipContent></Tooltip>}
          {can("finance.manage_revenue", s.board_id) && <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label={`Excluir ${s.name}`} onClick={() => setDeleting(s)}><Trash2 className="h-4 w-4" /></Button></TooltipTrigger><TooltipContent>Excluir cenário</TooltipContent></Tooltip>}
        </li>;
      })}</ul>}
    </section>

    {compared.length > 0 && <section className="space-y-3 border-t pt-5"><h2 className="font-medium flex items-center gap-2"><Check className="h-4 w-4 text-primary" />Comparação</h2><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b"><th className="text-left py-3 pr-4 font-normal text-muted-foreground">Indicador</th>{compared.map((s) => <th key={s.id} className="min-w-[170px] max-w-[240px] py-3 px-4 text-right font-medium break-words">{s.name}</th>)}</tr></thead><tbody className="divide-y">{["Preço de tabela", "Desconto", "Preço final", "Impostos", "Receita líquida", "Pessoal", "Horas previstas", "Outros custos diretos", "Custos variáveis", "Resultado direto", "Rateio indireto", "Resultado gerencial", "Margem gerencial", "Meta", "Preço mínimo"].map((label, idx) => <tr key={label}><td className="py-2.5 pr-4 text-muted-foreground whitespace-nowrap">{label}</td>{compared.map((s) => {
      const r = simulatePricing(s);
      const values = [formatBRL(r.listPrice), formatPct(Number(s.discount_pct ?? 0)), formatBRL(r.price), formatBRL(r.tax), formatBRL(r.netRevenue), formatBRL(s.team_cost), `${s.planned_hours.toLocaleString("pt-BR")} h`, formatBRL(r.otherDirect), formatBRL(r.variableCost), formatBRL(r.directResult), formatBRL(r.indirect), formatBRL(r.result), formatPct(r.margin), formatPct(s.margin_target), r.minimum === null ? "Indisponível" : formatBRL(r.minimum)];
      return <td key={s.id} className={cn("py-2.5 px-4 text-right tabular-nums whitespace-nowrap", idx === 14 && "font-semibold text-primary", idx === 11 && resultTone(r.result), idx === 9 && resultTone(r.directResult))}>{values[idx]}</td>;
    })}</tr>)}</tbody></table></div></section>}

    <AlertDialog open={!!deleting} onOpenChange={(v) => !v && !busy && setDeleting(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir cenário?</AlertDialogTitle><AlertDialogDescription>O cenário “{deleting?.name}” será excluído. Os lançamentos financeiros reais não serão alterados.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void remove(); }}>Excluir cenário</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}