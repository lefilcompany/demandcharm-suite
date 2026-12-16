export type ContractUnit = "days" | "months" | "years";
export interface Installment { competence: string; amount: number; }

const pad = (n: number) => String(n).padStart(2, "0");
const toCents = (v: number) => Math.round(v * 100);

/** Spreads a contract total into monthly competences.
 * days: total ÷ days, each month gets its own days; months: total ÷ months;
 * years: total ÷ years per year, each year spread over 12 months. Rounding cents go to the last month. */
export function splitContract(total: number, startISO: string, duration: number, unit: ContractUnit): Installment[] {
  const cents = toCents(total);
  if (!(cents > 0) || !(duration > 0)) return [];
  const [y0, m0, d0] = startISO.substring(0, 10).split("-").map(Number);
  const weights: { key: string; w: number }[] = [];
  const add = (key: string, w: number) => {
    const last = weights[weights.length - 1];
    if (last && last.key === key) last.w += w; else weights.push({ key, w });
  };
  if (unit === "days") {
    const start = Date.UTC(y0, m0 - 1, d0);
    for (let i = 0; i < duration; i++) {
      const d = new Date(start + i * 86400000);
      add(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`, 1);
    }
  } else {
    const months = unit === "months" ? duration : duration * 12;
    for (let i = 0; i < months; i++) {
      const idx = m0 - 1 + i;
      add(`${y0 + Math.floor(idx / 12)}-${pad((idx % 12) + 1)}-01`, 1);
    }
  }
  const totalW = weights.reduce((s, x) => s + x.w, 0);
  let used = 0;
  return weights.map((x, i) => {
    const c = i === weights.length - 1 ? cents - used : Math.floor((cents * x.w) / totalW);
    used += c;
    return { competence: x.key, amount: c / 100 };
  });
}

/** Value of one period (day, month or year) of the contract. */
export const periodValue = (total: number, duration: number) => (duration > 0 ? total / duration : 0);

export const unitLabel = (u: ContractUnit, n: number) =>
  u === "days" ? (n === 1 ? "dia" : "dias") : u === "months" ? (n === 1 ? "mês" : "meses") : n === 1 ? "ano" : "anos";

/** Last day covered by the contract, ISO yyyy-mm-dd. */
export function contractEnd(startISO: string, duration: number, unit: ContractUnit): string {
  const [y, m, d] = startISO.substring(0, 10).split("-").map(Number);
  let end: Date;
  if (unit === "days") end = new Date(Date.UTC(y, m - 1, d + duration - 1));
  else end = new Date(Date.UTC(y, m - 1 + (unit === "months" ? duration : duration * 12), d - 1));
  return end.toISOString().substring(0, 10);
}

/**
 * Amendment of a contract (1.0-03). Months before `effectiveFrom` or already closed keep their stored values;
 * the balance (newTotal − kept) is spread over the remaining open months of the new schedule,
 * proportionally to splitContract weights, rounding cents to the last month. Mirrors RPC finance_amend_contract.
 */
export function amendContract(
  current: Installment[], closed: Set<string>, newTotal: number, startISO: string, duration: number, unit: ContractUnit, effectiveFrom: string,
): { kept: Installment[]; rows: Installment[] } {
  const eff = `${effectiveFrom.substring(0, 7)}-01`;
  const month = (c: string) => `${c.substring(0, 7)}-01`;
  const kept = current.filter((r) => month(r.competence) < eff || closed.has(month(r.competence)));
  const keptMonths = new Set(kept.map((r) => month(r.competence)));
  const keptCents = kept.reduce((s, r) => s + toCents(r.amount), 0);
  const balance = toCents(newTotal) - keptCents;
  if (balance < 0) throw new Error("BALANCE_NEGATIVE");
  const targets = splitContract(newTotal, startISO, duration, unit).filter((p) => p.competence >= eff && !keptMonths.has(p.competence));
  if (!targets.length) { if (balance !== 0) throw new Error("NO_OPEN_MONTHS"); return { kept, rows: [] }; }
  const w = targets.reduce((s, p) => s + toCents(p.amount), 0);
  let used = 0;
  const rows = targets.map((p, i) => {
    const c = i === targets.length - 1 ? balance - used : (w > 0 ? Math.floor((balance * toCents(p.amount)) / w) : 0);
    used += c;
    return { competence: p.competence, amount: c / 100 };
  });
  return { kept, rows };
}

/** Sum per month of several contracts (simultaneous and additional), in cents-safe reais. */
export function sumByMonth(lists: Installment[][]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lists) for (const p of l) m.set(p.competence, (m.get(p.competence) ?? 0) + toCents(p.amount));
  return new Map([...m].map(([k, c]) => [k, c / 100]));
}

/** True when the whole value lands in one competence month — the case that reads as "contract total as one month's revenue". */
export const isSingleMonth = (rows: { competence: string }[]) =>
  rows.length > 0 && new Set(rows.map((r) => String(r.competence).substring(0, 7))).size === 1;

/** Lowest and highest monthly installment of a contract (equal when the split is uniform). */
export function monthlyRange(rows: { amount: number }[]): { min: number; max: number } | null {
  if (!rows.length) return null;
  const v = rows.map((r) => Number(r.amount));
  return { min: Math.min(...v), max: Math.max(...v) };
}

// ───────────────────────── Modelo de faturamento (reunião de 16/12/2026, 11h43) ─────────────────────────
// Mensal: contrato de fee, a referência é o faturamento bruto de cada mês.
// Global: projeto sazonal, a referência é o valor bruto total do projeto, da assinatura à entrega final,
// recebido em parcelas com data. Nos dois modelos o que soma no período são as parcelas guardadas — o valor
// global nunca entra por cima delas.

export type BillingModel = "monthly" | "global";
export type ClientContractKind = "sazonal" | "fee_mensal";
export const BILLING_MODEL_LABEL: Record<BillingModel, { short: string; long: string; value: string }> = {
  monthly: { short: "Mensal", long: "Contrato mensal (fee)", value: "Faturamento bruto mensal" },
  global: { short: "Global", long: "Projeto sazonal (valor global)", value: "Valor global do projeto" },
};

/** Modelo de um lançamento: o gravado nele; sem isso, o tipo de contrato do cliente (Sazonal → global). */
export const billingModelOf = (stored: string | null | undefined, clientKind: string | null | undefined): BillingModel =>
  stored === "global" || stored === "monthly" ? stored : clientKind === "sazonal" ? "global" : "monthly";

export interface Parcel { due_date: string; amount: number; status?: "forecast" | "realized"; realized_at?: string | null }
/** Prazos usuais de parcelamento, em dias depois da assinatura. */
export const PARCEL_TERMS = [30, 45, 60, 90] as const;

const utcDay = (iso: string) => { const [y, m, d] = iso.substring(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d); };
export const addDays = (iso: string, days: number) => new Date(utcDay(iso) + days * 86400000).toISOString().substring(0, 10);
/** Dias corridos entre duas datas, contando as duas pontas (assinatura e entrega no mesmo dia = 1). */
export const daysInclusive = (fromISO: string, toISO: string) => Math.round((utcDay(toISO) - utcDay(fromISO)) / 86400000) + 1;
const monthOf = (iso: string) => `${iso.substring(0, 7)}-01`;

/** Divide o valor em partes iguais, com os centavos de arredondamento na última. */
function equalCents(total: number, n: number): number[] {
  const cents = toCents(total);
  if (!(cents > 0) || n <= 0) return [];
  const base = Math.floor(cents / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? cents - base * (n - 1) : base) / 100);
}

/** Parcelas iguais nos prazos informados (dias depois da assinatura), ex.: [30, 60] ou [30, 45, 60, 90]. */
export function parcelSchedule(total: number, signedISO: string, days: readonly number[]): Parcel[] {
  const terms = [...new Set(days.filter((d) => Number.isFinite(d) && d >= 0))].sort((a, b) => a - b);
  const amounts = equalCents(total, terms.length);
  return terms.map((d, i) => ({ due_date: addDays(signedISO, d), amount: amounts[i] ?? 0 }));
}

/** Mantém as datas e iguala os valores. */
export function splitEqually<T extends { amount: number }>(total: number, parcels: T[]): T[] {
  const amounts = equalCents(total, parcels.length);
  return parcels.map((p, i) => ({ ...p, amount: amounts[i] ?? 0 }));
}

export const parcelsTotal = (parcels: { amount: number }[]) => parcels.reduce((s, p) => s + toCents(Number(p.amount) || 0), 0) / 100;

/** O que cada mês recebe: a soma das parcelas com data naquele mês. É isso — e só isso — que entra nos totais do período. */
export function parcelsByMonth(parcels: { due_date: string; amount: number }[]): Installment[] {
  const m = new Map<string, number>();
  for (const p of parcels) if (p.due_date) m.set(monthOf(p.due_date), (m.get(monthOf(p.due_date)) ?? 0) + toCents(Number(p.amount) || 0));
  return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([competence, c]) => ({ competence, amount: c / 100 }));
}

export type ParcelsError = "NO_TOTAL" | "NO_DATES" | "DELIVERY_BEFORE_SIGNATURE" | "NO_PARCELS" | "PARCEL_WITHOUT_DATE"
  | "PARCEL_WITHOUT_VALUE" | "PARCEL_BEFORE_SIGNATURE" | "SUM_MISMATCH" | null;
/**
 * Valida um contrato global. `keptCents` é o que já está em meses fechados (não muda e conta na soma).
 * A soma das parcelas precisa ser igual ao valor global: é o que impede contar o projeto duas vezes.
 */
export function parcelsError(total: number, signedISO: string, deliveryISO: string, parcels: { due_date: string; amount: number }[], keptCents = 0): ParcelsError {
  if (!(toCents(total) > 0)) return "NO_TOTAL";
  if (!signedISO || !deliveryISO) return "NO_DATES";
  if (deliveryISO < signedISO) return "DELIVERY_BEFORE_SIGNATURE";
  if (!parcels.length && keptCents <= 0) return "NO_PARCELS";
  if (parcels.some((p) => !p.due_date)) return "PARCEL_WITHOUT_DATE";
  if (parcels.some((p) => !(toCents(Number(p.amount) || 0) > 0))) return "PARCEL_WITHOUT_VALUE";
  if (parcels.some((p) => p.due_date < signedISO)) return "PARCEL_BEFORE_SIGNATURE";
  if (toCents(parcelsTotal(parcels)) + keptCents !== toCents(total)) return "SUM_MISMATCH";
  return null;
}
export const PARCELS_ERROR_TEXT: Record<Exclude<ParcelsError, null>, string> = {
  NO_TOTAL: "Informe o valor global do projeto.",
  NO_DATES: "Informe a assinatura e a entrega final.",
  DELIVERY_BEFORE_SIGNATURE: "A entrega final não pode ser anterior à assinatura.",
  NO_PARCELS: "Inclua pelo menos uma parcela.",
  PARCEL_WITHOUT_DATE: "Toda parcela precisa de data.",
  PARCEL_WITHOUT_VALUE: "Toda parcela precisa de valor.",
  PARCEL_BEFORE_SIGNATURE: "Nenhuma parcela pode ter data anterior à assinatura.",
  SUM_MISMATCH: "A soma das parcelas precisa ser igual ao valor global.",
};

/** Contrato mensal: o mesmo faturamento bruto em cada mês da duração; o total é consequência. */
export function monthlyContract(monthly: number, startISO: string, months: number): { total: number; rows: Installment[] } {
  const cents = toCents(monthly);
  const n = Math.max(0, Math.floor(months));
  if (!(cents > 0) || n <= 0 || !startISO) return { total: 0, rows: [] };
  const [y0, m0] = startISO.substring(0, 10).split("-").map(Number);
  const rows = Array.from({ length: n }, (_, i) => {
    const idx = m0 - 1 + i;
    return { competence: `${y0 + Math.floor(idx / 12)}-${pad((idx % 12) + 1)}-01`, amount: cents / 100 };
  });
  return { total: (cents * n) / 100, rows };
}

/** Imposto de uma nota/parcela: alíquota sobre o valor dela, em centavos (R$ 12.500 a 21% = R$ 2.625). */
export const parcelTax = (amount: number, rate: number) => Math.round(toCents(amount) * rate) / 100;

/** Alíquota da equipe em vigor no mês (a mais recente com início até ele); null quando não há nenhuma. */
export function taxRateFor(month: string, rows: { valid_from: string; tax_rate: number | null }[] | null | undefined): number | null {
  const m = monthOf(month);
  const row = [...(rows ?? [])].filter((r) => monthOf(String(r.valid_from)) <= m).sort((a, b) => String(b.valid_from).localeCompare(String(a.valid_from)))[0];
  return row && row.tax_rate != null ? Number(row.tax_rate) : null;
}

export interface BillingRow {
  contract_id: string | null; competence: string; gross_amount: number; billing_model?: string | null; due_date?: string | null;
  contract_start?: string | null; contract_duration?: number | null; contract_unit?: ContractUnit | null;
}
export interface ProjectBilling {
  /** global = projeto sazonal; monthly = contrato mensal; mixed = os dois; null = nada lançado. */
  model: BillingModel | "mixed" | null;
  /** Valor bruto total do projeto (soma das parcelas dos contratos globais). */
  globalTotal: number;
  /** Faturamento bruto mensal de referência: o do mês atual; sem ele, o último já passado; sem ele, o primeiro futuro. */
  monthlyReference: number | null;
  referenceMonth: string | null;
  /** Vigência dos contratos globais: assinatura mais antiga e entrega final mais tardia. */
  signed: string | null; delivery: string | null;
  /** Meses "YYYY-MM" que cobrem o projeto inteiro (vigência e todas as parcelas). */
  from: string | null; to: string | null;
}

/** Resumo do faturamento de um projeto, por modelo. Os totais vêm só das parcelas guardadas. */
export function projectBilling(rows: BillingRow[], clientKind: string | null | undefined, todayISO: string): ProjectBilling {
  const tagged = rows.map((r) => ({ ...r, model: billingModelOf(r.billing_model, clientKind), month: monthOf(String(r.competence)) }));
  const globals = tagged.filter((r) => r.model === "global");
  const monthlies = tagged.filter((r) => r.model === "monthly");
  const model = globals.length && monthlies.length ? "mixed" : globals.length ? "global" : monthlies.length ? "monthly" : null;
  const now = monthOf(todayISO);
  const mMonths = [...new Set(monthlies.map((r) => r.month))].sort();
  const referenceMonth = [...mMonths].reverse().find((m) => m <= now) ?? mMonths[0] ?? null;
  const starts = globals.map((r) => String(r.contract_start ?? r.competence).substring(0, 10)).sort();
  const ends = globals.map((r) => (r.contract_start && r.contract_duration && r.contract_unit
    ? contractEnd(String(r.contract_start), Number(r.contract_duration), r.contract_unit)
    : String(r.due_date ?? r.competence).substring(0, 10))).sort();
  const months = [...tagged.map((r) => r.month), ...starts.map(monthOf), ...ends.map(monthOf)].sort();
  return {
    model,
    globalTotal: parcelsTotal(globals.map((r) => ({ amount: Number(r.gross_amount) }))),
    monthlyReference: referenceMonth ? parcelsTotal(monthlies.filter((r) => r.month === referenceMonth).map((r) => ({ amount: Number(r.gross_amount) }))) : null,
    referenceMonth,
    signed: starts[0] ?? null,
    delivery: ends[ends.length - 1] ?? null,
    from: months.length ? months[0].substring(0, 7) : null,
    to: months.length ? months[months.length - 1].substring(0, 7) : null,
  };
}

/** Período do projeto inteiro para o painel, limitado ao máximo que o painel consulta de uma vez (25 meses). */
export function wholeProjectRange(b: Pick<ProjectBilling, "from" | "to">, maxMonths = 25): { from: string; to: string; truncated: boolean } | null {
  if (!b.from || !b.to) return null;
  const idx = (m: string) => Number(m.substring(0, 4)) * 12 + Number(m.substring(5, 7)) - 1;
  const span = idx(b.to) - idx(b.from) + 1;
  if (span <= maxMonths) return { from: b.from, to: b.to, truncated: false };
  const last = idx(b.from) + maxMonths - 1;
  return { from: b.from, to: `${Math.floor(last / 12)}-${pad((last % 12) + 1)}`, truncated: true };
}

/**
 * Alteração de um contrato mensal a partir de um mês: os meses anteriores e os fechados ficam como estão;
 * os meses em aberto dali em diante recebem o novo valor mensal. O total é consequência (mantido + novo × meses).
 */
export function amendMonthly(
  current: Installment[], closed: Set<string>, newMonthly: number, startISO: string, months: number, effectiveFrom: string,
): { total: number; kept: Installment[]; rows: Installment[] } {
  const eff = monthOf(effectiveFrom);
  const kept = current.filter((r) => monthOf(r.competence) < eff || closed.has(monthOf(r.competence)));
  const keptMonths = new Set(kept.map((r) => monthOf(r.competence)));
  const rows = monthlyContract(newMonthly, startISO, months).rows.filter((p) => p.competence >= eff && !keptMonths.has(p.competence));
  if (!rows.length) throw new Error("NO_OPEN_MONTHS");
  return { total: parcelsTotal([...kept, ...rows]), kept, rows };
}
