// Planned × realized per competence (month). Planned = contract/forecast numbers from
// _finance_project_month; realized = only installments marked realized in months already
// started, plus logged hours. Future months never have a realized side.
import { computeFinance } from "./engine";
import type { ProjectMonth } from "./projectRollup";

export interface ActualMonth { project_id: string; competence: string; is_future: boolean; gross_realized: number; hours_realized: number }

export interface Side { gross: number; tax: number; net: number; costs: number; result: number; margin: number | null; hours: number }
export interface PvaMonth { month: string; future: boolean; planned: Side; realized: Side | null }

const c = (v: number) => Math.round(v * 100) / 100;
const zero: Side = { gross: 0, tax: 0, net: 0, costs: 0, result: 0, margin: null, hours: 0 };

function side(gross: number, m: ProjectMonth, hours: number): Side {
  const tax = c(gross * Number(m.tax_rate));
  const variable = c(gross * Number(m.variable_rate));
  const r = computeFinance({
    gross, tax, teamCost: Number(m.team_cost), directExpenses: c(Number(m.direct_expenses) + variable),
    fixedAlloc: Number(m.alloc_fixed), operationalAlloc: Number(m.alloc_operational), adminAlloc: Number(m.alloc_admin), marginTarget: Number(m.margin_target),
  });
  return { gross: c(gross), tax, net: c(r.netRevenue), costs: c(r.totalCost), result: c(r.result), margin: r.margin, hours: c(hours) };
}

/** One project-month. Planned keeps the stored month numbers (contracted revenue). */
export function compareMonth(m: ProjectMonth, a: ActualMonth | undefined): PvaMonth {
  const month = m.competence.substring(0, 7);
  const planned = side(Number(m.gross), m, Number(m.hours));
  const future = a ? a.is_future : false;
  const realized = future ? null : side(Number(a?.gross_realized ?? 0), m, Number(a?.hours_realized ?? 0));
  return { month, future, planned, realized };
}

function add(a: Side, b: Side): Side {
  const s = { gross: c(a.gross + b.gross), tax: c(a.tax + b.tax), net: c(a.net + b.net), costs: c(a.costs + b.costs), result: c(a.result + b.result), hours: c(a.hours + b.hours) };
  return { ...s, margin: s.net > 0 ? s.result / s.net : null };
}

/** Sum project-months by competence. A month is future only if every input is future. */
export function sumByMonth(items: PvaMonth[]): PvaMonth[] {
  const map = new Map<string, PvaMonth>();
  for (const it of items) {
    const cur = map.get(it.month);
    if (!cur) { map.set(it.month, { ...it }); continue; }
    cur.planned = add(cur.planned, it.planned);
    cur.realized = cur.realized && it.realized ? add(cur.realized, it.realized) : cur.realized ?? it.realized;
    cur.future = cur.future && it.future;
  }
  return [...map.values()].sort((x, y) => x.month.localeCompare(y.month));
}

/** Totals: realized sums only months that already started. */
export function totals(months: PvaMonth[]) {
  const planned = months.reduce((s, m) => add(s, m.planned), zero);
  const past = months.filter((m) => m.realized);
  const realized = past.length ? past.reduce((s, m) => add(s, m.realized!), zero) : null;
  const plannedToDate = past.reduce((s, m) => add(s, m.planned), zero);
  return { planned, realized, plannedToDate };
}

/** Difference realized − planned; pct null when planned is zero. */
export function variance(planned: number, realized: number | null) {
  if (realized == null) return { diff: null, pct: null };
  const diff = c(realized - planned);
  return { diff, pct: planned !== 0 ? diff / Math.abs(planned) : null };
}
