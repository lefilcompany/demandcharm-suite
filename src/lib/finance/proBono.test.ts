import { describe, it, expect } from "vitest";
import { budgetUsage, revenueAlert } from "./proBono";
import { computeFinance } from "./engine";

describe("1.0-10 pró-bono", () => {
  it("sem receita: custos, resultado negativo, margem indisponível, status investimento e sem alerta", () => {
    const r = computeFinance({ gross: 0, tax: 0, teamCost: 5000, directExpenses: 800, marginTarget: 0.4, proBono: true });
    expect(r.totalCost).toBe(5800);
    expect(r.result).toBe(-5800);
    expect(r.margin).toBeNull();
    expect(r.status).toBe("investimento");
    expect(revenueAlert({ proBono: true, gross: 0 })).toBeNull();
  });
  it("projeto comercial sem receita continua com alerta e status prejuízo", () => {
    expect(revenueAlert({ proBono: false, gross: 0 })).toBe("Faturamento não configurado");
    expect(computeFinance({ gross: 0, tax: 0, teamCost: 100, directExpenses: 0, marginTarget: 0.4 }).status).toBe("prejuizo");
  });
  it("custo × verba: abaixo, igual, estouro e sem verba", () => {
    expect(budgetUsage(4000, 10000)).toMatchObject({ used: 0.4, balance: 6000, over: false });
    expect(budgetUsage(10000, 10000)).toMatchObject({ used: 1, balance: 0, over: false });
    expect(budgetUsage(12000, 10000)).toMatchObject({ balance: -2000, over: true });
    expect(budgetUsage(500, null)).toMatchObject({ used: null, balance: null });
  });
});
