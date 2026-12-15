import { useEffect, useMemo, useState } from "react";
import { Lock, Pencil, RefreshCw, RotateCcw, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useClosingHistory, useFinanceMutation, useMemberRateVersions, type MemberRate } from "@/hooks/useFinance";
import { canStartVersionIn, computeMonthlyCost, isSinceAlways, rateCostPerHour, resolveRateForMonth, type RateInputMode, type RateVersion } from "@/lib/finance/memberRate";
import {
  BENEFIT_KEYS, BENEFIT_LABEL, benefitsTotal, CHARGE_KEYS, CHARGE_LABEL, overridesFromDetail, resolveCharges,
  type BenefitKey, type ChargeKey, type EmploymentKind,
} from "@/lib/finance/cltCharges";
import { formatBRL } from "@/lib/finance/engine";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { OpsLabel } from "@/components/ops/OpsParts";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

const hrs = (h: number) => `${h.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
const monthLabel = (iso: string) => new Date(`${iso.substring(0, 10)}T12:00:00`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit" });
const curMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const KIND_LABEL: Record<EmploymentKind, string> = { clt: "CLT", pj: "PJ" };

type Form = {
  kind: EmploymentKind | ""; mode: RateInputMode; salary: string; hourly: string; hours: string; from: string; notes: string;
  benefits: Partial<Record<BenefitKey, string>>; overrides: Partial<Record<ChargeKey, string>>; editingId: string | null;
};

function toForm(v: RateVersion | null, rate: MemberRate | undefined, editing: boolean): Form {
  const kind = v?.employment_kind ?? "";
  const legacyBenefits = v && !v.benefits_detail && v.benefits > 0 ? { other: String(v.benefits) } : {};
  return {
    kind, mode: kind === "clt" ? "monthly" : (v?.input_mode ?? "monthly"),
    salary: v ? String(v.salary) : rate ? String(rate.monthly_cost) : "",
    hourly: v ? String(v.hourly_rate) : "",
    hours: String(v?.productive_hours ?? rate?.productive_hours ?? 160),
    from: editing && v && !isSinceAlways(v.valid_from) ? v.valid_from.substring(0, 7) : curMonth(),
    notes: editing ? v?.notes ?? "" : "",
    benefits: v?.benefits_detail ? Object.fromEntries(BENEFIT_KEYS.map((k) => [k, String(v.benefits_detail?.[k] ?? "")])) : legacyBenefits,
    overrides: overridesFromDetail(v?.salary ?? 0, v?.charges_detail),
    editingId: editing ? v?.id ?? null : null,
  };
}

/** Linha da tabela "Descrição | Valor", no formato da planilha de custo do funcionário. */
function Row({ id, label, hint, children }: { id: string; label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
      <label htmlFor={id} className="min-w-0 text-xs leading-tight">{label}{hint}</label>
      <div className="w-36 shrink-0">{children}</div>
    </div>
  );
}

/** Custo de uma pessoa: CLT (encargos automáticos, editáveis) ou PJ (sem encargos), com histórico de vigências editável. */
export function PersonCostEditor({ teamId, userId, rate, canEdit }: { teamId: string | null; userId: string; rate?: MemberRate; canEdit: boolean }) {
  const { user } = useAuth();
  const versions = useMemberRateVersions(teamId, userId);
  const closing = useClosingHistory(teamId, true);
  const closedMonths = useMemo(() => (closing.data?.periods ?? []).map((p) => p.competence), [closing.data]);
  const lastClosed = closedMonths.length ? [...closedMonths].sort().at(-1)! : null;
  const list = versions.data ?? [];
  const current = useMemo(() => resolveRateForMonth(list, `${curMonth()}-01`), [list]);
  const [form, setForm] = useState<Form>(() => toForm(null, rate, false));
  const [removing, setRemoving] = useState<RateVersion | null>(null);
  useEffect(() => { setForm(toForm(current, rate, false)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [userId, current?.id]);
  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const salary = Number(form.salary || 0);
  const charges = resolveCharges(salary, form.overrides);
  const benefits = benefitsTotal(form.benefits);
  const hourlyMode = form.kind === "pj" && form.mode === "hourly";
  const input = {
    input_mode: (hourlyMode ? "hourly" : "monthly") as RateInputMode,
    salary: hourlyMode ? 0 : salary,
    charges: form.kind === "clt" ? charges.total : 0,
    benefits: form.kind === "clt" ? benefits : 0,
    hourly_rate: hourlyMode ? Number(form.hourly || 0) : 0,
    productive_hours: Number(form.hours),
  };
  const total = computeMonthlyCost(input);
  const cph = rateCostPerHour(input);
  const editing = list.find((v) => v.id === form.editingId) ?? null;
  const keepsSentinel = !!editing && isSinceAlways(editing.valid_from);
  const fromOk = keepsSentinel || (/^\d{4}-\d{2}$/.test(form.from) && canStartVersionIn(`${form.from}-01`, closedMonths));
  const valid = !!form.kind && total > 0 && input.productive_hours > 0 && input.productive_hours <= 744 && fromOk;

  const save = useFinanceMutation(async () => {
    const row = {
      team_id: teamId!, user_id: userId, valid_from: keepsSentinel ? editing!.valid_from : `${form.from}-01`, ...input,
      employment_kind: form.kind as EmploymentKind,
      charges_detail: form.kind === "clt" ? charges.values : null,
      benefits_detail: form.kind === "clt" ? Object.fromEntries(BENEFIT_KEYS.map((k) => [k, Number(form.benefits[k] || 0)])) : null,
      notes: form.notes.trim() || null,
    };
    const { error } = form.editingId
      ? await supabase.from("finance_member_rate_versions").update(row).eq("id", form.editingId)
      : await supabase.from("finance_member_rate_versions").upsert({ ...row, created_by: user!.id }, { onConflict: "team_id,user_id,valid_from" });
    if (error) throw error;
  });
  const remove = useFinanceMutation(async (id: string) => {
    const { error } = await supabase.from("finance_member_rate_versions").delete().eq("id", id);
    if (error) throw error;
  });
  const explain = (err: any, fallback: string) =>
    /PERIOD_CLOSED/.test(err?.message ?? "") ? "Esse mês já está fechado e não pode ser alterado."
      : err?.code === "23505" ? "Já existe uma vigência começando nesse mês. Edite ou apague a outra." : fallback;

  const locked = (v: RateVersion) => !!lastClosed && v.valid_from.substring(0, 7) <= lastClosed.substring(0, 7);

  return (
    <>
      {canEdit ? (
        <form noValidate className="mt-5 space-y-3 rounded-xl border p-4" aria-label="Configurar custo da pessoa"
          onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(undefined, {
            onSuccess: () => { toast.success(form.editingId ? "Vigência atualizada" : "Custo salvo"); setForm((f) => ({ ...f, editingId: null, notes: "", from: curMonth() })); },
            onError: (err: any) => toast.error(explain(err, "Não foi possível salvar")) }); }}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold">{editing ? `Editando vigência ${isSinceAlways(editing.valid_from) ? "desde o início" : `de ${monthLabel(editing.valid_from)}`}` : "Configurar custo"}</p>
              <p className="text-xs text-muted-foreground">{editing ? "Corrige os valores desta vigência. Meses fechados não mudam." : "Vale do mês de início em diante. Meses anteriores e meses fechados mantêm o valor que tinham."}</p>
            </div>
            {editing && <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs" onClick={() => setForm(toForm(current, rate, false))}><X className="h-3.5 w-3.5" />Cancelar</Button>}
          </div>

          <div role="radiogroup" aria-label="Tipo de contratação" className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1">
            {(["clt", "pj"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={form.kind === k} onClick={() => setForm((f) => ({ ...f, kind: k, mode: k === "clt" ? "monthly" : f.mode }))}
                className={cn("h-8 rounded-full text-xs font-medium transition-colors", form.kind === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{KIND_LABEL[k]}</button>
            ))}
          </div>
          {!form.kind && <p className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs">Escolha CLT ou PJ para continuar. CLT calcula os encargos sozinho; PJ não tem encargos.</p>}

          {form.kind === "clt" && (
            <div className="divide-y rounded-lg border">
              <div className="flex items-center justify-between bg-muted/50 px-3 py-1.5"><OpsLabel>Descrição</OpsLabel><OpsLabel>Valor</OpsLabel></div>
              <Row id="pc-salary" label="Salário bruto"><CurrencyInput id="pc-salary" className="h-8" value={form.salary} onValueChange={set("salary")} /></Row>
              {BENEFIT_KEYS.map((k) => (
                <Row key={k} id={`pc-b-${k}`} label={BENEFIT_LABEL[k]}>
                  <CurrencyInput id={`pc-b-${k}`} className="h-8" value={form.benefits[k] ?? ""} onValueChange={(v) => set("benefits")({ ...form.benefits, [k]: v })} />
                </Row>
              ))}
              {CHARGE_KEYS.map((k) => {
                const edited = charges.edited.includes(k);
                return (
                  <Row key={k} id={`pc-c-${k}`} label={CHARGE_LABEL[k]}
                    hint={edited && (
                      <button type="button" className="ml-1.5 inline-flex items-center gap-0.5 align-middle text-[11px] text-primary hover:underline"
                        onClick={() => { const o = { ...form.overrides }; delete o[k]; set("overrides")(o); }} aria-label={`Voltar ${CHARGE_LABEL[k]} ao valor calculado`}>
                        <RotateCcw className="h-3 w-3" />recalcular
                      </button>
                    )}>
                    <CurrencyInput id={`pc-c-${k}`} className={cn("h-8", edited && "border-primary/60")} value={charges.values[k]}
                      onValueChange={(v) => set("overrides")({ ...form.overrides, [k]: v === "" ? "0" : v })} />
                  </Row>
                );
              })}
              <div className="flex items-center justify-between gap-3 bg-muted/50 px-3 py-2 text-sm font-semibold">
                <span>Custo total do funcionário</span><span className="tabular-nums">{formatBRL(total)}</span>
              </div>
            </div>
          )}
          {form.kind === "clt" && <p className="text-xs text-muted-foreground">Encargos calculados sobre o salário: 13º (1/12), 1/3 de férias (1/36), FGTS 8% e INSS 20%, inclusive sobre as provisões. Você pode ajustar qualquer linha.</p>}

          {form.kind === "pj" && (
            <>
              <div role="radiogroup" aria-label="Forma de informar" className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1">
                {([["monthly", "Valor mensal"], ["hourly", "Valor por hora"]] as const).map(([k, l]) => (
                  <button key={k} type="button" role="radio" aria-checked={form.mode === k} onClick={() => set("mode")(k)}
                    className={cn("h-8 rounded-full text-xs font-medium transition-colors", form.mode === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
                ))}
              </div>
              {form.mode === "monthly"
                ? <div className="space-y-1"><Label htmlFor="pc-salary">Valor mensal do contrato</Label><CurrencyInput id="pc-salary" value={form.salary} onValueChange={set("salary")} /></div>
                : <div className="space-y-1"><Label htmlFor="pc-hourly">Valor da hora</Label><CurrencyInput id="pc-hourly" value={form.hourly} onValueChange={set("hourly")} /></div>}
              <p className="text-xs text-muted-foreground">PJ não tem encargos nem benefícios: o custo é o valor do contrato.</p>
            </>
          )}

          {form.kind && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label htmlFor="pc-hours">Horas base do mês</Label>
                  <Input id="pc-hours" type="number" min="1" max="744" value={form.hours} onChange={(e) => set("hours")(e.target.value)} /></div>
                <div className="space-y-1"><Label htmlFor="pc-from">Vigente a partir de</Label>
                  {keepsSentinel ? <p className="flex h-10 items-center text-sm text-muted-foreground">Desde o início</p>
                    : <Input id="pc-from" type="month" value={form.from} onChange={(e) => set("from")(e.target.value)} aria-invalid={!fromOk} />}</div>
              </div>
              {!fromOk && lastClosed && <p className="text-xs text-destructive">Meses até {monthLabel(lastClosed)} estão fechados. Escolha um mês posterior.</p>}
              <div className="space-y-1"><Label htmlFor="pc-notes">Observação (opcional)</Label>
                <Input id="pc-notes" value={form.notes} maxLength={200} placeholder="Ex.: reajuste anual" onChange={(e) => set("notes")(e.target.value)} /></div>
              <div className="flex items-end justify-between gap-3 rounded-lg bg-muted px-3 py-2">
                <div className="flex gap-4">
                  <div><OpsLabel>Custo mensal</OpsLabel><p className="font-ops-display text-lg font-semibold tabular-nums">{total > 0 ? formatBRL(total) : "—"}</p></div>
                  <div><OpsLabel>Hora/homem</OpsLabel><p className="font-ops-display text-lg font-semibold tabular-nums">{cph && total > 0 ? formatBRL(cph) : "—"}</p></div>
                </div>
                <Button type="submit" size="sm" disabled={!valid || save.isPending} className="gap-1.5"><Save className="h-4 w-4" />{editing ? "Salvar correção" : "Salvar"}</Button>
              </div>
            </>
          )}
        </form>
      ) : <p className="mt-5 rounded-lg border px-3 py-2 text-xs text-muted-foreground">Só o gestor financeiro pode alterar o custo das pessoas.</p>}

      <div className="mt-5 space-y-2">
        <OpsLabel>Histórico de vigências</OpsLabel>
        {versions.isLoading ? <Skeleton className="h-16 w-full" /> : versions.isError ? (
          <div className="flex items-center justify-between rounded-xl border border-destructive/40 p-3 text-xs"><span>Não foi possível carregar o histórico.</span>
            <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => versions.refetch()}><RefreshCw className="h-3.5 w-3.5" />Tentar de novo</Button></div>
        ) : list.length === 0 ? (
          <p className="rounded-xl border border-dashed p-3 text-center text-xs text-muted-foreground">Nenhum custo cadastrado ainda.</p>
        ) : (
          <ul className="divide-y rounded-xl border text-xs">
            {list.map((v) => (
              <li key={v.id} data-testid="rate-version" className={cn("space-y-1 p-3", v.id === form.editingId && "bg-primary/5")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{isSinceAlways(v.valid_from) ? "Desde o início" : `A partir de ${monthLabel(v.valid_from)}`}
                    {v.employment_kind && <span className="ml-1.5 rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground">{KIND_LABEL[v.employment_kind]}</span>}
                    {v.id === current?.id && <span className="ml-1.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">vigente</span>}</span>
                  <span className="font-semibold tabular-nums">{formatBRL(v.monthly_cost)}<span className="font-normal text-muted-foreground"> · {formatBRL(v.monthly_cost / v.productive_hours)}/h</span></span>
                </div>
                <p className="tabular-nums text-muted-foreground">
                  {v.input_mode === "hourly" ? `${formatBRL(v.hourly_rate)}/h × ${hrs(v.productive_hours)}`
                    : v.employment_kind === "pj" ? `Contrato ${formatBRL(v.salary)} · ${hrs(v.productive_hours)}`
                    : `Salário ${formatBRL(v.salary)} · Encargos ${formatBRL(v.charges)} · Benefícios ${formatBRL(v.benefits)} · ${hrs(v.productive_hours)}`}
                </p>
                {v.notes && <p className="italic text-muted-foreground">{v.notes}</p>}
                {canEdit && (locked(v) ? (
                  <p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><Lock className="h-3 w-3" />Cobre mês fechado: não pode ser alterada</p>
                ) : (
                  <div className="flex gap-1 pt-0.5">
                    <Button type="button" size="sm" variant="ghost" className="h-6 gap-1 px-1.5 text-[11px]" onClick={() => setForm(toForm(v, rate, true))}><Pencil className="h-3 w-3" />Editar</Button>
                    <Button type="button" size="sm" variant="ghost" className="h-6 gap-1 px-1.5 text-[11px] text-destructive hover:text-destructive" onClick={() => setRemoving(v)}><Trash2 className="h-3 w-3" />Apagar</Button>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
      </div>

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && !remove.isPending && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar esta vigência?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing && `O custo de ${formatBRL(removing.monthly_cost)} ${isSinceAlways(removing.valid_from) ? "desde o início" : `a partir de ${monthLabel(removing.valid_from)}`} deixa de valer. Os meses que ele cobria passam a usar a vigência anterior, ou ficam sem custo se não houver outra.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={remove.isPending} className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => { e.preventDefault(); if (removing) remove.mutate(removing.id, {
                onSuccess: () => { toast.success("Vigência apagada"); if (form.editingId === removing.id) setForm(toForm(null, rate, false)); setRemoving(null); },
                onError: (err: any) => toast.error(explain(err, "Não foi possível apagar")) }); }}>Apagar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
