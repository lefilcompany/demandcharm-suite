import { CurrencyInput } from "@/components/ui/currency-input";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Trash2, Pencil, ChevronDown, Check, Lock, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OpsLabel } from "@/components/ops/OpsParts";
import { formatBRL } from "@/lib/finance/engine";
import { useFinanceMutation } from "@/hooks/useFinance";
import { splitContract, contractEnd, periodValue, unitLabel, amendContract, isSingleMonth, monthlyRange, type ContractUnit } from "@/lib/finance/revenueContract";
import { cn } from "@/lib/utils";

const Field = ({ label, children }: { label: string; children: React.ReactNode }) =>
  <label className="block space-y-1 min-w-0"><span className="text-xs font-medium leading-none">{label}</span>{children}</label>;

const UNITS: { v: ContractUnit; label: string }[] = [{ v: "days", label: "Dias" }, { v: "months", label: "Meses" }, { v: "years", label: "Anos" }];
const br = (iso: string) => `${iso.substring(8, 10)}/${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const mm = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(2, 4)}`;
const mmFull = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
/** Shown whenever a whole contract would land in one month, so a total is never read as monthly revenue. */
const SingleMonthWarning = ({ competence, className }: { competence: string; className?: string }) => (
  <p role="alert" className={cn("flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-800 dark:text-amber-300", className)}>
    <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
    <span>Todo o valor entra em {mmFull(competence)}. Se o contrato dura mais, informe a duração.</span>
  </p>
);

/**
 * Contract revenue for one project: total value + duration (days, months or years),
 * stored as monthly installments so every finance number keeps summing per month.
 * Tax rate, margin and allocation always come from the team's values.
 */
