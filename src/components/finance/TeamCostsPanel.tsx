import { currentMonthSP } from "@/lib/finance/currentMonth";
import { CurrencyInput } from "@/components/ui/currency-input";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Info, Pencil, Wrench, Briefcase, Eye } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { OpsLabel } from "@/components/ops/OpsParts";
import { formatBRL } from "@/lib/finance/engine";
import { TeamCostsHistory } from "./TeamCostsHistory";
import { useFinanceMutation } from "@/hooks/useFinance";
import { missingCostLines } from "@/lib/finance/allocStatus";
import { lastUpdatedByCostType, type CostRow } from "@/lib/finance/costHistory";
import { TEAM_COST_HINT, TEAM_COST_LABEL, TEAM_COST_TYPES, TeamCostType } from "@/lib/finance/projectShare";

type ShareProject = { id: string; name: string; days: number; weight: number; fixa: number; operacional: number; administrativa: number; total: number };
type ShareData = { configured_types?: string[]; active_projects: number; days_in_month: number; projects: ShareProject[]; pro_bono: { id: string; name: string }[];
  unallocated: Record<TeamCostType, number>; fixa: number; operacional: number; administrativa: number };
const round2 = (v: number) => Math.round(v * 100) / 100;
const fmtUpdatedAt = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const date = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const time = d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
  return `${date} às ${time}`;
};

const ICON: Record<TeamCostType, typeof Building2> = { fixa: Building2, operacional: Wrench, administrativa: Briefcase };

