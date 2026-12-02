import { describe, it, expect } from "vitest";
import { computeDre, otherDirectCosts, type DreMonth } from "./dre";
import { projectResult } from "./projectRollup";

const base: DreMonth = {
  project_id: "p", competence: "2026-11-01", period_status: "open", board_ids: ["b"], tax_rate: 0.1, variable_rate: 0.05,
  margin_target: 0.4, gross: 10000, tax: 1000, variable_costs: 500, direct_expenses: 900, alloc_fixed: 300, alloc_operational: 200,
  alloc_admin: 100, team_cost: 4000, hours: 160, hours_without_cost: 0, people_without_cost: 0,
  team_cost_dedicated: 3000, team_cost_shared: 1000, people_dedicated: 1, people_shared: 2,
  direct_tech: 400, direct_third: 300, direct_other: 200,
};

describe("computeDre", () => {
  it("agrupa outros custos sem duplicar pessoal, tecnologia ou terceiros e preserva o resultado do motor", () => {
    const month = { ...base, direct_expenses: 1500.15, direct_travel: 200.05, direct_events: 300.05, direct_materials: 100.05 };
    const d = computeDre([month]);
    expect(otherDirectCosts(d)).toBe(1300.15);
    const direct = d.values.net - d.values.staffDedicated - d.values.staffShared - d.values.tech - d.values.third - otherDirectCosts(d);
    expect(Math.round(direct * 100) / 100).toBe(2999.85);
    expect(Math.round((direct - d.values.indirect) * 100) / 100).toBe(d.values.managerialResult);
    expect(d.values.managerialResult).toBe(Math.round(projectResult([month]).result * 100) / 100);
  });
  it("mantém custos legados sem detalhamento no agrupamento executivo", () => {
    const { team_cost_dedicated, direct_other, ...old } = base;
    expect(otherDirectCosts(computeDre([old]))).toBe(1400);
  });
  it("fecha os subtotais e bate com o resultado do motor (lucro)", () => {
    const d = computeDre([base]);
    expect(d.values.net).toBe(9000);
    expect(d.values.directResult).toBe(9000 - 3000 - 1000 - 500 - 400 - 300 - 200);
    expect(d.values.managerialResult).toBe(3600 - 600);
    expect(d.values.managerialResult).toBe(projectResult([base]).result);
    expect(d.managerialMargin).toBeCloseTo(3000 / 9000);
  });
  it("prejuízo mantém sinal e margem negativa", () => {
    const d = computeDre([{ ...base, gross: 1000, tax: 100, variable_costs: 50 }]);
    expect(d.values.managerialResult).toBeLessThan(0);
    expect(d.managerialMargin!).toBeLessThan(0);
  });
  it("receita zero: margens indisponíveis", () => {
    const d = computeDre([{ ...base, gross: 0, tax: 0, variable_costs: 0 }]);
    expect(d.directMargin).toBeNull();
    expect(d.managerialMargin).toBeNull();
  });
  it("mês sem detalhamento cai em dedicado/outros sem perder valor", () => {
    const { team_cost_dedicated, direct_other, ...old } = base;
    const d = computeDre([old as DreMonth]);
    expect(d.values.staffDedicated).toBe(4000);
    expect(d.values.otherDirect).toBe(900);
    expect(d.undetailedMonths).toBe(1);
    expect(d.values.managerialResult).toBe(projectResult([base]).result);
  });
});

import { resolveRateSource, revenueDeductions } from "./dre";
describe("revenueDeductions (1.0-02)", () => {
  const mk = (competence: string, gross: number, rate: number, extra: object = {}) =>
    ({ competence: `${competence}-01`, gross, tax: gross * rate, tax_rate: rate, period_status: "open", ...extra }) as any;
  it("R$ 30.000 × 12% → dedução 3.600, líquida 26.400", () => {
    const d = revenueDeductions([mk("2026-03", 30000, 0.12)]);
    expect(d.tax).toBe(3600); expect(d.net).toBe(26400); expect(d.weightedRate).toBeCloseTo(0.12);
  });
  it("alíquotas diferentes por mês usam média ponderada", () => {
    const d = revenueDeductions([mk("2026-01", 10000, 0.1), mk("2026-02", 30000, 0.2)]);
    expect(d.tax).toBe(7000); expect(d.weightedRate).toBeCloseTo(0.175); expect(d.distinctRates).toBe(2);
  });
  it("mês sem alíquota vigente é sinalizado", () => {
    const d = revenueDeductions([{ ...mk("2026-01", 5000, 0), source: { kind: "missing", since: null } }]);
    expect(d.missing).toEqual(["2026-01"]);
  });
  it("vigência: usa o padrão da equipe válido no mês; mês fechado usa o fechamento", () => {
    const team = [{ valid_from: "2026-01-01", tax_rate: 0.1 }, { valid_from: "2026-06-01", tax_rate: 0.15 }];
    expect(resolveRateSource("2026-03-01", false, null, team)).toEqual({ kind: "team", since: "2026-01" });
    expect(resolveRateSource("2026-07-01", false, null, team)).toEqual({ kind: "team", since: "2026-06" });
    expect(resolveRateSource("2025-12-01", false, null, team).kind).toBe("missing");
    expect(resolveRateSource("2026-07-01", true, null, team).kind).toBe("closed");
  });
  it("precedência: valor copiado do perfil ao projeto vence o padrão da equipe; mês fechado vence ambos", () => {
    const team = [{ valid_from: "2026-01-01", tax_rate: 0.1 }];
    const preset = [{ valid_from: "2026-02-01", tax_rate: 0.08 }];
    expect(resolveRateSource("2026-05-01", false, preset, team)).toEqual({ kind: "preset", since: "2026-02" });
    expect(resolveRateSource("2026-05-01", false, null, team)).toEqual({ kind: "team", since: "2026-01" });
    expect(resolveRateSource("2026-05-01", true, preset, team).kind).toBe("closed");
  });
});
