import { CurrencyInput } from "@/components/ui/currency-input";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Trash2, Pencil, ChevronDown, Check, Lock, AlertTriangle, CalendarRange, Repeat } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OpsLabel } from "@/components/ops/OpsParts";
import { formatBRL } from "@/lib/finance/engine";
import { useFinanceMutation } from "@/hooks/useFinance";
import {
  BILLING_MODEL_LABEL, amendContract, amendMonthly, billingModelOf, contractEnd, isSingleMonth, monthlyContract, monthlyRange, parcelTax, projectBilling,
  splitContract, taxRateFor, unitLabel, type BillingModel, type ContractUnit, type Parcel,
} from "@/lib/finance/revenueContract";
import { GlobalContractEditor, type GlobalContractValues } from "@/components/finance/GlobalContractEditor";
import { cn } from "@/lib/utils";

const Field = ({ label, children }: { label: string; children: React.ReactNode }) =>
  <label className="block space-y-1 min-w-0"><span className="text-xs font-medium leading-none">{label}</span>{children}</label>;

const MONTHLY_UNITS: { v: ContractUnit; label: string }[] = [{ v: "months", label: "Meses" }, { v: "years", label: "Anos" }];
const ALL_UNITS: { v: ContractUnit; label: string }[] = [{ v: "days", label: "Dias" }, ...MONTHLY_UNITS];
const br = (iso: string) => `${iso.substring(8, 10)}/${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const mm = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(2, 4)}`;
const mmFull = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const pct = (r: number) => `${(r * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
const KIND_TEXT: Record<string, string> = { sazonal: "Sazonal", fee_mensal: "Fee mensal" };

/** Shown whenever a monthly contract would land in one month, so a total is never read as monthly revenue. */
const SingleMonthWarning = ({ competence, className }: { competence: string; className?: string }) => (
  <p role="alert" className={cn("flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-800 dark:text-amber-300", className)}>
    <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
    <span>Só {mmFull(competence)} recebe faturamento. Se o contrato dura mais, informe a duração; se é um projeto de valor fechado, use o modelo Global.</span>
  </p>
);

/** Cliente (tipo de contrato) e alíquotas da equipe: definem o modelo sugerido e o imposto mostrado em cada parcela. */
export function useProjectBillingContext(projectId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["finance-table", "project-billing-context", projectId, user?.id],
    enabled: !!user && !!projectId,
    queryFn: async () => {
      const { data: p, error } = await supabase.from("projects").select("team_id, client:finance_clients(name, contract_kind)").eq("id", projectId).maybeSingle();
      if (error) throw error;
      const row = p as unknown as { team_id: string; client: { name: string; contract_kind: string | null } | null } | null;
      const rates = row?.team_id ? await supabase.from("finance_team_defaults").select("valid_from, tax_rate").eq("team_id", row.team_id) : { data: [], error: null };
      if (rates.error) throw rates.error;
      return { clientName: row?.client?.name ?? null, clientKind: row?.client?.contract_kind ?? null, taxRates: (rates.data ?? []) as { valid_from: string; tax_rate: number | null }[] };
    },
  });
}

/** Parcelas de faturamento do projeto (uma linha por parcela/mês). */
export function useProjectRevenues(projectId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["finance-table", "project-revenues", projectId, user?.id],
    enabled: !!user && !!projectId,
    retry: false,
    queryFn: async () => {
      const { data, error } = await (supabase.from("finance_revenues") as any).select("*").eq("project_id", projectId).order("competence", { ascending: true }).order("due_date", { ascending: true, nullsFirst: true });
      if (error) throw error;
      return data as any[];
    },
  });
}

/** Resumo do faturamento do projeto por modelo (valor global, referência mensal, vigência). */
export function useProjectBilling(projectId: string, enabled = true) {
  const rows = useProjectRevenues(enabled ? projectId : "");
  const ctx = useProjectBillingContext(enabled ? projectId : "");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  return useMemo(() => (rows.data && ctx.data ? projectBilling(rows.data, ctx.data.clientKind, today) : null), [rows.data, ctx.data, today]);
}

type Edit =
  | { key: string; mode: "monthly"; monthly: string; duration: string; unit: ContractUnit; from: string }
  | { key: string; mode: "total"; total: string; duration: string; unit: ContractUnit; from: string }
  | { key: string; mode: "global" };

/**
 * Faturamento de um projeto, em dois modelos (reunião de 16/12/2026):
 * mensal — fee com faturamento bruto por mês; global — projeto sazonal com valor total, vigência e parcelas com data.
 * Tudo é guardado como parcelas por mês, então os totais de cada período somam só as parcelas daquele período.
 * Alíquota, margem e rateio vêm sempre dos valores da equipe.
 */
export function ProjectRevenue({ projectId, teamId, canManage }: { projectId: string; teamId: string | null; canManage: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const ctx = useProjectBillingContext(projectId);
  const clientKind = ctx.data?.clientKind ?? null;
  const taxRates = ctx.data?.taxRates ?? [];
  const [picked, setPicked] = useState<BillingModel | null>(null);
  const model: BillingModel = picked ?? billingModelOf(null, clientKind);
  const [f, setF] = useState({ start: today, monthly: "", duration: "", unit: "months" as ContractUnit, description: "", parent: "" });
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [formKey, setFormKey] = useState(0);
  const dur = Math.max(0, Math.floor(Number(f.duration) || 0));
  const months = f.unit === "years" ? dur * 12 : dur;
  const plan = useMemo(() => monthlyContract(Number(f.monthly) || 0, f.start, months), [f.monthly, f.start, months]);
  const oneMonth = isSingleMonth(plan.rows);

  const list = useProjectRevenues(projectId);
  const closedQ = useQuery({
    queryKey: ["finance-table", "closed-periods", teamId, user?.id],
    enabled: !!user && !!teamId,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_periods").select("competence").eq("team_id", teamId!);
      if (error) throw error;
      return new Set((data ?? []).map((r: any) => `${String(r.competence).substring(0, 7)}-01`));
    },
  });
  const closed = closedQ.data ?? new Set<string>();
  const isClosed = (c: string) => closed.has(`${String(c).substring(0, 7)}-01`);
  const totals = useMemo(() => {
    let forecast = 0, realized = 0;
    for (const r of list.data ?? []) { const c = Math.round(Number(r.gross_amount) * 100); forecast += c; if (r.status === "realized") realized += c; }
    return { forecast: forecast / 100, realized: realized / 100 };
  }, [list.data]);
  const billing = useMemo(() => projectBilling(list.data ?? [], clientKind, today), [list.data, clientKind, today]);
  const groups = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const r of list.data ?? []) { const k = r.contract_id ?? `single:${r.id}`; m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()].map(([key, rows]) => ({ key, rows, head: rows[0] }))
      .sort((a, b) => String(b.head.contract_start ?? b.head.competence).localeCompare(String(a.head.contract_start ?? a.head.competence)));
  }, [list.data]);
  const mains = groups.filter((g) => !g.head.parent_contract_id || !groups.some((x) => x.key === g.head.parent_contract_id));
  const childrenOf = (k: string) => groups.filter((g) => g.head.parent_contract_id === k);
  const parents = mains.filter((g) => g.head.contract_id).map((g) => ({ key: g.key, label: g.head.description || "Contrato" }));

  const addMonthly = useFinanceMutation(async () => {
    if (!plan.rows.length) throw new Error("INVALID");
    const contractId = crypto.randomUUID();
    const rows = plan.rows.map((p) => ({
      team_id: teamId!, project_id: projectId, competence: p.competence, gross_amount: p.amount,
      description: f.description || null, created_by: user!.id, contract_id: contractId, billing_model: "monthly",
      contract_total: plan.total, contract_start: f.start, contract_duration: dur, contract_unit: f.unit, parent_contract_id: f.parent || null,
    }));
    const { error } = await supabase.from("finance_revenues").insert(rows as any);
    if (error) throw error;
  });
  const saveGlobal = useFinanceMutation(async ({ contractId, v }: { contractId: string | null; v: GlobalContractValues }) => {
    const { error } = await (supabase.rpc as any)("finance_save_global_contract", {
      _project_id: projectId, _contract_id: contractId, _total: v.total, _signed: v.signed, _delivery: v.delivery,
      _description: v.description || null, _parent: v.parent || null,
      _rows: v.parcels.map((p) => ({ due_date: p.due_date, amount: p.amount, status: p.status ?? "forecast", realized_at: p.realized_at ?? null })),
    });
    if (error) throw error;
  });
  const del = useFinanceMutation(async (key: string) => {
    if (key.startsWith("single:")) {
      const { error } = await supabase.from("finance_revenues").delete().eq("id", key.slice(7));
      if (error) throw error;
      return 0;
    }
    const { data, error } = await (supabase.rpc as any)("finance_delete_contract", { _contract_id: key });
    if (error) throw error;
    return Number(data) || 0;
  });
  const amend = useFinanceMutation(async () => {
    if (!edit || edit.mode === "global") return;
    const g = groups.find((x) => x.key === edit.key)!;
    const nd = Math.max(0, Math.floor(Number(edit.duration) || 0));
    const cur = g.rows.map((r) => ({ competence: String(r.competence).substring(0, 10), amount: Number(r.gross_amount) }));
    let total: number; let rows: { competence: string; amount: number }[];
    if (edit.mode === "monthly") {
      const a = amendMonthly(cur, closed, Number(edit.monthly) || 0, g.head.contract_start, edit.unit === "years" ? nd * 12 : nd, `${edit.from}-01`);
      total = a.total; rows = a.rows;
    } else {
      total = Number(edit.total) || 0;
      rows = amendContract(cur, closed, total, g.head.contract_start, nd, edit.unit, `${edit.from}-01`).rows;
    }
    const { error } = await (supabase.rpc as any)("finance_amend_contract", {
      _contract_id: g.key, _total: total, _duration: nd, _unit: edit.unit, _effective_from: `${edit.from}-01`, _rows: rows,
    });
    if (error) throw error;
  });
  const mark = useFinanceMutation(async ({ id, realized }: { id: string; realized: boolean }) => {
    const { error } = await (supabase.from("finance_revenues") as any)
      .update({ status: realized ? "realized" : "forecast", realized_at: realized ? today : null }).eq("id", id);
    if (error) throw error;
  });
  const fail = (e: any) => { const m = String(e?.message);
    toast({ title: m.includes("PERIOD_CLOSED") ? "Este mês já está fechado e não pode ser alterado."
      : m.includes("BALANCE_NEGATIVE") ? "O novo valor é menor do que o já lançado nos meses mantidos."
      : m.includes("NO_OPEN_MONTHS") ? "Não há mês aberto no novo período para receber a alteração."
      : m.includes("AMOUNT_MISMATCH") ? "A soma das parcelas precisa ser igual ao valor global."
      : m.includes("INVALID_ROWS") ? "Confira as datas e os valores das parcelas."
      : m.includes("FORBIDDEN") ? "Você não tem permissão para lançar faturamento."
      : "Não foi possível salvar.", variant: "destructive" }); };

  const startEdit = (key: string, rows: any[], head: any, groupModel: BillingModel) => {
    if (edit?.key === key) { setEdit(null); return; }
    if (groupModel === "global") { setEdit({ key, mode: "global" }); return; }
    const from = today.substring(0, 7);
    if (head.contract_unit === "days") setEdit({ key, mode: "total", total: String(head.contract_total), duration: String(head.contract_duration), unit: head.contract_unit, from });
    else setEdit({ key, mode: "monthly", monthly: String(rows[rows.length - 1].gross_amount), duration: String(head.contract_duration), unit: head.contract_unit, from });
  };
  /** Parcelas em aberto de um contrato, como ponto de partida do editor global. */
  const openParcels = (rows: any[], signed: string): Parcel[] => rows.filter((r) => !isClosed(r.competence)).map((r) => {
    const c = String(r.competence).substring(0, 10);
    return { due_date: r.due_date ? String(r.due_date).substring(0, 10) : c < signed ? signed : c, amount: Number(r.gross_amount), status: r.status, realized_at: r.realized_at };
  });

  return (
    <div className="space-y-4 pt-2">
      {canManage && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="text-xs font-medium text-muted-foreground">Novo contrato</p>
            <div role="radiogroup" aria-label="Modelo de faturamento" className="flex overflow-hidden rounded-md border">
              {(["monthly", "global"] as BillingModel[]).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={model === m} onClick={() => setPicked(m)}
                  className={cn("flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    model === m ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}>
                  {m === "monthly" ? <Repeat className="h-3.5 w-3.5" /> : <CalendarRange className="h-3.5 w-3.5" />}{BILLING_MODEL_LABEL[m].long}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {ctx.data?.clientName
                ? clientKind ? `Cliente ${ctx.data.clientName} é ${KIND_TEXT[clientKind] ?? clientKind}: sugerido ${BILLING_MODEL_LABEL[billingModelOf(null, clientKind)].short.toLowerCase()}.` : `Cliente ${ctx.data.clientName} ainda sem tipo de contrato (Sazonal ou Fee mensal) no cadastro.`
                : "Projeto sem cliente vinculado: escolha o modelo."}
            </p>
          </div>

          {model === "global" ? (
            <GlobalContractEditor key={`new-${formKey}`} today={today} taxRates={taxRates} parents={parents} busy={saveGlobal.isPending} submitLabel="Lançar projeto"
              onSubmit={(v) => saveGlobal.mutate({ contractId: null, v }, { onSuccess: () => { toast({ title: "Projeto lançado", description: `Valor global ${formatBRL(v.total)} em ${v.parcels.length} parcela(s).` }); setFormKey(formKey + 1); list.refetch(); }, onError: fail })} />
          ) : (
            <form className="grid overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1fr)_17rem]" onSubmit={(e) => { e.preventDefault();
              addMonthly.mutate(undefined, { onSuccess: () => { toast({ title: "Contrato lançado" }); setF({ ...f, monthly: "", duration: "", description: "" }); list.refetch(); }, onError: fail }); }}>
              <div className="space-y-4 p-4">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Faturamento bruto mensal</p>
                  <CurrencyInput value={f.monthly} onValueChange={(v) => setF({ ...f, monthly: v })} required aria-label="Faturamento bruto mensal" className="h-12 [&_input]:text-2xl" />
                  <p className="mt-1 text-[11px] text-muted-foreground">Valor de cada mês do contrato, antes do imposto da equipe.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
                  <div className="space-y-1 min-w-0">
                    <span className="text-xs font-medium leading-none">Duração do contrato</span>
                    <div className="flex h-10 items-stretch overflow-hidden rounded-md border bg-background transition-shadow focus-within:ring-2 focus-within:ring-ring">
                      <input type="number" min={1} step={1} required aria-label="Duração"
                        value={f.duration} placeholder="0"
                        onChange={(e) => setF({ ...f, duration: e.target.value === "" ? "" : String(Number(e.target.value) || 0) })}
                        className="w-14 shrink-0 border-r bg-transparent text-center text-sm font-semibold tabular-nums focus:outline-none" />
                      <div role="radiogroup" aria-label="Contar em" className="flex flex-1">
                        {MONTHLY_UNITS.map((u) => (
                          <button key={u.v} type="button" role="radio" aria-checked={f.unit === u.v} onClick={() => setF({ ...f, unit: u.v })}
                            className={cn("flex-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                              f.unit === u.v ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}>{u.label}</button>
                        ))}
                      </div>
                    </div>
                    {plan.rows.length > 0 && <p className="text-[11px] text-muted-foreground">Termina em {br(contractEnd(f.start, dur, f.unit))}.</p>}
                  </div>
                  <Field label="Início"><Input type="date" value={f.start} required aria-label="Início" onChange={(e) => setF({ ...f, start: e.target.value })} className="h-10" /></Field>
                </div>
                <Field label="Descrição"><Input value={f.description} placeholder="Ex.: contrato de manutenção" onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
                {parents.length > 0 && (
                  <Field label="Tipo">
                    <select aria-label="Tipo de contrato" value={f.parent} onChange={(e) => setF({ ...f, parent: e.target.value })}
                      className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                      <option value="">Contrato próprio (simultâneo)</option>
                      {parents.map((g) => <option key={g.key} value={g.key}>Adicional a: {g.label}</option>)}
                    </select>
                  </Field>
                )}
              </div>

              <aside className="flex flex-col gap-3 border-t bg-muted/30 p-4 lg:border-l lg:border-t-0">
                <p className="text-xs font-medium text-muted-foreground">Como vai entrar no financeiro</p>
                {plan.rows.length ? (<>
                  <div>
                    <p className="text-2xl font-semibold tabular-nums leading-none">{formatBRL(Number(f.monthly) || 0)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">por mês · {mm(plan.rows[0].competence)} a {mm(plan.rows[plan.rows.length - 1].competence)}</p>
                  </div>
                  <dl className="space-y-1 text-xs">
                    <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Meses</dt><dd className="tabular-nums font-medium">{plan.rows.length}</dd></div>
                    <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Total do contrato</dt><dd className="tabular-nums font-medium">{formatBRL(plan.total)}</dd></div>
                    {(() => { const rate = taxRateFor(plan.rows[0].competence, taxRates); return rate == null ? null : (
                      <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Imposto por mês ({pct(rate)})</dt><dd className="tabular-nums font-medium">{formatBRL(parcelTax(Number(f.monthly) || 0, rate))}</dd></div>); })()}
                  </dl>
                  <p className="text-[11px] text-muted-foreground">O mesmo valor entra em cada mês. O total é só a soma dos meses.</p>
                </>) : <p className="text-sm text-muted-foreground">Informe o valor mensal e a duração.</p>}
                {oneMonth && <SingleMonthWarning competence={plan.rows[0].competence} />}
                <Button type="submit" className="mt-auto w-full" disabled={addMonthly.isPending || !plan.rows.length}>Lançar contrato</Button>
              </aside>
            </form>
          )}
        </div>
      )}

      <section className="space-y-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <OpsLabel>Faturamento do projeto</OpsLabel>
          {groups.length > 0 && (
            <p className="text-xs text-muted-foreground">Previsto no contrato <b className="tabular-nums text-foreground">{formatBRL(totals.forecast)}</b> · Realizado <b className="tabular-nums text-foreground">{formatBRL(totals.realized)}</b></p>
          )}
        </div>
        {billing.model && (
          <dl aria-label="Referência do faturamento" className="grid overflow-hidden rounded-xl border sm:grid-cols-2">
            {(billing.model === "global" || billing.model === "mixed") && (
              <div className="px-4 py-3 sm:[&:not(:first-child)]:border-l">
                <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Valor global do projeto</dt>
                <dd className="text-xl font-semibold tabular-nums">{formatBRL(billing.globalTotal)}</dd>
                <dd className="text-xs text-muted-foreground">{billing.signed && billing.delivery ? `Vigência de ${br(billing.signed)} a ${br(billing.delivery)}` : "Projeto sazonal"}</dd>
              </div>
            )}
            {(billing.model === "monthly" || billing.model === "mixed") && (
              <div className="px-4 py-3 sm:[&:not(:first-child)]:border-l">
                <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Faturamento bruto mensal</dt>
                <dd className="text-xl font-semibold tabular-nums">{formatBRL(billing.monthlyReference ?? 0)}</dd>
                <dd className="text-xs text-muted-foreground">{billing.referenceMonth ? `Referência de ${mmFull(billing.referenceMonth)}` : "Contrato mensal"}</dd>
              </div>
            )}
          </dl>
        )}
        {list.isError ? (
          <p role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4" />Não foi possível carregar o faturamento.
            <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => list.refetch()}>Tentar de novo</Button>
          </p>
        ) : !groups.length ? <p className="text-sm text-muted-foreground">Nenhum faturamento lançado para este projeto.</p> : (
          <ul className="divide-y rounded-xl border">{mains.flatMap((g) => [g, ...childrenOf(g.key)]).map(({ key, rows, head }) => {
            const isContract = !!head.contract_id;
            const isChild = !!head.parent_contract_id && groups.some((x) => x.key === head.parent_contract_id);
            const gModel = billingModelOf(head.billing_model, clientKind);
            const isGlobal = isContract && gModel === "global";
            const sum = rows.reduce((s, r) => s + Math.round(Number(r.gross_amount) * 100), 0) / 100;
            const closedRows = rows.filter((r) => isClosed(r.competence));
            const editing = edit?.key === key ? edit : null;
            const single = isContract && !isGlobal && isSingleMonth(rows);
            const range = monthlyRange(rows.map((r) => ({ amount: Number(r.gross_amount) })));
            const end = isContract ? contractEnd(head.contract_start, head.contract_duration, head.contract_unit) : null;
            const amended = editing && editing.mode === "total" ? splitContract(Number(editing.total) || 0, head.contract_start, Math.max(0, Math.floor(Number(editing.duration) || 0)), editing.unit) : [];
            return (
              <li key={key} className={cn("p-3 text-sm", isChild && "pl-8 bg-muted/20")}>
                <div className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {isChild && <span className="mr-1 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary">Adicional</span>}
                    {head.description || (isGlobal ? "Projeto" : "Faturamento")}
                    {isContract && <span className="ml-1.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">{BILLING_MODEL_LABEL[gModel].short}</span>}
                    {single && <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-400">Valor em um único mês</span>}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {!isContract ? `${mm(String(head.competence))} · lançamento mensal`
                      : isGlobal ? `Assinatura ${br(head.contract_start)} · entrega final ${br(end!)} · ${rows.length} ${rows.length === 1 ? "parcela" : "parcelas"}${closedRows.length ? ` · ${closedRows.length} em mês fechado` : ""}`
                      : `${head.contract_duration} ${unitLabel(head.contract_unit, head.contract_duration)} · ${br(head.contract_start)} até ${br(end!)} · ${rows.length} ${rows.length === 1 ? "mês" : "meses"}${closedRows.length ? ` · ${closedRows.length} fechado${closedRows.length > 1 ? "s" : ""}` : ""}`}
                  </span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  {isGlobal ? (
                    <span className="mr-1 text-right leading-tight">
                      <span className="block tabular-nums font-semibold">{formatBRL(Number(head.contract_total ?? sum))}</span>
                      <span className="block text-[11px] text-muted-foreground">valor global</span>
                    </span>
                  ) : isContract && !single && range ? (
                    <span className="mr-1 text-right leading-tight">
                      <span className="block tabular-nums font-semibold">{range.min === range.max ? formatBRL(range.min) : `${formatBRL(range.min)} a ${formatBRL(range.max)}`}<span className="text-xs font-normal text-muted-foreground">/mês</span></span>
                      <span className="block text-[11px] tabular-nums text-muted-foreground">total {formatBRL(Number(head.contract_total))}</span>
                    </span>
                  ) : <span className="tabular-nums font-semibold">{formatBRL(isContract ? Number(head.contract_total) : sum)}</span>}
                  <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={isGlobal ? "Ver parcelas" : "Ver meses"} aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}><ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open === key && "rotate-180")} /></Button>
                  {canManage && isContract && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={isGlobal ? "Alterar parcelas" : "Alterar contrato"} onClick={() => startEdit(key, rows, head, gModel)}><Pencil className="h-3.5 w-3.5" /></Button>}
                  {canManage && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remover faturamento" onClick={() => del.mutate(key, {
                    onSuccess: (kept: any) => { if (kept) toast({ title: `${kept} ${kept === 1 ? "mês fechado foi mantido" : "meses fechados foram mantidos"}`, description: "Meses fechados não podem ser removidos." }); list.refetch(); }, onError: fail })}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </span>
                </div>
                {isGlobal && Math.abs(sum - Number(head.contract_total ?? sum)) > 0.004 && (
                  <p role="alert" className="mt-2 flex items-center gap-1.5 text-xs text-destructive"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />As parcelas somam {formatBRL(sum)}, diferente do valor global. Altere as parcelas para corrigir.</p>
                )}
                {editing?.mode === "global" && (
                  <div className="mt-3">
                    <GlobalContractEditor today={today} taxRates={taxRates} busy={saveGlobal.isPending} submitLabel="Salvar parcelas" onCancel={() => setEdit(null)}
                      kept={closedRows.map((r) => ({ competence: String(r.competence).substring(0, 10), amount: Number(r.gross_amount) }))}
                      initial={{ total: Number(head.contract_total ?? sum), signed: String(head.contract_start).substring(0, 10), delivery: end!, description: head.description ?? "", parcels: openParcels(rows, String(head.contract_start).substring(0, 10)) }}
                      onSubmit={(v) => saveGlobal.mutate({ contractId: key, v }, { onSuccess: () => { toast({ title: "Projeto alterado", description: closedRows.length ? "Parcelas de meses fechados foram mantidas." : `Valor global ${formatBRL(v.total)} em ${v.parcels.length} parcela(s).` }); setEdit(null); list.refetch(); }, onError: fail })} />
                  </div>
                )}
                {editing && editing.mode !== "global" && (
                  <form className="mt-3 grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-4 sm:items-end" onSubmit={(e) => { e.preventDefault();
                    amend.mutate(undefined, { onSuccess: () => { toast({ title: "Contrato alterado", description: "Meses fechados foram mantidos." }); setEdit(null); list.refetch(); }, onError: fail }); }}>
                    {editing.mode === "monthly"
                      ? <Field label="Novo valor mensal"><CurrencyInput value={editing.monthly} onValueChange={(v) => setEdit({ ...editing, monthly: v })} aria-label="Novo valor mensal" /></Field>
                      : <Field label="Novo valor total"><CurrencyInput value={editing.total} onValueChange={(v) => setEdit({ ...editing, total: v })} aria-label="Novo valor total" /></Field>}
                    <Field label="Nova duração"><div className="flex gap-1">
                      <Input type="number" min={1} aria-label="Nova duração" value={editing.duration} onChange={(e) => setEdit({ ...editing, duration: e.target.value })} className="w-16" />
                      <select aria-label="Unidade" value={editing.unit} onChange={(e) => setEdit({ ...editing, unit: e.target.value as ContractUnit })} className="h-10 flex-1 rounded-md border bg-background px-2 text-sm">
                        {(editing.mode === "monthly" ? MONTHLY_UNITS : ALL_UNITS).map((u) => <option key={u.v} value={u.v}>{u.label}</option>)}</select></div></Field>
                    <Field label="Vale a partir de"><Input type="month" aria-label="Vale a partir de" value={editing.from} onChange={(e) => setEdit({ ...editing, from: e.target.value })} /></Field>
                    <div className="flex gap-2"><Button type="submit" size="sm" disabled={amend.isPending}>Salvar alteração</Button><Button type="button" size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button></div>
                    {isSingleMonth(amended) && <SingleMonthWarning competence={amended[0].competence} className="sm:col-span-4" />}
                    <p className="text-xs text-muted-foreground sm:col-span-4">
                      {editing.mode === "monthly" ? "O novo valor entra em cada mês em aberto a partir do mês escolhido; os meses anteriores não mudam. " : ""}
                      É um projeto de valor fechado, com parcelas em datas certas?{" "}
                      <button type="button" className="font-medium underline underline-offset-2" onClick={() => setEdit({ key, mode: "global" })}>Tratar como valor global</button>
                    </p>
                  </form>
                )}
                {open === key && (
                  <ul className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{rows.map((r) => {
                    const done = r.status === "realized"; const locked = isClosed(r.competence);
                    const rate = taxRateFor(String(r.competence), taxRates);
                    return (
                      <li key={r.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs">
                        <span className="min-w-0 tabular-nums">
                          {isGlobal && r.due_date ? br(String(r.due_date)) : mm(String(r.competence))} · {formatBRL(Number(r.gross_amount))}
                          {rate != null && <span className="block text-[11px] text-muted-foreground">imposto {pct(rate)} · {formatBRL(parcelTax(Number(r.gross_amount), rate))}</span>}
                        </span>
                        <span className="flex items-center gap-1">
                          {locked && <Lock className="h-3 w-3 text-muted-foreground" aria-label="Mês fechado" />}
                          <button type="button" disabled={!canManage || locked || mark.isPending} aria-pressed={done}
                            onClick={() => mark.mutate({ id: r.id, realized: !done }, { onSuccess: () => list.refetch(), onError: fail })}
                            className={cn("flex items-center gap-1 rounded-full px-2 py-0.5 font-medium", done ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground", canManage && !locked && "hover:ring-1 hover:ring-border")}>
                            {done && <Check className="h-3 w-3" />}{done ? "Realizado" : "Previsto"}</button>
                        </span>
                      </li>);
                  })}</ul>
                )}
              </li>);
          })}</ul>
        )}
      </section>
    </div>
  );
}
