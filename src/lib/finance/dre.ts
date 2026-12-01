// DRE gerencial por projeto: linhas, subtotais e margens a partir dos meses de get_project_finance_overview.
// O resultado gerencial é o mesmo de projectResult/computeFinance — a DRE só detalha.
import type { ProjectMonth } from "./projectRollup";

export type DreMonth = ProjectMonth & Partial<{
  team_cost_dedicated: number; team_cost_shared: number; people_dedicated: number; people_shared: number;
  direct_tech: number; direct_third: number; direct_other: number; active_projects: number;
}>;

export type DreLineKey =
  | "gross" | "tax" | "net" | "staffDedicated" | "staffShared" | "variable" | "tech" | "third" | "otherDirect"
  | "directResult" | "indirect" | "managerialResult";

export interface Dre {
  values: Record<DreLineKey, number>;
  /** base das margens: receita bruta (decisão pendente da gestão; trocar aqui) */
  directMargin: number | null;
  managerialMargin: number | null;
  peopleDedicated: number;
  peopleShared: number;
  /** meses cujo detalhamento não veio (ex.: fechados antes da DRE): pessoal e diretos ficam em uma linha só */
  undetailedMonths: number;
}

const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);

export function computeDre(months: DreMonth[]): Dre {
  const t = { gross: 0, tax: 0, ded: 0, shr: 0, variable: 0, tech: 0, third: 0, other: 0, indirect: 0 };
  let pd = 0, ps = 0, undetailed = 0;
  for (const m of months) {
    t.gross += c(m.gross); t.tax += c(m.tax); t.variable += c(m.variable_costs);
    t.indirect += c(m.alloc_fixed) + c(m.alloc_operational) + c(m.alloc_admin);
    const detailed = m.team_cost_dedicated != null && m.direct_other != null;
    if (!detailed) undetailed++;
    if (detailed) {
      t.ded += c(m.team_cost_dedicated); t.shr += c(m.team_cost) - c(m.team_cost_dedicated);
      t.tech += c(m.direct_tech); t.third += c(m.direct_third);
      t.other += c(m.direct_expenses) - c(m.direct_tech) - c(m.direct_third);
      pd = Math.max(pd, Number(m.people_dedicated ?? 0)); ps = Math.max(ps, Number(m.people_shared ?? 0));
    } else {
      t.ded += c(m.team_cost); t.other += c(m.direct_expenses);
    }
  }
  const net = t.gross - t.tax;
  const directResult = net - t.ded - t.shr - t.variable - t.tech - t.third - t.other;
  const managerial = directResult - t.indirect;
  const v = (x: number) => x / 100;
  const base = t.gross;
  return {
    values: {
      gross: v(t.gross), tax: v(t.tax), net: v(net), staffDedicated: v(t.ded), staffShared: v(t.shr),
      variable: v(t.variable), tech: v(t.tech), third: v(t.third), otherDirect: v(t.other),
      directResult: v(directResult), indirect: v(t.indirect), managerialResult: v(managerial),
    },
    directMargin: base > 0 ? directResult / base : null,
    managerialMargin: base > 0 ? managerial / base : null,
    peopleDedicated: pd, peopleShared: ps, undetailedMonths: undetailed,
  };
}