/** Team-wide fixed/operational/admin costs (valid until changed) split equally across active projects. */
export function TeamCostsPanel({ teamId, canEdit }: { teamId: string; canEdit: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const requestedMonth = params.get("mesCustos") ?? "";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : currentMonthSP();
  const selectMonth = (next: string) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(next) || save.isPending) return;
    setEditing(null);
    setParams((prev) => { const p = new URLSearchParams(prev); p.set("mesCustos", next); return p; }, { replace: true });
  };
  const share = useQuery({
    queryKey: ["finance-table", "team-cost-share", teamId, month, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_team_cost_share" as any, { _team_id: teamId, _competence: `${month}-01` });
      if (error) throw error;
      return data as ShareData;
    },
  });
  // Same key and reader as TeamCostsHistory, so both read one cached list.
  const history = useQuery({
    queryKey: ["finance-table", "team-costs-history", teamId, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_team_costs" as any)
        .select("cost_type, monthly_amount, valid_from, updated_at").eq("team_id", teamId).order("valid_from");
      if (error) throw error;
      return (data ?? []) as unknown as CostRow[];
    },
  });
  const [editing, setEditing] = useState<TeamCostType | null>(null);
  const [value, setValue] = useState("");
  const save = useFinanceMutation(async ({ type, amount }: { type: TeamCostType; amount: number }) => {
    const { error } = await supabase.from("finance_team_costs" as any).upsert(
      { team_id: teamId, cost_type: type, monthly_amount: amount, valid_from: `${month}-01`, created_by: user!.id, updated_by: user!.id, updated_at: new Date().toISOString() },
      { onConflict: "team_id,cost_type,valid_from" });
    if (error) throw error;
  });

  if (share.isLoading) return <Skeleton className="h-64 w-full" />;
  if (share.isError) return <div className="rounded-xl border p-6 text-sm">Não foi possível carregar os custos. <Button size="sm" variant="outline" onClick={() => share.refetch()}>Tentar de novo</Button></div>;
  const d = share.data!;
  const costs = { fixa: Number(d.fixa), operacional: Number(d.operacional), administrativa: Number(d.administrativa) };
  const n = Number(d.active_projects);
  const total = round2(costs.fixa + costs.operacional + costs.administrativa);
  const distributed = round2(d.projects.reduce((acc, p) => acc + Number(p.total), 0));
  const unallocated = round2(TEAM_COST_TYPES.reduce((acc, t) => acc + Number(d.unallocated?.[t] ?? 0), 0));
  const diff = round2(total - distributed - unallocated);
  const registered = (t: TeamCostType) => !d.configured_types || d.configured_types.includes(t);
  const last12 = Array.from({ length: 12 }, (_, i) => { const x = new Date(Number(month.substring(0, 4)), Number(month.substring(5, 7)) - 12 + i, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`; });
  const gaps = history.data ? missingCostLines(history.data, last12) : [];
  const lastUpdated = history.data ? lastUpdatedByCostType(history.data.filter((r) => r.valid_from.substring(0, 7) <= month)) : {};

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
        <div className="space-y-1">
          <label htmlFor="team-cost-month" className="text-sm font-semibold">Mês dos custos</label>
          <Input id="team-cost-month" type="month" className="w-44" value={month} disabled={save.isPending} onChange={(e) => selectMonth(e.target.value)} />
        </div>
        <p className="max-w-xl text-xs text-muted-foreground">Escolha inclusive meses anteriores. Ao salvar, o valor vale a partir do mês escolhido até a próxima alteração cadastrada. Meses fechados permanecem protegidos.</p>
      </div>
      {!canEdit && <p className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs text-muted-foreground"><Eye className="h-3.5 w-3.5" />Somente leitura — só o dono e o gestor financeiro alteram os custos.</p>}
      <div className="grid gap-3 md:grid-cols-3">
        {TEAM_COST_TYPES.map((t) => {
          const Icon = ICON[t];
          const on = editing === t;
          const updatedLabel = lastUpdated[t] ? fmtUpdatedAt(lastUpdated[t]!) : null;
          return (
            <article key={t} className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="h-4 w-4" /></span>
                  <div><h3 className="text-sm font-semibold">{TEAM_COST_LABEL[t]}</h3><p className="min-h-8 text-xs text-muted-foreground line-clamp-2">{TEAM_COST_HINT[t]}</p></div></div>
                {canEdit && !on && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Editar ${TEAM_COST_LABEL[t]}`} onClick={() => { setEditing(t); setValue(String(costs[t] || "")); }}><Pencil className="h-3.5 w-3.5" /></Button>}
              </div>
              {on ? (
                <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ type: t, amount: Number(value) || 0 }, {
                  onSuccess: () => { toast({ title: `${TEAM_COST_LABEL[t]} atualizado` }); setEditing(null); share.refetch(); qc.invalidateQueries({ queryKey: ["finance-table", "team-costs-history"] }); },
                  onError: (e: any) => toast({ title: String(e?.message ?? "").includes("PERIOD_CLOSED") ? "Mês fechado: crie a nova vigência a partir de um mês aberto." : "Não foi possível salvar.", variant: "destructive" }) }); }}>
                  <CurrencyInput autoFocus value={value} onValueChange={setValue} aria-label={`Valor mensal de ${TEAM_COST_LABEL[t]}`} />
                  <p className="text-xs text-muted-foreground">Vigência a partir de {month.substring(5, 7)}/{month.substring(0, 4)}, até a próxima alteração cadastrada.</p>
                  <div className="flex justify-end gap-2">
                    <Button type="button" size="sm" variant="ghost" disabled={save.isPending} onClick={() => setEditing(null)}>Cancelar</Button>
                    <Button type="submit" size="sm" disabled={save.isPending}>Salvar</Button>
                  </div>
                </form>
              ) : (
                <div><OpsLabel>Por mês</OpsLabel><div className={`font-ops-display text-2xl font-semibold tabular-nums ${registered(t) ? "" : "text-primary"}`}>{registered(t) ? formatBRL(costs[t]) : "Não cadastrado"}</div></div>
              )}
              <div className="space-y-0.5 text-xs text-muted-foreground">
                <p>Vale todo mês até ser trocado.</p>
                {history.data && <p className="tabular-nums">{updatedLabel ? `Última atualização em ${updatedLabel}` : "Ainda não atualizado"}</p>}
              </div>
            </article>
          );
        })}
      </div>

      {gaps.length > 0 && (
        <section className="rounded-xl border border-primary/40 bg-primary/5 p-4 text-sm" aria-label="Meses sem cadastro">
          <h3 className="font-semibold">Meses sem custo cadastrado (últimos 12)</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Nesses meses os projetos aparecem sem rateio ou com rateio incompleto. Um valor de R$ 0,00 cadastrado conta como cadastrado.</p>
          <ul className="mt-2 space-y-1 tabular-nums">{gaps.map((g) => <li key={g}>{g}</li>)}</ul>
        </section>
      )}

      <section className="rounded-xl bg-ops-ink text-ops-ink-foreground p-4 sm:p-5 space-y-4" aria-label="Conferência do rateio">
        <div className="grid gap-4 sm:grid-cols-4">
          <div><OpsLabel>Custo de origem</OpsLabel><div className="font-ops-display text-2xl font-semibold tabular-nums">{formatBRL(total)}</div></div>
          <div><OpsLabel>Distribuído</OpsLabel><div className="font-ops-display text-2xl font-semibold tabular-nums">{formatBRL(distributed)}</div>
            <p className="text-xs opacity-70">{n} {n === 1 ? "projeto" : "projetos"}, pelos dias ativos</p></div>
          <div><OpsLabel>Não distribuído</OpsLabel><div className={`font-ops-display text-2xl font-semibold tabular-nums ${unallocated > 0 ? "text-primary" : ""}`}>{formatBRL(unallocated)}</div></div>
          <div><OpsLabel>Diferença</OpsLabel><div className="font-ops-display text-2xl font-semibold tabular-nums">{formatBRL(diff)}</div>
            <p className="text-xs opacity-70">{diff === 0 ? "Soma confere com a origem" : "Soma não confere"}</p></div>
        </div>
        {n === 0 ? <p className="text-xs text-primary">Nenhum projeto ativo com gestão financeira neste mês: o valor fica como não distribuído.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead><tr className="text-left text-xs opacity-70"><th className="py-1 font-medium">Projeto</th><th className="py-1 font-medium text-right">Dias ativos</th>
                {TEAM_COST_TYPES.map((t) => <th key={t} className="py-1 font-medium text-right">{TEAM_COST_LABEL[t]}</th>)}<th className="py-1 font-medium text-right">Total</th></tr></thead>
              <tbody>{d.projects.map((p) => (
                <tr key={p.id} className="border-t border-ops-ink-foreground/10"><td className="py-1.5">{p.name}</td><td className="text-right">{p.days}/{d.days_in_month}</td>
                  {TEAM_COST_TYPES.map((t) => <td key={t} className="text-right">{formatBRL(Number(p[t]))}</td>)}<td className="text-right font-semibold">{formatBRL(Number(p.total))}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {d.pro_bono?.length > 0 && (
          <div><OpsLabel>Pró-bono (fora do rateio)</OpsLabel>
            <ul className="mt-1 flex flex-wrap gap-1.5">{d.pro_bono.map((p) => <li key={p.id} className="rounded-full bg-ops-ink-foreground/10 px-2.5 py-0.5 text-xs">{p.name}</li>)}</ul></div>
        )}
      </section>

      <TeamCostsHistory teamId={teamId} onEditMonth={canEdit && !save.isPending ? (next) => {
        selectMonth(next);
        const main = document.querySelector("main");
        if (main) main.scrollTop = 0;
      } : undefined} />

      <p className="flex items-start gap-2 rounded-xl border bg-muted/40 p-3 text-xs text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        O custo das pessoas (RH) entra pelas horas gastas em cada projeto, usando a hora/homem. Marketing e comercial não entram nos custos dos projetos. Cada projeto recebe pelos dias em que esteve ativo no mês; pró-bono fica fora somente deste rateio geral e participa dos custos direcionados à performance. Meses fechados não mudam.</p>
    </div>
  );
}
