// DRE gerencial por projeto: linhas, subtotais e margens a partir dos meses de get_project_finance_overview.
// O resultado gerencial é o mesmo de projectResult/computeFinance — a DRE só detalha.
import { computeMargins } from "./engine";
import type { PerformanceAllocationDetail, ProjectMonth } from "./projectRollup";

export type DreMonth = ProjectMonth & Partial<{
  team_cost_dedicated: number; team_cost_shared: number; people_dedicated: number; people_shared: number;
  direct_tech: number; direct_third: number; direct_travel: number; direct_events: number; direct_materials: number; direct_other: number; active_projects: number;
}>;

export type DreLineKey =
  | "gross" | "tax" | "net" | "staffDedicated" | "staffShared" | "variable" | "tech" | "third" | "travel" | "events" | "materials" | "otherDirect"
  | "directResult" | "indirect" | "managerialResult";

export interface Dre {
  values: Record<DreLineKey, number>;
  /** base das margens: receita líquida (1.0-09, via computeMargins) */
  directMargin: number | null;
  managerialMargin: number | null;
  peopleDedicated: number;
  peopleShared: number;
  /** meses cujo detalhamento não veio (ex.: fechados antes da DRE): pessoal e diretos ficam em uma linha só */
  undetailedMonths: number;
  /** detalhe de pessoal ocultado pelo backend (sem finance.view_employee_costs) */
  staffMasked: boolean;
  /** base de uma pessoa só: o valor de pessoal não pode ser exibido */
  staffRestricted: boolean;
  generalIndirect: number;
  generalBreakdown: { fixed: number; operational: number; admin: number };
  performanceIndirect: number;
  performanceDetails: PerformanceAllocationDetail[];
}

/** Presentation-only grouping: keep every direct cost while the executive model has three expense categories. */
export function otherDirectCosts(d: Dre): number {
  const v = d.values;
  return [v.variable, v.travel, v.events, v.materials, v.otherDirect].reduce((sum, n) => sum + Math.round(n * 100), 0) / 100;
}

const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);

export function computeDre(months: DreMonth[]): Dre {
  const t = { gross: 0, tax: 0, ded: 0, shr: 0, variable: 0, tech: 0, third: 0, travel: 0, events: 0, materials: 0, other: 0, indirect: 0 };
  let pd = 0, ps = 0, undetailed = 0, masked = false, restricted = false;
  let generalIndirect = 0, performanceIndirect = 0;
  let generalFixed = 0, generalOperational = 0, generalAdmin = 0;
  const performanceDetails: PerformanceAllocationDetail[] = [];
  for (const m of months) {
    t.gross += c(m.gross); t.tax += c(m.tax); t.variable += c(m.variable_costs);
    generalIndirect += c(m.alloc_fixed) + c(m.alloc_operational) + c(m.alloc_admin);
    generalFixed += c(m.alloc_fixed); generalOperational += c(m.alloc_operational); generalAdmin += c(m.alloc_admin);
    performanceIndirect += c(m.alloc_performance);
    t.indirect += c(m.alloc_fixed) + c(m.alloc_operational) + c(m.alloc_admin) + c(m.alloc_performance);
    for (const detail of m.alloc_performance_details ?? []) performanceDetails.push({ ...detail, amount: Number(detail.amount), competence: m.competence.substring(0, 7) });
    const mm = m as DreMonth & { staff_masked?: boolean; staff_restricted?: boolean };
    if (mm.staff_masked && m.direct_other != null) {
      masked = true; if (mm.staff_restricted) restricted = true;
      t.ded += c(m.team_cost);
      const named = c(m.direct_tech) + c(m.direct_third) + c(m.direct_travel) + c(m.direct_events) + c(m.direct_materials);
      t.tech += c(m.direct_tech); t.third += c(m.direct_third);
      t.travel += c(m.direct_travel); t.events += c(m.direct_events); t.materials += c(m.direct_materials);
      t.other += c(m.direct_expenses) - named;
      continue;
    }
    if (mm.staff_masked) { masked = true; if (mm.staff_restricted) restricted = true; }
    const detailed = m.team_cost_dedicated != null && m.direct_other != null;
    if (!detailed) undetailed++;
    if (detailed) {
      t.ded += c(m.team_cost_dedicated); t.shr += c(m.team_cost) - c(m.team_cost_dedicated);
      const named = c(m.direct_tech) + c(m.direct_third) + c(m.direct_travel) + c(m.direct_events) + c(m.direct_materials);
      t.tech += c(m.direct_tech); t.third += c(m.direct_third);
      t.travel += c(m.direct_travel); t.events += c(m.direct_events); t.materials += c(m.direct_materials);
      t.other += c(m.direct_expenses) - named;
      pd = Math.max(pd, Number(m.people_dedicated ?? 0)); ps = Math.max(ps, Number(m.people_shared ?? 0));
    } else {
      t.ded += c(m.team_cost); t.other += c(m.direct_expenses);
    }
  }
  const net = t.gross - t.tax;
  const directResult = net - t.ded - t.shr - t.variable - t.tech - t.third - t.travel - t.events - t.materials - t.other;
  const managerial = directResult - t.indirect;
  const v = (x: number) => x / 100;
  const m = computeMargins(net, directResult, managerial);
  return {
    values: {
      gross: v(t.gross), tax: v(t.tax), net: v(net), staffDedicated: v(t.ded), staffShared: v(t.shr),
      variable: v(t.variable), tech: v(t.tech), third: v(t.third), travel: v(t.travel), events: v(t.events), materials: v(t.materials), otherDirect: v(t.other),
      directResult: v(directResult), indirect: v(t.indirect), managerialResult: v(managerial),
    },
    directMargin: m.directMargin,
    managerialMargin: m.managerialMargin,
    peopleDedicated: pd, peopleShared: ps, undetailedMonths: undetailed, staffMasked: masked, staffRestricted: restricted,
    generalIndirect: v(generalIndirect),
    generalBreakdown: { fixed: v(generalFixed), operational: v(generalOperational), admin: v(generalAdmin) },
    performanceIndirect: v(performanceIndirect), performanceDetails,
  };
}