export function ProjectRevenue({ projectId, teamId, canManage }: { projectId: string; teamId: string | null; canManage: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const today = new Date().toISOString().substring(0, 10);
  const [f, setF] = useState({ start: today, total: "", duration: "", unit: "months" as ContractUnit, description: "", parent: "" });
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ key: string; total: string; duration: string; unit: ContractUnit; from: string } | null>(null);
  const dur = Math.max(0, Math.floor(Number(f.duration) || 0));
  const total = Number(f.total) || 0;
  const plan = useMemo(() => (f.start ? splitContract(total, f.start, dur, f.unit) : []), [total, f.start, dur, f.unit]);
  const oneMonth = isSingleMonth(plan);

  const list = useQuery({
    queryKey: ["finance-table", "project-revenues", projectId, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await (supabase.from("finance_revenues") as any).select("*").eq("project_id", projectId).order("competence", { ascending: true });
      if (error) throw error;
      return data as any[];
    },
  });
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
  const groups = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const r of list.data ?? []) { const k = r.contract_id ?? `single:${r.id}`; m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()].map(([key, rows]) => ({ key, rows, head: rows[0] }))
      .sort((a, b) => String(b.head.contract_start ?? b.head.competence).localeCompare(String(a.head.contract_start ?? a.head.competence)));
  }, [list.data]);
  const mains = groups.filter((g) => !g.head.parent_contract_id || !groups.some((x) => x.key === g.head.parent_contract_id));
  const childrenOf = (k: string) => groups.filter((g) => g.head.parent_contract_id === k);

  const add = useFinanceMutation(async () => {
    if (!plan.length) throw new Error("INVALID");
    const contractId = crypto.randomUUID();
    const rows = plan.map((p) => ({
      team_id: teamId!, project_id: projectId, competence: p.competence, gross_amount: p.amount,
      description: f.description || null, created_by: user!.id, contract_id: contractId,
      contract_total: total, contract_start: f.start, contract_duration: dur, contract_unit: f.unit, parent_contract_id: f.parent || null,
    }));
    const { error } = await supabase.from("finance_revenues").insert(rows as any);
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
    const g = groups.find((x) => x.key === edit!.key)!;
    const nd = Math.max(0, Math.floor(Number(edit!.duration) || 0));
    const cur = g.rows.map((r) => ({ competence: String(r.competence).substring(0, 10), amount: Number(r.gross_amount) }));
    const { rows } = amendContract(cur, closed, Number(edit!.total) || 0, g.head.contract_start, nd, edit!.unit, `${edit!.from}-01`);
    const { error } = await (supabase.rpc as any)("finance_amend_contract", {
      _contract_id: g.key, _total: Number(edit!.total) || 0, _duration: nd, _unit: edit!.unit, _effective_from: `${edit!.from}-01`, _rows: rows,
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
      : m.includes("NO_OPEN_MONTHS") ? "Não há mês aberto no novo período para receber a diferença."
      : "Não foi possível salvar.", variant: "destructive" }); };

  return (
    <div className="space-y-4 pt-2">
      {canManage && (
        <form className="grid overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1fr)_17rem]" onSubmit={(e) => { e.preventDefault();
          add.mutate(undefined, { onSuccess: () => { toast({ title: "Contrato lançado" }); setF({ ...f, total: "", duration: "", description: "" }); list.refetch(); }, onError: fail }); }}>
          <div className="space-y-4 p-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Novo contrato</p>
              <Field label=""><CurrencyInput value={f.total} onValueChange={(v) => setF({ ...f, total: v })} required aria-label="Valor total do contrato" className="h-12 [&_input]:text-2xl" /></Field>
              <p className="mt-1 text-[11px] text-muted-foreground">Valor total do contrato, antes do imposto da equipe.</p>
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
                    {UNITS.map((u) => (
                      <button key={u.v} type="button" role="radio" aria-checked={f.unit === u.v} onClick={() => setF({ ...f, unit: u.v })}
                        className={cn("flex-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          f.unit === u.v ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}>{u.label}</button>
                    ))}
                  </div>
                </div>
                {plan.length > 0 && <p className="text-[11px] text-muted-foreground">Termina em {br(contractEnd(f.start, dur, f.unit))}.</p>}
              </div>
              <Field label="Início"><Input type="date" value={f.start} required aria-label="Início" onChange={(e) => setF({ ...f, start: e.target.value })} className="h-10" /></Field>
            </div>
            <Field label="Descrição"><Input value={f.description} placeholder="Ex.: contrato de manutenção" onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            {mains.some((g) => g.head.contract_id) && (
              <Field label="Tipo">
                <select aria-label="Tipo de contrato" value={f.parent} onChange={(e) => setF({ ...f, parent: e.target.value })}
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                  <option value="">Contrato próprio (simultâneo)</option>
                  {mains.filter((g) => g.head.contract_id).map((g) => <option key={g.key} value={g.key}>Adicional a: {g.head.description || "Contrato"}</option>)}
                </select>
              </Field>
            )}
          </div>

          <aside className="flex flex-col gap-3 border-t bg-muted/30 p-4 lg:border-l lg:border-t-0">
            <p className="text-xs font-medium text-muted-foreground">Como vai entrar no financeiro</p>
            {plan.length ? (<>
              <div>
                <p className="text-2xl font-semibold tabular-nums leading-none">{formatBRL(periodValue(total, dur))}</p>
                <p className="mt-1 text-xs text-muted-foreground">por {unitLabel(f.unit, 1)} · até {br(contractEnd(f.start, dur, f.unit))}</p>
              </div>
              <div className="flex h-16 items-end gap-px" aria-label="Valor de cada mês">
                {(() => { const max = Math.max(...plan.map((p) => p.amount)); return plan.slice(0, 36).map((p) => (
                  <div key={p.competence} title={`${mm(p.competence)} · ${formatBRL(p.amount)}`} className="min-w-[3px] flex-1 rounded-t-sm bg-primary/70" style={{ height: `${Math.max(8, (p.amount / max) * 100)}%` }} />)); })()}
              </div>
              <div className="flex justify-between text-[10px] uppercase tracking-wide text-muted-foreground"><span>{mm(plan[0].competence)}</span><span>{plan.length} {plan.length === 1 ? "mês" : "meses"}</span><span>{mm(plan[plan.length - 1].competence)}</span></div>
              <p className="text-[11px] text-muted-foreground">{f.unit === "days" ? "Dividido pelos dias; cada mês recebe os dias que caem nele." : "Dividido igualmente e lançado mês a mês."}</p>
            </>) : <p className="text-sm text-muted-foreground">Informe o valor e a duração para ver a divisão por mês.</p>}
            {oneMonth && <SingleMonthWarning competence={plan[0].competence} />}
            <Button type="submit" className="mt-auto w-full" disabled={add.isPending || !plan.length}>{oneMonth ? "Lançar tudo em um mês" : "Lançar contrato"}</Button>
          </aside>
        </form>
      )}
      <section className="space-y-1">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <OpsLabel>Faturamento do projeto</OpsLabel>
          {groups.length > 0 && (
            <p className="text-xs text-muted-foreground">Previsto no contrato <b className="tabular-nums text-foreground">{formatBRL(totals.forecast)}</b> · Realizado <b className="tabular-nums text-foreground">{formatBRL(totals.realized)}</b></p>
          )}
        </div>
        {!groups.length ? <p className="text-sm text-muted-foreground">Nenhum faturamento lançado para este projeto.</p> : (
          <ul className="divide-y rounded-xl border">{mains.flatMap((g) => [g, ...childrenOf(g.key)]).map(({ key, rows, head }) => {
            const isContract = !!head.contract_id;
            const isChild = !!head.parent_contract_id && groups.some((x) => x.key === head.parent_contract_id);
            const sum = rows.reduce((s, r) => s + Number(r.gross_amount), 0);
            const closedCount = rows.filter((r) => isClosed(r.competence)).length;
            const editing = edit?.key === key;
            const single = isContract && isSingleMonth(rows);
            const range = monthlyRange(rows.map((r) => ({ amount: Number(r.gross_amount) })));
            const amended = editing && isContract ? splitContract(Number(edit.total) || 0, head.contract_start, Math.max(0, Math.floor(Number(edit.duration) || 0)), edit.unit) : [];
            return (
              <li key={key} className={cn("p-3 text-sm", isChild && "pl-8 bg-muted/20")}>
                <div className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{isChild && <span className="mr-1 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary">Adicional</span>}{head.description || "Faturamento"}{single && <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-400">Valor em um único mês</span>}</span>
                  <span className="block text-xs text-muted-foreground">
                    {isContract
                      ? `${head.contract_duration} ${unitLabel(head.contract_unit, head.contract_duration)} · ${br(head.contract_start)} até ${br(contractEnd(head.contract_start, head.contract_duration, head.contract_unit))} · ${rows.length} ${rows.length === 1 ? "mês" : "meses"}${closedCount ? ` · ${closedCount} fechado${closedCount > 1 ? "s" : ""}` : ""}`
                      : `${mm(String(head.competence))} · lançamento mensal`}
                  </span>
                </span>
                <span className="flex items-center gap-1 shrink-0">{isContract && !single && range ? (
                    <span className="mr-1 text-right leading-tight">
                      <span className="block tabular-nums font-semibold">{range.min === range.max ? formatBRL(range.min) : `${formatBRL(range.min)} a ${formatBRL(range.max)}`}<span className="text-xs font-normal text-muted-foreground">/mês</span></span>
                      <span className="block text-[11px] tabular-nums text-muted-foreground">total {formatBRL(Number(head.contract_total))}</span>
                    </span>
                  ) : <span className="tabular-nums font-semibold">{formatBRL(isContract ? Number(head.contract_total) : sum)}</span>}
                  <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Ver meses" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}><ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open === key && "rotate-180")} /></Button>
                  {canManage && isContract && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Alterar contrato"
                    onClick={() => setEdit(editing ? null : { key, total: String(head.contract_total), duration: String(head.contract_duration), unit: head.contract_unit, from: today.substring(0, 7) })}><Pencil className="h-3.5 w-3.5" /></Button>}
                  {canManage && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remover faturamento" onClick={() => del.mutate(key, {
                    onSuccess: (kept: any) => { if (kept) toast({ title: `${kept} ${kept === 1 ? "mês fechado foi mantido" : "meses fechados foram mantidos"}`, description: "Meses fechados não podem ser removidos." }); list.refetch(); }, onError: fail })}><Trash2 className="h-3.5 w-3.5" /></Button>}</span>
                </div>
                {editing && (
                  <form className="mt-3 grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-4 sm:items-end" onSubmit={(e) => { e.preventDefault();
                    amend.mutate(undefined, { onSuccess: () => { toast({ title: "Contrato alterado", description: "Meses fechados foram mantidos." }); setEdit(null); list.refetch(); }, onError: fail }); }}>
                    <Field label="Novo valor total"><CurrencyInput value={edit.total} onValueChange={(v) => setEdit({ ...edit, total: v })} aria-label="Novo valor total" /></Field>
                    <Field label="Nova duração"><div className="flex gap-1">
                      <Input type="number" min={1} aria-label="Nova duração" value={edit.duration} onChange={(e) => setEdit({ ...edit, duration: e.target.value })} className="w-16" />
                      <select aria-label="Unidade" value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value as ContractUnit })} className="h-10 flex-1 rounded-md border bg-background px-2 text-sm">
                        {UNITS.map((u) => <option key={u.v} value={u.v}>{u.label}</option>)}</select></div></Field>
                    <Field label="Vale a partir de"><Input type="month" aria-label="Vale a partir de" value={edit.from} onChange={(e) => setEdit({ ...edit, from: e.target.value })} /></Field>
                    <div className="flex gap-2"><Button type="submit" size="sm" disabled={amend.isPending}>Salvar alteração</Button><Button type="button" size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancelar</Button></div>
                    {isSingleMonth(amended) && <SingleMonthWarning competence={amended[0].competence} className="sm:col-span-4" />}
                  </form>
                )}
                {open === key && (
                  <ul className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{rows.map((r) => {
                    const done = r.status === "realized"; const locked = isClosed(r.competence);
                    return (
                      <li key={r.id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs">
                        <span className="tabular-nums">{mm(String(r.competence))} · {formatBRL(Number(r.gross_amount))}</span>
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
