import { currentMonthSP } from "@/lib/finance/currentMonth";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CircleOff, Eye, Info, Pencil, Plus, Trash2, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { useFinanceMutation } from "@/hooks/useFinance";
import { useTeamPerformances } from "@/hooks/useTeamPositions";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { OpsLabel } from "@/components/ops/OpsParts";
import { formatBRL } from "@/lib/finance/engine";
import { performanceCostVersion } from "@/lib/finance/performanceCostShare";

interface CostTarget { performance_id: string }
interface CostVersion { id: string; monthly_amount: number | string; valid_from: string; recurring?: boolean; targets: CostTarget[] }
interface PerformanceCost {
  id: string;
  name: string;
  valid_to: string | null;
  updated_at: string;
  versions: CostVersion[];
}
interface ShareProject { id: string; name: string; performance_id: string; performance_name: string; days: number; amount: number }
interface SharePerformance {
  cost_id: string; cost_name: string; source_amount: number; performance_id: string; performance_name: string;
  amount: number; distributed: number; unallocated: number; total_days: number;
}
interface ShareDetail extends ShareProject {
  cost_id: string; project_id: string; project_name: string; total_days: number;
}
interface ShareData {
  configured: boolean; total: number; distributed: number; unallocated: number;
  projects: ShareProject[]; performances: SharePerformance[]; details: ShareDetail[];
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const monthLabel = (month: string) => `${month.substring(5, 7)}/${month.substring(0, 4)}`;
const validMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const latestVersion = (cost: PerformanceCost) => [...cost.versions].sort((a, b) => a.valid_from.localeCompare(b.valid_from)).at(-1) ?? null;

function friendlyError(error: unknown, operation: "salvar" | "excluir" = "salvar") {
  const message = String((error as any)?.message ?? error ?? "");
  if (message.includes("PERFORMANCE_REQUIRED")) return "Selecione pelo menos uma performance.";
  if (message.includes("PERIOD_CLOSED")) return "O período escolhido tem mês fechado. Use uma vigência que comece depois dele.";
  if (message.includes("FORBIDDEN")) return "Você não tem permissão para alterar estes custos.";
  if (message.includes("ALREADY_ENDED")) return "Este custo já estava encerrado nesse período.";
  if (message.includes("COST_ENDED")) return "Este custo está encerrado. Escolha um mês dentro da vigência para alterá-lo.";
  if (message.includes("COST_NOT_ENDED")) return "Encerre o custo antes de excluí-lo do histórico.";
  return `Não foi possível ${operation} o custo. Tente novamente.`;
}

export function PerformanceCostsPanel({ teamId, canEdit }: { teamId: string; canEdit: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const requestedMonth = params.get("mesPerformance") ?? "";
  const month = validMonth(requestedMonth) ? requestedMonth : currentMonthSP();
  const performances = useTeamPerformances(teamId);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PerformanceCost | null>(null);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [validFrom, setValidFrom] = useState(month);
  const [recurring, setRecurring] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [ending, setEnding] = useState<PerformanceCost | null>(null);
  const [endFrom, setEndFrom] = useState(month);
  const [deleting, setDeleting] = useState<PerformanceCost | null>(null);

  const costs = useQuery({
    queryKey: ["finance-performance-costs", teamId, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_performance_costs")
        .select("id,name,valid_to,updated_at,versions:finance_performance_cost_versions(id,monthly_amount,valid_from,recurring,targets:finance_performance_cost_targets(performance_id))")
        .eq("team_id", teamId).order("name");
      if (error) throw error;
      return ((data ?? []) as any[]).map((cost) => ({
        ...cost,
        versions: (cost.versions ?? []).map((version: any) => ({ ...version, targets: version.targets ?? [] })),
      })) as PerformanceCost[];
    },
  });
  const share = useQuery({
    queryKey: ["performance-cost-share", teamId, month, user?.id],
    enabled: !!teamId && !!user && validMonth(month),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_performance_cost_share", { _team_id: teamId, _competence: `${month}-01` });
      if (error) throw error;
      return data as unknown as ShareData;
    },
  });

  const save = useFinanceMutation(async () => {
    const { error } = await supabase.rpc("finance_save_performance_cost_recurrence", {
      _cost_id: editing?.id ?? null,
      _team_id: teamId,
      _name: name.trim(),
      _monthly_amount: Number(amount),
      _valid_from: `${validFrom}-01`,
      _performance_ids: selected,
      _recurring: recurring,
    });
    if (error) throw error;
  });
  const end = useFinanceMutation(async () => {
    if (!ending) return;
    const { error } = await supabase.rpc("finance_end_performance_cost", { _cost_id: ending.id, _end_from: `${endFrom}-01` });
    if (error) throw error;
  });
  const remove = useFinanceMutation(async () => {
    if (!deleting) return;
    const { error } = await supabase.rpc("finance_delete_ended_performance_cost", { _cost_id: deleting.id });
    if (error) throw error;
  });

  const performanceNames = useMemo(() => new Map((performances.data ?? []).map((performance) => [performance.id, performance.name])), [performances.data]);
  const selectMonth = (next: string) => {
    if (!validMonth(next) || save.isPending || end.isPending) return;
    setParams((previous) => { const p = new URLSearchParams(previous); p.set("mesPerformance", next); return p; }, { replace: true });
  };
  const openNew = () => {
    setEditing(null); setName(""); setAmount(""); setValidFrom(month); setSelected([]); setRecurring(true); setFormError(null); setFormOpen(true);
  };
  const openEdit = (cost: PerformanceCost) => {
    const version = performanceCostVersion<CostVersion>(cost.versions, month, cost.valid_to) ?? latestVersion(cost);
    setEditing(cost); setName(cost.name); setAmount(version ? String(version.monthly_amount) : "");
    setValidFrom(month); setRecurring(version?.recurring !== false); setSelected(version?.targets.map((target) => target.performance_id) ?? []); setFormError(null); setFormOpen(true);
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return setFormError("Informe um nome para identificar o custo.");
    if (amount === "" || !Number.isFinite(Number(amount)) || Number(amount) < 0) return setFormError("Informe um valor válido.");
    if (!validMonth(validFrom)) return setFormError("Informe o mês de início.");
    if (!selected.length) return setFormError("Selecione pelo menos uma performance.");
    setFormError(null);
    save.mutate(undefined, {
      onSuccess: () => {
        toast({ title: editing ? "Nova vigência salva" : "Custo por performance cadastrado" });
        setFormOpen(false); costs.refetch(); share.refetch();
      },
      onError: (error) => setFormError(friendlyError(error)),
    });
  };
  const confirmEnd = () => {
    if (!ending || !validMonth(endFrom)) return;
    end.mutate(undefined, {
      onSuccess: () => {
        toast({ title: `Custo encerrado a partir de ${monthLabel(endFrom)}` });
        setEnding(null); costs.refetch(); share.refetch();
      },
      onError: (error) => toast({ title: friendlyError(error), variant: "destructive" }),
    });
  };
  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        toast({ title: "Custo excluído do histórico" });
        setDeleting(null); costs.refetch(); share.refetch();
      },
      onError: (error) => toast({ title: friendlyError(error, "excluir"), variant: "destructive" }),
    });
  };

  if (costs.isLoading || performances.isLoading) return <Skeleton className="h-72 w-full" />;
  if (costs.isError || performances.isError) return (
    <div className="rounded-xl border p-6 text-sm" role="alert">
      Não foi possível carregar os custos por performance.
      <Button className="ml-2" size="sm" variant="outline" onClick={() => { costs.refetch(); performances.refetch(); }}>Tentar de novo</Button>
    </div>
  );

  const data = share.data;
  const difference = data ? round2(Number(data.total) - Number(data.distributed) - Number(data.unallocated)) : 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="w-full space-y-1 sm:w-auto">
          <label htmlFor="performance-cost-month" className="text-sm font-semibold">Mês da distribuição</label>
          <Input id="performance-cost-month" type="month" className="w-full sm:w-44" value={month} disabled={save.isPending || end.isPending} onChange={(event) => selectMonth(event.target.value)} />
        </div>
        <p className="w-full max-w-xl text-xs text-muted-foreground sm:flex-1">O valor mensal é dividido igualmente entre as performances escolhidas e, dentro de cada uma, pelos dias ativos dos projetos. Pró-bono participa deste rateio.</p>
        {canEdit && <Button className="w-full gap-1.5 sm:w-auto" onClick={openNew} disabled={!performances.data?.length}><Plus className="h-4 w-4" />Novo custo</Button>}
      </div>

      {!canEdit && <p className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs text-muted-foreground"><Eye className="h-3.5 w-3.5" />Somente leitura — só o dono e o gestor financeiro alteram os custos.</p>}
      {!performances.data?.length && <p className="rounded-xl border border-primary/40 bg-primary/5 p-4 text-sm">Cadastre uma performance da equipe antes de direcionar custos a ela.</p>}

      <section aria-label="Custos cadastrados por performance" className="space-y-3">
        <div><h3 className="text-sm font-semibold">Custos cadastrados</h3><p className="text-xs text-muted-foreground">Cada alteração cria uma vigência nova; meses anteriores não são reescritos.</p></div>
        {!costs.data?.length ? (
          <div className="rounded-xl border border-dashed p-8 text-center">
            <Users className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
            <p className="text-sm font-medium">Nenhum custo por performance cadastrado</p>
            <p className="mt-1 text-xs text-muted-foreground">Use este espaço para ferramentas, serviços e demais custos comuns a uma performance inteira.</p>
          </div>
        ) : costs.data.map((cost) => {
          const inForce = performanceCostVersion<CostVersion>(cost.versions, month, cost.valid_to);
          const shown = inForce ?? latestVersion(cost);
          const names = shown?.targets.map((target) => performanceNames.get(target.performance_id) ?? "Performance removida") ?? [];
          const firstMonth = [...cost.versions].sort((a, b) => a.valid_from.localeCompare(b.valid_from))[0]?.valid_from.substring(0, 7);
          return (
            <article key={cost.id} className="rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-semibold break-words">{cost.name}</h4>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">{names.map((label, index) => <span key={`${label}-${index}`} className="rounded-full bg-muted px-2.5 py-1 text-xs">{label}</span>)}</div>
                  <p className="mt-2 text-xs font-medium text-primary">{shown?.recurring === false ? `Somente ${monthLabel(shown.valid_from.substring(0, 7))}` : "Mensal recorrente"}</p>
                  <p className="mt-2 text-xs text-muted-foreground">Início {firstMonth ? monthLabel(firstMonth) : "—"}{cost.valid_to ? ` · vale até ${monthLabel(cost.valid_to.substring(0, 7))}` : " · sem encerramento"}</p>
                </div>
                <div className="text-right">
                  <OpsLabel>{inForce ? "Valor neste mês" : "Sem vigência neste mês"}</OpsLabel>
                  <div className="font-ops-display text-xl font-semibold tabular-nums">{inForce ? formatBRL(Number(inForce.monthly_amount)) : "—"}</div>
                </div>
                {canEdit && <div className="flex w-full justify-end gap-2 sm:w-auto">
                  <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openEdit(cost)}><Pencil className="h-3.5 w-3.5" />Alterar</Button>
                  {cost.valid_to ? (
                    <Button size="sm" variant="ghost" className="gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={`Excluir ${cost.name}`} onClick={() => setDeleting(cost)}><Trash2 className="h-3.5 w-3.5" />Excluir</Button>
                  ) : (
                    <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => { setEnding(cost); setEndFrom(month); }}><CircleOff className="h-3.5 w-3.5" />Encerrar</Button>
                  )}
                </div>}
              </div>
            </article>
          );
        })}
      </section>

      <section className="rounded-xl bg-ops-ink text-ops-ink-foreground p-4 sm:p-5 space-y-4" aria-label="Conferência do rateio por performance">
        <div className="flex items-start justify-between gap-3"><div><h3 className="text-sm font-semibold">Conferência de {monthLabel(month)}</h3><p className="text-xs opacity-70">Origem = distribuído + não distribuído.</p></div>{share.isFetching && <span className="text-xs opacity-70">Atualizando…</span>}</div>
        {share.isError ? <div className="text-sm">Não foi possível conferir este mês. <Button size="sm" variant="outline" className="ml-2" onClick={() => share.refetch()}>Tentar de novo</Button></div> : share.isLoading || !data ? <Skeleton className="h-28 w-full bg-ops-ink-foreground/10" /> : !data.configured ? (
          <p className="text-sm opacity-75">Nenhum custo de performance vigente neste mês.</p>
        ) : <>
          <div className="grid gap-4 sm:grid-cols-4">
            {[
              ["Custo de origem", Number(data.total)], ["Distribuído", Number(data.distributed)],
              ["Não distribuído", Number(data.unallocated)], ["Diferença", difference],
            ].map(([label, value]) => <div key={label as string}><OpsLabel>{label}</OpsLabel><div className="font-ops-display text-2xl font-semibold tabular-nums">{formatBRL(value as number)}</div></div>)}
          </div>
          <div className="space-y-2">
            {data.performances.map((performance) => {
              const projects = (data.details ?? []).filter((project) => project.cost_id === performance.cost_id && project.performance_id === performance.performance_id);
              return <details key={`${performance.cost_id}-${performance.performance_id}`} className="rounded-lg border border-ops-ink-foreground/15 px-3 py-2">
                <summary className="cursor-pointer list-none">
                  <span className="font-medium">{performance.cost_name} · {performance.performance_name}</span>
                  <span className="float-right tabular-nums">{formatBRL(Number(performance.amount))}</span>
                  <span className="mt-0.5 block text-xs opacity-65">Parte igual da performance · {projects.length} {projects.length === 1 ? "projeto" : "projetos"}</span>
                </summary>
                {projects.length ? <ul className="mt-2 divide-y divide-ops-ink-foreground/10 border-t border-ops-ink-foreground/10">
                  {projects.map((project) => <li key={project.project_id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                    <span>{project.project_name}<span className="block text-xs opacity-65">{project.days} de {performance.total_days} dias ativos na performance</span></span>
                    <span className="tabular-nums">{formatBRL(Number(project.amount))}</span>
                  </li>)}
                </ul> : <p className="mt-2 border-t border-ops-ink-foreground/10 pt-2 text-xs text-primary">Nenhum projeto elegível: {formatBRL(Number(performance.unallocated))} ficou não distribuído.</p>}
              </details>;
            })}
          </div>
          {difference === 0 && <p className="flex items-center gap-1.5 text-xs opacity-70"><Info className="h-3.5 w-3.5" />A soma confere com a origem.</p>}
        </>}
      </section>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Alterar custo a partir de um mês" : "Novo custo por performance"}</DialogTitle><DialogDescription>Selecione pelo menos uma performance. A divisão entre elas será igual.</DialogDescription></DialogHeader>
          <form id="performance-cost-form" className="space-y-4" onSubmit={submit}>
            <div className="space-y-1.5"><label htmlFor="performance-cost-name" className="text-sm font-medium">Nome do custo</label><Input id="performance-cost-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} placeholder="Ex.: Licenças de design" /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><label htmlFor="performance-cost-amount" className="text-sm font-medium">{recurring ? "Valor mensal" : "Valor único"}</label><CurrencyInput id="performance-cost-amount" value={amount} onValueChange={setAmount} /></div>
              <div className="space-y-1.5"><label htmlFor="performance-cost-start" className="text-sm font-medium">{editing ? "Nova vigência a partir de" : "Mês de início"}</label><Input id="performance-cost-start" type="month" value={validFrom} onChange={(event) => setValidFrom(event.target.value)} /></div>
            </div>
            <div className="flex items-center justify-between gap-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
              <div className="space-y-1">
                <label htmlFor="performance-cost-recurring" className="cursor-pointer text-sm font-semibold">Custo recorrente</label>
                <p id="performance-cost-recurring-hint" className="text-xs text-muted-foreground">{recurring ? "Conta todo mês a partir do início, até nova vigência ou encerramento." : "Conta somente no mês de início desta vigência. Não se repete nos meses seguintes."}</p>
              </div>
              <Switch id="performance-cost-recurring" aria-describedby="performance-cost-recurring-hint" checked={recurring} onCheckedChange={setRecurring} disabled={save.isPending} />
            </div>
            <fieldset className="space-y-2"><legend className="text-sm font-medium">Performances que recebem o custo</legend>
              <div className="grid gap-2 sm:grid-cols-2">{(performances.data ?? []).map((performance) => <label key={performance.id} htmlFor={`performance-${performance.id}`} className="flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm hover:bg-muted/50">
                <input id={`performance-${performance.id}`} type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={selected.includes(performance.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, performance.id] : current.filter((id) => id !== performance.id))} />
                <span>{performance.name}</span>
              </label>)}</div>
            </fieldset>
            {amount !== "" && selected.length > 0 && <p className="rounded-lg bg-primary/5 px-3 py-2 text-sm"><strong>{formatBRL(Number(amount))}</strong> ÷ {selected.length} {selected.length === 1 ? "performance" : "performances"} = <strong>{formatBRL(round2(Number(amount) / selected.length))}</strong> para cada uma.</p>}
            {formError && <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{formError}</p>}
          </form>
          <DialogFooter><Button type="button" variant="ghost" onClick={() => setFormOpen(false)}>Cancelar</Button><Button type="submit" form="performance-cost-form" disabled={save.isPending}>{save.isPending ? "Salvando…" : editing ? "Salvar nova vigência" : "Cadastrar custo"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!ending} onOpenChange={(open) => !open && setEnding(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Encerrar “{ending?.name}”</DialogTitle><DialogDescription>O custo deixa de contar a partir do mês escolhido. Meses anteriores e meses fechados não mudam.</DialogDescription></DialogHeader>
          <div className="space-y-1.5"><label htmlFor="performance-cost-end" className="text-sm font-medium">Encerrar a partir de</label><Input id="performance-cost-end" type="month" value={endFrom} onChange={(event) => setEndFrom(event.target.value)} /></div>
          <DialogFooter><Button variant="ghost" onClick={() => setEnding(null)}>Cancelar</Button><Button variant="destructive" disabled={end.isPending || !validMonth(endFrom)} onClick={confirmEnd}>{end.isPending ? "Encerrando…" : "Encerrar custo"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && !remove.isPending && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir “{deleting?.name}” do histórico?</AlertDialogTitle>
            <AlertDialogDescription>Todas as vigências serão removidas. O rateio dos meses abertos será recalculado sem este custo; os meses fechados não mudam. Essa ação não pode ser desfeita.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={(event) => { event.preventDefault(); confirmDelete(); }}>{remove.isPending ? "Excluindo…" : "Excluir custo"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
