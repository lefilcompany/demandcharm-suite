// Pure mirror of SQL `_finance_time_slices` + display helpers for project hours/costs.
// Rules: hours belong to the month they were worked (America/Sao_Paulo); overlapping
// timers of the same person count once (shared equally between entries). A timer counts at most
// 16 h per day it was on, and so does a person: several timers left on never add up to more than
// 16 h in one day. An end in the future counts only until now (nobody works in the future).

export interface RawEntry { id: string; userId: string; start: number; end: number | null }
export interface Slice { id: string; userId: string; hours: number; rawHours: number; split: boolean; running: boolean; overlapped: boolean; cappedHours: number }

const H = 3_600_000;
const DAY = 24 * H;
const SP = 3 * H; // São Paulo = UTC-3, no DST

/** A timer — and a person — counts at most this many hours per São Paulo day (lunch left on + overtime still fit). */
export const MAX_HOURS_PER_DAY = 16;

/** Start (UTC ms) of the São Paulo day that contains `t`. */
const dayStart = (t: number) => Math.floor((t - SP) / DAY) * DAY + SP;

/** Month bounds in UTC ms for a competence "YYYY-MM-01" in São Paulo (UTC-3, no DST). */
export function monthBounds(competence: string): [number, number] {
  const [y, m] = competence.substring(0, 7).split("-").map(Number);
  return [Date.UTC(y, m - 1, 1, 3), Date.UTC(y, m, 1, 3)];
}

export function sliceEntries(entries: RawEntry[], competence: string, now = Date.now()): Slice[] {
  const [ms, me] = monthBounds(competence);
  const clipped = entries
    .map((e) => {
      const end = Math.min(e.end ?? now, now);
      return { ...e, s: Math.max(e.start, ms), f: Math.min(end, me), split: e.start < ms || end > me, running: e.end === null };
    })
    .filter((e) => e.f > e.s);
  const dedup = new Map<string, number>();
  const counted = new Map<string, number>();
  const over = new Set<string>();
  const cap = MAX_HOURS_PER_DAY * H;
  for (const u of new Set(clipped.map((e) => e.userId))) {
    const mine = clipped.filter((e) => e.userId === u);
    const lo = Math.min(...mine.map((e) => e.s)), hi = Math.max(...mine.map((e) => e.f));
    const cuts = new Set(mine.flatMap((e) => [e.s, e.f]));
    for (let d = dayStart(lo) + DAY; d < hi; d += DAY) cuts.add(d); // every stretch stays inside one day
    const pts = [...cuts].sort((a, b) => a - b);
    const perDay = new Map<number, Map<string, number>>();
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], z = pts[i + 1];
      const cov = mine.filter((e) => e.s <= a && e.f >= z);
      if (!cov.length) continue;
      const day = perDay.get(dayStart(a)) ?? new Map<string, number>();
      for (const e of cov) {
        day.set(e.id, (day.get(e.id) ?? 0) + (z - a) / cov.length);
        if (cov.length > 1) over.add(e.id);
      }
      perDay.set(dayStart(a), day);
    }
    for (const day of perDay.values()) {
      const total = [...day.values()].reduce((sum, v) => sum + Math.min(v, cap), 0);
      const factor = total > cap ? cap / total : 1;
      for (const [id, v] of day) {
        dedup.set(id, (dedup.get(id) ?? 0) + v);
        counted.set(id, (counted.get(id) ?? 0) + Math.min(v, cap) * factor);
      }
    }
  }
  return clipped.map((e) => ({
    id: e.id, userId: e.userId,
    hours: (counted.get(e.id) ?? 0) / H, rawHours: (e.f - e.s) / H,
    split: e.split, running: e.running, overlapped: over.has(e.id),
    cappedHours: Math.max(0, (dedup.get(e.id) ?? 0) - (counted.get(e.id) ?? 0)) / H,
  }));
}

/** Cost of a person: null (missing) when there is no hourly cost — never silently zero. */
export function personCost(hours: number, hourlyCost: number | null | undefined): number | null {
  if (hourlyCost === null || hourlyCost === undefined) return hours > 0 ? null : 0;
  return Math.round(hours * hourlyCost * 100) / 100;
}

