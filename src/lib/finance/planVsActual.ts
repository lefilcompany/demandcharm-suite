// Planned × realized per competence (month). Planned = contract/forecast numbers from
// _finance_project_month; realized = only installments marked realized in months already
// started, plus logged hours. Future months never have a realized side, and a started month
// with nothing launched is null ("não lançado"), never zero.
import { computeFinance } from "./engine";
import type { ProjectMonth } from "./projectRollup";

export interface Installment { id: string; contract_id: string | null; gross: number; status: string; description: string | null }
export interface ActualMonth { project_id: string; competence: string; is_future: boolean; gross_realized: number | null; hours_realized: number | null; installments?: Installment[] }

export interface Side { gross: number; tax: number; net: number; costs: number; result: number; margin: number | null; hours: number }
/** Realized side: revenue-derived fields are null when no installment was realized; hours null when none logged. */
export interface RealSide { gross: number | null; tax: number | null; net: number | null; costs: number; result: number | null; margin: number | null; hours: number | null }
export interface PvaSource { project_id: string; installments: Installment[]; hours: number | null }
export interface PvaMonth { month: string; future: boolean; planned: Side; realized: RealSide | null; sources: PvaSource[] }

export type MetricKey = "gross" | "hours" | "costs" | "result";

const c = (v: number) => Math.round(v * 100) / 100;
const zero: Side = { gross: 0, tax: 0, net: 0, costs: 0, result: 0, margin: null, hours: 0 };

function side(gross: number, m: ProjectMonth, hours: number): Side {
  const tax = c(gross * Number(m.tax_rate));
  const variable = c(gross * Number(m.variable_rate));
  const r = computeFinance({
    gross, tax, teamCost: Number(m.team_cost), directExpenses: c(Number(m.direct_expenses) + variable),
    fixedAlloc: Number(m.alloc_fixed), operationalAlloc: Number(m.alloc_operational), adminAlloc: Number(m.alloc_admin), performanceAlloc: Number(m.alloc_performance ?? 0), marginTarget: Number(m.margin_target),
  });
  return { gross: c(gross), tax, net: c(r.netRevenue), costs: c(r.totalCost), result: c(r.result), margin: r.margin, hours: c(hours) };
}

const nn = (v: unknown): number | null => (v == null ? null : Number(v));

function realSide(gross: number | null, m: ProjectMonth, hours: number | null): RealSide {
  const s = side(gross ?? 0, m, hours ?? 0);
  if (gross == null) return { gross: null, tax: null, net: null, costs: s.costs, result: null, margin: null, hours: hours == null ? null : s.hours };
  return { ...s, hours: hours == null ? null : s.hours };
}

/** One project-month. Planned keeps the stored month numbers (contracted revenue). */
export function compareMonth(m: ProjectMonth, a: ActualMonth | undefined): PvaMonth {
  const month = m.competence.substring(0, 7);
  const planned = side(Number(m.gross), m, Number(m.hours));
  const future = a ? a.is_future : false;
  const gross = future ? null : nn(a?.gross_realized);
  const hours = future ? null : nn(a?.hours_realized);
  const realized = future ? null : realSide(gross, m, hours);
  return { month, future, planned, realized, sources: [{ project_id: m.project_id, installments: a?.installments ?? [], hours }] };
}

function add(a: Side, b: Side): Side {
  const s = { gross: c(a.gross + b.gross), tax: c(a.tax + b.tax), net: c(a.net + b.net), costs: c(a.costs + b.costs), result: c(a.result + b.result), hours: c(a.hours + b.hours) };
  return { ...s, margin: s.net > 0 ? s.result / s.net : null };
}
const addN = (x: number | null, y: number | null) => (x == null && y == null ? null : c((x ?? 0) + (y ?? 0)));
function addReal(a: RealSide, b: RealSide): RealSide {
  const s = { gross: addN(a.gross, b.gross), tax: addN(a.tax, b.tax), net: addN(a.net, b.net), costs: c(a.costs + b.costs), result: addN(a.result, b.result), hours: addN(a.hours, b.hours) };
  return { ...s, margin: s.net != null && s.net > 0 && s.result != null ? s.result / s.net : null };
}

/** Sum project-months by competence. A month is future only if every input is future. */
export function sumByMonth(items: PvaMonth[]): PvaMonth[] {
  const map = new Map<string, PvaMonth>();
  for (const it of items) {
    const cur = map.get(it.month);
    if (!cur) { map.set(it.month, { ...it, sources: [...it.sources] }); continue; }
    cur.planned = add(cur.planned, it.planned);
    cur.realized = cur.realized && it.realized ? addReal(cur.realized, it.realized) : cur.realized ?? it.realized;
    cur.future = cur.future && it.future;
    cur.sources.push(...it.sources);
  }
  return [...map.values()].sort((x, y) => x.month.localeCompare(y.month));
}

/** Per metric: realized sums only months where it was launched, compared with the planned of those same months. */
export function metricTotals(months: PvaMonth[], key: MetricKey) {
  const started = months.filter((m) => m.realized);
  const launched = started.filter((m) => m.realized![key] != null);
  return {
    planned: launched.reduce((s, m) => c(s + m.planned[key]), 0),
    realized: launched.length ? launched.reduce((s, m) => c(s + (m.realized![key] as number)), 0) : null,
    monthsLaunched: launched.length,
    monthsStarted: started.length,
  };
}

/** Totals: realized sums only months that already started. */
export function totals(months: PvaMonth[]) {
  const planned = months.reduce((s, m) => add(s, m.planned), zero);
  const past = months.filter((m) => m.realized);
  const plannedToDate = past.reduce((s, m) => add(s, m.planned), zero);
  const launched = past.filter((m) => m.realized!.gross != null);
  const realized = launched.length ? launched.reduce<RealSide>((s, m) => addReal(s, m.realized!), { ...zero, gross: null, tax: null, net: null, result: null, hours: null }) : null;
  const plannedLaunched = launched.reduce((s, m) => add(s, m.planned), zero);
  return { planned, realized, plannedToDate, plannedLaunched };
}

/** Difference realized − planned; pct null when planned is zero. */
export function variance(planned: number, realized: number | null) {
  if (realized == null) return { diff: null, pct: null };
  const diff = c(realized - planned);
  return { diff, pct: planned !== 0 ? diff / Math.abs(planned) : null };
}
