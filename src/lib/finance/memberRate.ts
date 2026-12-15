/** Per-person hour/man cost with validity (1.0-06). Mirrors the DB rules in finance_member_rate_versions. */
export type RateInputMode = "monthly" | "hourly";

export interface RateInput {
  input_mode: RateInputMode;
  salary: number; charges: number; benefits: number;
  hourly_rate: number; productive_hours: number;
}

export interface RateVersion extends RateInput {
  id: string; user_id: string; valid_from: string; monthly_cost: number;
  notes: string | null; created_by: string | null; created_at: string;
  /** CLT ou PJ; null em vigências antigas, cadastradas antes da escolha existir. */
  employment_kind: "clt" | "pj" | null;
  charges_detail: Partial<Record<"thirteenth" | "vacation" | "fgts" | "fgts_provision" | "inss" | "inss_provision", number>> | null;
  benefits_detail: Partial<Record<"transport" | "transport_discount" | "meal" | "health" | "other", number>> | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Monthly cost: salary + charges + benefits, or hourly rate × base hours. */
export function computeMonthlyCost(i: RateInput): number {
  if (i.input_mode === "hourly") return r2(i.hourly_rate * i.productive_hours);
  return r2(i.salary + i.charges + i.benefits);
}

export function rateCostPerHour(i: RateInput): number | null {
  if (!(i.productive_hours > 0)) return null;
  return i.input_mode === "hourly" ? i.hourly_rate : computeMonthlyCost(i) / i.productive_hours;
}

/** Version valid in a month: latest valid_from ≤ month. */
export function resolveRateForMonth<T extends { valid_from: string }>(versions: T[], month: string): T | null {
  const m = month.substring(0, 7);
  let best: T | null = null;
  for (const v of versions) {
    const f = v.valid_from.substring(0, 7);
    if (f <= m && (!best || f > best.valid_from.substring(0, 7))) best = v;
  }
  return best;
}

/** A version may only start after the last closed month, otherwise it would rewrite closed periods. */
export function canStartVersionIn(month: string, closedMonths: string[]): boolean {
  const m = month.substring(0, 7);
  return closedMonths.every((c) => c.substring(0, 7) < m);
}

/** Months with valid_from at the "since always" backfill sentinel. */
export const isSinceAlways = (validFrom: string) => validFrom.substring(0, 4) <= "2000";