export const KIND_LABEL: Record<string, string> = { internal: "Interno", client_external: "Cliente externo", contractor: "Prestador" };
export const kindLabel = (k: string | null | undefined) => (k ? KIND_LABEL[k] ?? k : "Sem vínculo");

export const fmtHours = (h: number) => {
  const m = Math.round((h || 0) * 60);
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
};

export interface HoursCostsReport {
  competence: string;
  can_see_people: boolean;
  summary: {
    internal_hours: number; client_external_hours: number; contractor_hours: number; unclassified_hours: number;
    personnel_cost: number; missing_cost_people: number; missing_cost_hours: number; people_count: number; pending_hours: number; planned_hours?: number; actual_hours?: number; missing_cost_actual_hours?: number;
  };
  people: { user_id: string; name: string; kind: string | null; hours: number; actual_hours?: number; hourly_cost: number | null; cost: number | null; monthly_cost?: number | null; share?: number; projects_count?: number; other_projects?: string[]; missing_cost?: boolean }[] | null;
  unallocated_people: { user_id: string; name: string; kind: string | null; actual_hours: number }[] | null;
  audit: { overlap_entries: number; overlap_hours_removed: number; split_entries: number; running_entries: number };
  expenses: { direct: number; fixa: number; operacional: number; administrativa: number; team_unallocated: number };
}

/**
 * Month's total project expenses, cent-exact: man-hour cost + direct + variable (% of revenue) + allocated team costs
 * + performance-shared costs + taxes. Same parcels as the project DRE, so "Horas e custos" and "Resultado" agree.
 */
export function monthExpensesTotal(e: {
  personnel_cost: number; direct: number; fixa: number; operacional: number; administrativa: number; tax: number;
  /** Custos variáveis (% do faturamento) e parcela dos custos por performance: fazem parte do resultado do projeto. */
  variable?: number; performance?: number;
}) {
  const cents = (v: number | undefined) => Math.round((Number(v) || 0) * 100);
  return (
    (cents(e.personnel_cost) + cents(e.direct) + cents(e.variable) + cents(e.fixa) + cents(e.operacional) + cents(e.administrativa)
      + cents(e.performance) + cents(e.tax)) / 100
  );
}

export function hoursCostsCsv(r: HoursCostsReport, dedication?: Map<string, string>): string {
  const rows: (string | number)[][] = [["Mês", r.competence.substring(0, 7)], [],
    ["Horas internas", r.summary.internal_hours], ["Horas cliente externo", r.summary.client_external_hours],
    ["Horas prestador", r.summary.contractor_hours], ["Horas sem vínculo", r.summary.unclassified_hours],
    ["Custo de pessoal", r.summary.personnel_cost], ["Pessoas sem custo", r.summary.missing_cost_people],
    ["Horas pendentes (sem projeto)", r.summary.pending_hours], [],
    ["Despesa direta", r.expenses.direct], ["Rateio fixa", r.expenses.fixa], ["Rateio operacional", r.expenses.operacional],
    ["Rateio administrativa", r.expenses.administrativa]];
  if (r.people?.length) {
    rows.push([], ["Pessoa", "Vínculo", "Dedicação", "Parcela", "Projetos em que atua", "Custo mensal da pessoa", "Sem custo cadastrado", "Horas previstas", "Horas reais", "Custo/hora", "Custo neste projeto"]);
    for (const p of r.people) {
      const internal = p.kind === "internal";
      rows.push([p.name, kindLabel(p.kind), dedication?.get(p.user_id) ?? (internal ? "Compartilhado" : "Não se aplica"), p.share == null ? "" : `${Math.round(Number(p.share) * 1000) / 10}%`, p.projects_count ?? "", p.monthly_cost ?? "", p.missing_cost ? "sim" : "não", p.hours, p.actual_hours ?? 0, internal ? p.hourly_cost ?? "faltante" : "não se aplica", internal ? p.cost ?? "faltante" : "não se aplica"]);
    }
  }
  if (r.unallocated_people?.length) {
    rows.push([], ["Participantes com horas fora da equipe alocada"], ["Pessoa", "Vínculo", "Horas reais", "Custo automático"]);
    for (const p of r.unallocated_people) rows.push([p.name, kindLabel(p.kind), p.actual_hours, "não"]);
  }
  return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\n");
}