// ---- 1.0-02: deduções sobre a receita por competência ----
export type RateRow = { valid_from: string; tax_rate: number | null };
export type RateSource = { kind: "closed" | "team" | "missing"; since: string | null };

/**
 * Where a month's tax rate comes from. Tax is one team-wide rate (Configurações Gerais): the copy kept in each
 * project is never used. `appliedRate` is the rate the server charged; when it is above zero and no team row is
 * in force yet (months before the first one), the server default applied, so the month is not "missing".
 */
export function resolveRateSource(comp: string, closed: boolean, team: RateRow[], appliedRate?: number | null): RateSource {
  if (closed) return { kind: "closed", since: null };
  const m = comp.substring(0, 7);
  const t = team.filter((r) => r.tax_rate != null).sort((x, y) => x.valid_from.localeCompare(y.valid_from))
    .filter((r) => r.valid_from.substring(0, 7) <= m).pop() ?? null;
  if (t) return { kind: "team", since: t.valid_from.substring(0, 7) };
  return Number(appliedRate ?? 0) > 0 ? { kind: "team", since: null } : { kind: "missing", since: null };
}

export interface DeductionMonth { competence: string; gross: number; rate: number | null; tax: number; net: number; source: RateSource }
export interface Deductions { gross: number; tax: number; net: number; weightedRate: number | null; distinctRates: number; months: DeductionMonth[]; missing: string[] }

export function revenueDeductions(months: (DreMonth & { source?: RateSource })[]): Deductions {
  let g = 0, t = 0;
  const rates = new Set<number>();
  const out: DeductionMonth[] = months.map((m) => {
    const gross = c(m.gross), tax = c(m.tax);
    g += gross; t += tax;
    const source = m.source ?? { kind: "team", since: null };
    const rate = source.kind === "missing" ? null : m.tax_rate == null ? null : Number(m.tax_rate);
    if (rate != null && gross > 0) rates.add(rate);
    return { competence: m.competence.substring(0, 7), gross: gross / 100, rate, tax: tax / 100, net: (gross - tax) / 100, source };
  });
  const missing = out.filter((m) => m.gross > 0 && (m.rate == null || m.source.kind === "missing")).map((m) => m.competence);
  return { gross: g / 100, tax: t / 100, net: (g - t) / 100, weightedRate: g > 0 ? t / g : null, distinctRates: rates.size, months: out, missing };
}
