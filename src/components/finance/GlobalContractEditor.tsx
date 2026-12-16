import { useMemo, useState } from "react";
import { AlertTriangle, Lock, Plus, Trash2 } from "lucide-react";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatBRL } from "@/lib/finance/engine";
import { cn } from "@/lib/utils";
import {
  PARCEL_TERMS, PARCELS_ERROR_TEXT, addDays, daysInclusive, parcelTax, parcelsByMonth, parcelsError, parcelsTotal, splitEqually, taxRateFor,
  type Parcel,
} from "@/lib/finance/revenueContract";

export interface GlobalContractValues { total: number; signed: string; delivery: string; description: string; parent: string; parcels: Parcel[] }
export interface GlobalContractInitial { total?: number; signed?: string; delivery?: string; description?: string; parcels?: Parcel[] }
type Draft = { key: string; due_date: string; amount: string; term?: number; status?: Parcel["status"]; realized_at?: string | null };

const br = (iso: string) => `${iso.substring(8, 10)}/${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const mmFull = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const Field = ({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) =>
  <label className={cn("block min-w-0 space-y-1", className)}><span className="text-xs font-medium leading-none">{label}</span>{children}</label>;
let seq = 0;
const newKey = () => `p${++seq}`;

/**
 * Contrato global (projeto sazonal): valor bruto total do projeto, vigência da assinatura à entrega final e
 * parcelas com data (30, 45, 60, 90 dias ou datas livres). Cada parcela entra no mês da sua data; a soma das
 * parcelas tem de ser o valor global — é o que impede contar o projeto duas vezes nos totais do período.
 */
export function GlobalContractEditor({ initial, kept = [], taxRates, parents = [], busy, submitLabel, onSubmit, onCancel, today }: {
  initial?: GlobalContractInitial;
  /** Parcelas de meses fechados: não mudam e contam na soma. */
  kept?: { competence: string; amount: number }[];
  taxRates: { valid_from: string; tax_rate: number | null }[];
  parents?: { key: string; label: string }[];
  busy?: boolean; submitLabel: string; today: string;
  onSubmit: (v: GlobalContractValues) => void; onCancel?: () => void;
}) {
  const [total, setTotal] = useState(initial?.total ? String(initial.total) : "");
  const [signed, setSigned] = useState(initial?.signed ?? today);
  const [delivery, setDelivery] = useState(initial?.delivery ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [parent, setParent] = useState("");
  const [manual, setManual] = useState(!!initial?.parcels?.length);
  const [parcels, setParcels] = useState<Draft[]>(() => (initial?.parcels ?? []).map((p) => ({ key: newKey(), due_date: p.due_date, amount: String(p.amount), status: p.status, realized_at: p.realized_at })));

  const keptCents = Math.round(kept.reduce((s, k) => s + Number(k.amount), 0) * 100);
  const totalN = Number(total) || 0;
  const open = Math.max(0, Math.round(totalN * 100) - keptCents) / 100;
  const nums: Parcel[] = parcels.map((p) => ({ due_date: p.due_date, amount: Number(p.amount) || 0, status: p.status, realized_at: p.realized_at }));
  const sum = parcelsTotal(nums);
  const diff = Math.round((open - sum) * 100) / 100;
  const error = parcelsError(totalN, signed, delivery, nums, keptCents);
  const byMonth = useMemo(() => parcelsByMonth([...kept.map((k) => ({ due_date: k.competence, amount: k.amount })), ...nums.filter((p) => p.due_date && p.amount > 0)]), [kept, parcels]); // eslint-disable-line react-hooks/exhaustive-deps
  const afterDelivery = !!delivery && nums.some((p) => p.due_date && p.due_date > delivery);
  const touched = totalN > 0 || parcels.length > 0;

  const equal = (list: Draft[], t = open): Draft[] => splitEqually(t, list.map((p) => ({ ...p, amount: 0 }))).map((p) => ({ ...p, amount: p.amount ? String(p.amount) : "" }));
  const sorted = (list: Draft[]) => [...list].sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"));
  const apply = (list: Draft[], t = open) => setParcels(manual ? list : equal(sorted(list), t));

  const changeTotal = (v: string) => {
    setTotal(v);
    if (!manual) setParcels(equal(parcels, Math.max(0, Math.round((Number(v) || 0) * 100) - keptCents) / 100));
  };
  const changeSigned = (v: string) => {
    setSigned(v);
    if (v) setParcels(parcels.map((p) => (p.term != null ? { ...p, due_date: addDays(v, p.term) } : p)));
  };
  const toggleTerm = (n: number) => {
    if (!signed) return;
    apply(parcels.some((p) => p.term === n) ? parcels.filter((p) => p.term !== n) : [...parcels, { key: newKey(), due_date: addDays(signed, n), amount: manual && diff > 0 ? String(diff) : "", term: n }]);
  };
  const addCustom = () => apply([...parcels, { key: newKey(), due_date: delivery || "", amount: manual && diff > 0 ? String(diff) : "" }]);
  const splitAll = () => { setManual(false); setParcels(equal(sorted(parcels))); };

  return (
    <form className="grid overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1fr)_17rem]" onSubmit={(e) => {
      e.preventDefault();
      if (!error) onSubmit({ total: totalN, signed, delivery, description, parent, parcels: nums });
    }}>
      <div className="space-y-4 p-4">
        <div>
          <p className="text-xs font-medium text-muted-foreground">Valor global do projeto</p>
          <CurrencyInput value={total} onValueChange={changeTotal} required aria-label="Valor global do projeto" className="h-12 [&_input]:text-2xl" />
          <p className="mt-1 text-[11px] text-muted-foreground">Valor bruto total do projeto, antes do imposto da equipe.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Assinatura"><Input type="date" value={signed} required aria-label="Assinatura" onChange={(e) => changeSigned(e.target.value)} className="h-10" /></Field>
          <Field label="Entrega final"><Input type="date" value={delivery} min={signed || undefined} required aria-label="Entrega final" onChange={(e) => setDelivery(e.target.value)} className="h-10" /></Field>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-xs font-medium leading-none">Parcelas</legend>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">Dias após a assinatura:</span>
            {PARCEL_TERMS.map((n) => {
              const on = parcels.some((p) => p.term === n);
              return (
                <button key={n} type="button" aria-pressed={on} onClick={() => toggleTerm(n)} disabled={!signed}
                  className={cn("h-7 rounded-full border px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    on ? "border-primary/50 bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")}>{n} dias</button>
              );
            })}
            <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={addCustom}><Plus className="h-3.5 w-3.5" />Outra data</Button>
          </div>
          {kept.length > 0 && (
            <ul className="space-y-1">
              {kept.map((k) => (
                <li key={k.competence} className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1.5 text-xs text-muted-foreground">
                  <Lock className="h-3 w-3" aria-hidden />{mmFull(k.competence)} · mês fechado<span className="ml-auto tabular-nums">{formatBRL(k.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          {parcels.length === 0 ? (
            <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">Escolha os prazos (ex.: 30 e 60 dias) ou inclua uma data. Cada parcela entra no mês da sua data.</p>
          ) : (
            <ul className="space-y-1.5">
              {parcels.map((p, i) => (
                <li key={p.key} className="grid grid-cols-[1.25rem_minmax(0,1fr)_minmax(0,1fr)_2rem] items-center gap-2 sm:grid-cols-[1.25rem_9.5rem_minmax(0,1fr)_3.25rem_2rem]">
                  <span className="text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                  <Input type="date" value={p.due_date} min={signed || undefined} aria-label={`Data da parcela ${i + 1}`} className="h-9 w-full px-2"
                    onChange={(e) => setParcels(parcels.map((x) => (x.key === p.key ? { ...x, due_date: e.target.value, term: undefined } : x)))} />
                  <CurrencyInput value={p.amount} aria-label={`Valor da parcela ${i + 1}`} className="h-9"
                    onValueChange={(v) => { setManual(true); setParcels(parcels.map((x) => (x.key === p.key ? { ...x, amount: v } : x))); }} />
                  <span className="hidden text-[11px] text-muted-foreground sm:block">{p.term != null ? `${p.term} dias` : p.status === "realized" ? "Realizada" : ""}</span>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Remover parcela ${i + 1}`} onClick={() => apply(parcels.filter((x) => x.key !== p.key))}><Trash2 className="h-3.5 w-3.5" /></Button>
                </li>
              ))}
            </ul>
          )}
          {parcels.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className={cn("tabular-nums", diff !== 0 ? "font-medium text-destructive" : "text-muted-foreground")}>
                Soma das parcelas {formatBRL(sum + keptCents / 100)} de {formatBRL(totalN)}{diff > 0 ? ` · faltam ${formatBRL(diff)}` : diff < 0 ? ` · sobram ${formatBRL(-diff)}` : ""}
              </span>
              {parcels.length > 1 && <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={splitAll}>Dividir igualmente</Button>}
            </div>
          )}
        </fieldset>

        <Field label="Descrição"><Input value={description} placeholder="Ex.: campanha de lançamento" onChange={(e) => setDescription(e.target.value)} /></Field>
        {parents.length > 0 && (
          <Field label="Tipo">
            <select aria-label="Tipo de contrato" value={parent} onChange={(e) => setParent(e.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
              <option value="">Contrato próprio (simultâneo)</option>
              {parents.map((g) => <option key={g.key} value={g.key}>Adicional a: {g.label}</option>)}
            </select>
          </Field>
        )}
      </div>

      <aside className="flex flex-col gap-3 border-t bg-muted/30 p-4 lg:border-l lg:border-t-0">
        <p className="text-xs font-medium text-muted-foreground">Como vai entrar no financeiro</p>
        {totalN > 0 ? (
          <div>
            <p className="text-2xl font-semibold leading-none tabular-nums">{formatBRL(totalN)}</p>
            <p className="mt-1 text-xs text-muted-foreground">valor global{signed && delivery && delivery >= signed ? ` · ${br(signed)} a ${br(delivery)} (${daysInclusive(signed, delivery)} dias)` : ""}</p>
          </div>
        ) : <p className="text-sm text-muted-foreground">Informe o valor global, a vigência e as parcelas.</p>}
        {byMonth.length > 0 && (
          <ul className="divide-y rounded-lg border bg-background text-xs">
            {byMonth.map((m) => {
              const rate = taxRateFor(m.competence, taxRates);
              return (
                <li key={m.competence} className="flex items-baseline justify-between gap-2 px-2.5 py-1.5">
                  <span className="tabular-nums">{mmFull(m.competence)}</span>
                  <span className="text-right tabular-nums">
                    <span className="font-semibold">{formatBRL(m.amount)}</span>
                    <span className="block text-[11px] text-muted-foreground">{rate == null ? "sem alíquota no mês" : `imposto ${(rate * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% · ${formatBRL(parcelTax(m.amount, rate))}`}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-[11px] leading-snug text-muted-foreground">Cada parcela entra no mês da sua data. O valor global não soma por cima das parcelas.</p>
        {afterDelivery && (
          <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />Há parcela depois da entrega final: esse faturamento entra em mês fora da vigência do projeto.
          </p>
        )}
        {touched && error && <p role="alert" className="text-xs text-destructive">{PARCELS_ERROR_TEXT[error]}</p>}
        <div className="mt-auto flex gap-2">
          <Button type="submit" className="flex-1" disabled={busy || !!error}>{submitLabel}</Button>
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancelar</Button>}
        </div>
      </aside>
    </form>
  );
}
