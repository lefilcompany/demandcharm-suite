import { describe, it, expect } from "vitest";
import { splitContract, contractEnd } from "./revenueContract";

describe("splitContract", () => {
  it("months: total dividido pelos meses", () => {
    const r = splitContract(30000, "2026-11-01", 3, "months");
    expect(r).toEqual([
      { competence: "2026-11-01", amount: 10000 },
      { competence: "2026-12-01", amount: 10000 },
      { competence: "2027-01-01", amount: 10000 },
    ]);
  });
  it("years: total ÷ anos, cada ano em 12 meses", () => {
    const r = splitContract(360000, "2026-01-01", 3, "years");
    expect(r).toHaveLength(36);
    expect(r[0].amount).toBe(10000);
    expect(r.reduce((s, x) => s + x.amount, 0)).toBeCloseTo(360000, 2);
  });
  it("days: proporcional aos dias de cada mês", () => {
    const r = splitContract(1500, "2026-11-25", 15, "days");
    expect(r).toEqual([
      { competence: "2026-11-01", amount: 600 },
      { competence: "2026-12-01", amount: 900 },
    ]);
  });
  it("centavos de arredondamento vão para o último mês", () => {
    const r = splitContract(100, "2026-01-01", 3, "months");
    expect(r.map((x) => x.amount)).toEqual([33.33, 33.33, 33.34]);
  });
  it("fim do contrato", () => {
    expect(contractEnd("2026-11-25", 15, "days")).toBe("2026-12-09");
    expect(contractEnd("2026-11-01", 2, "months")).toBe("2026-12-31");
  });
});

import { amendContract, sumByMonth } from "./revenueContract";
describe("1.0-03 múltiplos contratos", () => {
  it("dois contratos simultâneos somam por mês e no total sem duplicar", () => {
    const a = splitContract(120000, "2026-01-01", 12, "months");
    const b = splitContract(30000, "2026-02-01", 3, "months");
    const m = sumByMonth([a, b]);
    expect(m.get("2026-01-01")).toBe(10000);
    expect(m.get("2026-02-01")).toBe(20000);
    expect(m.get("2026-05-01")).toBe(10000);
    expect([...m.values()].reduce((s, v) => s + v, 0)).toBe(150000);
  });
  it("alteração autorizada mantém mês fechado e fecha no novo total", () => {
    const cur = splitContract(120000, "2026-01-01", 12, "months");
    const { kept, rows } = amendContract(cur, new Set(["2026-01-01", "2026-02-01"]), 150000, "2026-01-01", 12, "months", "2026-01-01");
    expect(kept.map((k) => k.amount)).toEqual([10000, 10000]);
    expect(rows).toHaveLength(10);
    expect(rows.reduce((s, r) => s + r.amount, 0) + 20000).toBe(150000);
    expect(rows.some((r) => r.competence === "2026-01-01")).toBe(false);
  });
  it("recusa novo total abaixo do que já está fechado", () => {
    const cur = splitContract(120000, "2026-01-01", 12, "months");
    expect(() => amendContract(cur, new Set(["2026-01-01", "2026-02-01"]), 15000, "2026-01-01", 12, "months", "2026-03-01")).toThrow("BALANCE_NEGATIVE");
  });
});

import { isSingleMonth, monthlyRange } from "./revenueContract";
describe("demanda 01 — periodicidade", () => {
  it("contrato de R$ 120.000 em 12 meses entra como R$ 10.000 por mês", () => {
    const r = splitContract(120000, "2026-01-01", 12, "months");
    expect(r).toHaveLength(12);
    expect(r.every((x) => x.amount === 10000)).toBe(true);
    expect(monthlyRange(r)).toEqual({ min: 10000, max: 10000 });
    expect(isSingleMonth(r)).toBe(false);
  });
  it("valor inteiro em um único mês é sinalizado", () => {
    expect(isSingleMonth(splitContract(60000, "2026-12-01", 1, "months"))).toBe(true);
    expect(isSingleMonth(splitContract(1500, "2026-11-25", 15, "days"))).toBe(false);
    expect(isSingleMonth([])).toBe(false);
  });
});
