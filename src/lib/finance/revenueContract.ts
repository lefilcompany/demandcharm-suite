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
