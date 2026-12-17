import { describe, expect, it } from "vitest";
import { projectResult, revenueComposition, settingsFor, sumMonths, type ProjectMonth } from "./projectRollup";

const m = (p: Partial<ProjectMonth>): ProjectMonth => ({
  project_id: "p", competence: "2026-10-01", period_status: "open", board_ids: [], tax_rate: 0.21, variable_rate: 0, margin_target: 0.4,
  gross: 0, tax: 0, variable_costs: 0, direct_expenses: 0, alloc_fixed: 0, alloc_operational: 0, alloc_admin: 0,
  team_cost: 0, hours: 0, hours_without_cost: 0, people_without_cost: 0, ...p,
});

describe("project rollup", () => {
  it("sums cents exactly across months", () => {
    expect(sumMonths([m({ gross: 0.1 }), m({ gross: 0.2 })]).gross).toBe(0.3);
    expect(sumMonths([m({ alloc_fixed: 33.33 }), m({ alloc_fixed: 33.33 }), m({ alloc_fixed: 33.34 })]).fixed).toBe(100);
  });

  it("computes result and margin with variable costs as expense", () => {
    const r = projectResult([m({ gross: 10000, tax: 2100, variable_costs: 500, direct_expenses: 400, team_cost: 3000, alloc_fixed: 1000 })]);
    expect(r.result).toBe(3000);
    expect(r.margin).toBeCloseTo(3000 / 7900);
    expect(r.status).toBe("atencao");
  });

  it("a composição do faturamento soma o faturamento e o rateio inclui os custos por performance", () => {
    // caso do E2E: fee de 30.000, imposto 12%, variáveis 10%, direto 1.234,56, rateio geral 2.874,89 e performance 1.333,34
    const r = projectResult([m({ gross: 30000, tax: 3600, variable_costs: 3000, direct_expenses: 1234.56, team_cost: 4166.67,
      alloc_fixed: 1463.42, alloc_operational: 914.63, alloc_admin: 496.84, alloc_performance: 1333.34 })]);
    const c = revenueComposition(r);
    expect(c.indirect).toBe(4208.23);
    expect(c.result).toBe(13790.54);
    expect(Math.round((c.taxes + c.team + c.direct + c.indirect + c.result) * 100) / 100).toBe(30000);
  });

  it("no prejuízo a fatia de resultado é zero, nunca negativa", () => {
    expect(revenueComposition(projectResult([m({ gross: 1000, tax: 210, team_cost: 2000 })])).result).toBe(0);
  });

  it("no revenue gives no margin", () => {
    expect(projectResult([m({ team_cost: 500 })]).margin).toBeNull();
  });

  it("picks the settings in effect for the month", () => {
    const rows = [{ valid_from: "2026-01-01", v: 1 }, { valid_from: "2026-09-01", v: 2 }];
    expect(settingsFor(rows, "2026-08")?.v).toBe(1);
    expect(settingsFor(rows, "2026-10")?.v).toBe(2);
    expect(settingsFor(rows, "2025-12")).toBeNull();
  });
});

import { splitContract } from "./revenueContract";
describe("demanda 01 — o resultado respeita o período", () => {
  const months = splitContract(120000, "2026-01-01", 12, "months").map((p) => m({ competence: p.competence, gross: p.amount, tax: p.amount * 0.21 }));
  it("um mês selecionado mostra R$ 10.000 de bruto, R$ 2.100 de impostos e R$ 7.900 líquidos", () => {
    const r = projectResult([months[0]]);
    expect(r.totals.gross).toBe(10000);
    expect(r.totals.tax).toBe(2100);
    expect(r.netRevenue).toBe(7900);
  });
  it("os 12 meses somam o total do contrato", () => {
    const r = projectResult(months);
    expect(r.totals.gross).toBe(120000);
    expect(r.totals.tax).toBe(25200);
  });
});

describe("demanda 04 — pró-bono sem receita ou lucro indevido", () => {
  it("R$ 5.000 de equipe gera resultado de −R$ 5.000, sem faturamento nem impostos", () => {
    const r = projectResult([m({ gross: 0, tax: 0, team_cost: 5000 })], { proBono: true });
    expect(r.gross).toBe(0);
    expect(r.tax).toBe(0);
    expect(r.result).toBe(-5000);
    expect(r.margin).toBeNull();
    expect(r.status).toBe("investimento");
  });
});

describe("demanda 02 — imposto sobre o faturamento do mês", () => {
  const months = splitContract(120000, "2026-01-01", 12, "months").map((p) => m({ competence: p.competence, gross: p.amount, tax: p.amount * 0.21 }));
  it("trimestre e ano são a soma dos meses, nunca 21% do valor global em um mês", () => {
    const one = projectResult([months[0]]);
    const quarter = projectResult(months.slice(0, 3));
    expect(quarter.totals.tax).toBe(one.totals.tax * 3);
    expect(quarter.netRevenue).toBe(23700);
    expect(projectResult(months).netRevenue).toBe(94800);
  });
  it("margem usa a receita após impostos como base", () => {
    const r = projectResult([m({ gross: 10000, tax: 2100, team_cost: 3950 })]);
    expect(r.margin).toBeCloseTo(0.5);
  });
});
