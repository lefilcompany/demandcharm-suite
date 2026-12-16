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

import {
  addDays, billingModelOf, daysInclusive, monthlyContract, parcelSchedule, parcelsByMonth, parcelsError, parcelsTotal, parcelTax,
  projectBilling, splitEqually, taxRateFor, wholeProjectRange, type BillingRow,
} from "./revenueContract";

describe("modelo de faturamento — mensal × global (reunião de 16/12/2026, 11h43)", () => {
  it("identifica o modelo pelo lançamento e, sem ele, pelo tipo de contrato do cliente", () => {
    expect(billingModelOf("global", "fee_mensal")).toBe("global");
    expect(billingModelOf("monthly", "sazonal")).toBe("monthly");
    expect(billingModelOf(null, "sazonal")).toBe("global");
    expect(billingModelOf(null, "fee_mensal")).toBe("monthly");
    expect(billingModelOf(undefined, null)).toBe("monthly");
  });

  it("contrato mensal mantém a referência mensal: R$ 10.000 por mês em 12 meses", () => {
    const c = monthlyContract(10000, "2026-05-29", 12);
    expect(c.rows).toHaveLength(12);
    expect(c.rows.every((r) => r.amount === 10000)).toBe(true);
    expect(c.rows[0].competence).toBe("2026-05-01");
    expect(c.rows[11].competence).toBe("2027-04-01");
    expect(c.total).toBe(120000);
    expect(monthlyContract(0, "2026-05-01", 12).rows).toEqual([]);
  });

  it("projeto sazonal mantém o valor global: as parcelas somam exatamente o total", () => {
    const p = parcelSchedule(25000, "2026-10-30", [30, 60]);
    expect(p).toEqual([{ due_date: "2026-11-29", amount: 12500 }, { due_date: "2026-12-29", amount: 12500 }]);
    expect(parcelsTotal(p)).toBe(25000);
    expect(parcelsError(25000, "2026-10-30", "2026-12-29", p)).toBeNull();
  });

  it("parcelamento em 30, 45, 60 e 90 dias cai nos meses de cada data, inclusive meses diferentes", () => {
    const p = parcelSchedule(35670, "2026-12-16", [30, 45, 60, 90]);
    expect(p.map((x) => x.due_date)).toEqual(["2027-01-15", "2027-01-30", "2027-02-14", "2027-03-16"]);
    expect(parcelsTotal(p)).toBe(35670);
    const byMonth = parcelsByMonth(p);
    expect(byMonth.map((m) => m.competence)).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"]);
    expect(byMonth[0].amount).toBe(17835); // duas parcelas no mesmo mês somam uma vez só
    expect(parcelsTotal(byMonth)).toBe(35670); // o período soma o valor global, nunca mais do que ele
  });

  it("parcela única em 45 dias e centavos que não dividem igual", () => {
    expect(parcelSchedule(35670, "2026-12-16", [45])).toEqual([{ due_date: "2027-01-30", amount: 35670 }]);
    const p = parcelSchedule(100, "2026-01-01", [30, 60, 90]);
    expect(p.map((x) => x.amount)).toEqual([33.33, 33.33, 33.34]);
    expect(parcelsTotal(p)).toBe(100);
    expect(splitEqually(10, [{ amount: 9 }, { amount: 0 }, { amount: 0 }]).map((x) => x.amount)).toEqual([3.33, 3.33, 3.34]);
  });

  it("recusa contrato global cuja soma das parcelas difere do valor global ou com datas inválidas", () => {
    const p = [{ due_date: "2026-11-29", amount: 12500 }, { due_date: "2026-12-29", amount: 12000 }];
    expect(parcelsError(25000, "2026-10-30", "2026-12-29", p)).toBe("SUM_MISMATCH");
    expect(parcelsError(25000, "2026-10-30", "2026-10-01", p)).toBe("DELIVERY_BEFORE_SIGNATURE");
    expect(parcelsError(25000, "2026-10-30", "2026-12-29", [{ due_date: "2026-10-01", amount: 25000 }])).toBe("PARCEL_BEFORE_SIGNATURE");
    expect(parcelsError(25000, "2026-10-30", "2026-12-29", [])).toBe("NO_PARCELS");
    expect(parcelsError(0, "2026-10-30", "2026-12-29", p)).toBe("NO_TOTAL");
    // parcela já em mês fechado conta na soma
    expect(parcelsError(25000, "2026-10-30", "2026-12-29", [{ due_date: "2026-12-29", amount: 12500 }], 1250000)).toBeNull();
  });

  it("datas: prazo em dias e vigência contando assinatura e entrega", () => {
    expect(addDays("2026-12-16", 45)).toBe("2027-01-30");
    expect(daysInclusive("2026-12-16", "2027-01-29")).toBe(45);
    expect(daysInclusive("2026-12-16", "2026-12-16")).toBe(1);
  });

  it("exemplo validado na reunião: duas notas de R$ 12.500 geram R$ 2.625 de imposto cada, R$ 5.250 no total", () => {
    const p = parcelSchedule(25000, "2026-10-30", [30, 60]);
    const taxes = p.map((x) => parcelTax(x.amount, 0.21));
    expect(taxes).toEqual([2625, 2625]);
    expect(taxes.reduce((a, b) => a + b, 0)).toBe(5250);
  });

  it("usa a alíquota da equipe em vigor no mês da nota", () => {
    const rates = [{ valid_from: "2026-01-01", tax_rate: 0.21 }, { valid_from: "2027-01-01", tax_rate: 0.18 }];
    expect(taxRateFor("2026-11-29", rates)).toBe(0.21);
    expect(taxRateFor("2027-01-15", rates)).toBe(0.18);
    expect(taxRateFor("2025-12-01", rates)).toBeNull();
  });
});

describe("resumo do faturamento do projeto por modelo", () => {
  const today = "2026-12-16";
  const global = (due: string, amount: number): BillingRow => ({ contract_id: "g", competence: `${due.substring(0, 7)}-01`, gross_amount: amount, billing_model: "global", due_date: due, contract_start: "2026-10-30", contract_duration: 61, contract_unit: "days" });
  const monthly = (m: string, amount: number): BillingRow => ({ contract_id: "m", competence: `${m}-01`, gross_amount: amount, billing_model: "monthly", contract_start: "2026-06-08", contract_duration: 1, contract_unit: "years" });

  it("sazonal: apresenta o valor bruto total e a vigência da assinatura à entrega final", () => {
    const b = projectBilling([global("2026-11-29", 12500), global("2026-12-29", 12500)], "sazonal", today);
    expect(b.model).toBe("global");
    expect(b.globalTotal).toBe(25000);
    expect(b.monthlyReference).toBeNull();
    expect([b.signed, b.delivery]).toEqual(["2026-10-30", "2026-12-29"]);
    expect(wholeProjectRange(b)).toEqual({ from: "2026-10", to: "2026-12", truncated: false });
  });

  it("mensal: a referência é o faturamento bruto do mês atual, não o total do contrato", () => {
    const rows = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"].map((m) => monthly(m, 7900));
    const b = projectBilling(rows, "fee_mensal", today);
    expect(b.model).toBe("monthly");
    expect(b.monthlyReference).toBe(7900);
    expect(b.referenceMonth).toBe("2026-12-01");
    expect(b.globalTotal).toBe(0);
  });

  it("contrato mensal que ainda não começou usa o primeiro mês como referência", () => {
    expect(projectBilling([monthly("2027-03", 5000), monthly("2027-04", 5000)], null, today).referenceMonth).toBe("2027-03-01");
  });

  it("lançamento antigo sem modelo segue o tipo de contrato do cliente", () => {
    const legacy: BillingRow = { contract_id: "x", competence: "2026-10-01", gross_amount: 12500 };
    expect(projectBilling([legacy], "sazonal", today).model).toBe("global");
    expect(projectBilling([legacy], "fee_mensal", today).model).toBe("monthly");
    expect(projectBilling([], "sazonal", today).model).toBeNull();
  });

  it("projeto com os dois modelos soma cada um no seu indicador, sem misturar", () => {
    const b = projectBilling([global("2026-11-29", 25000), monthly("2026-12", 7900)], null, today);
    expect([b.model, b.globalTotal, b.monthlyReference]).toEqual(["mixed", 25000, 7900]);
  });

  it("projeto inteiro maior que 25 meses é cortado no limite do painel", () => {
    expect(wholeProjectRange({ from: "2025-01", to: "2027-06" })).toEqual({ from: "2025-01", to: "2027-01", truncated: true });
    expect(wholeProjectRange({ from: null, to: null })).toBeNull();
  });
});

import { amendMonthly } from "./revenueContract";
describe("alteração de contrato mensal", () => {
  const cur = monthlyContract(10000, "2026-01-01", 12).rows;
  it("novo valor mensal vale do mês escolhido em diante; meses anteriores e fechados não mudam", () => {
    const a = amendMonthly(cur, new Set(["2026-08-01"]), 12000, "2026-01-01", 12, "2026-07-01");
    expect(a.kept.map((r) => r.competence)).toEqual(["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01", "2026-08-01"]);
    expect(a.rows.map((r) => r.competence)).toEqual(["2026-07-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]);
    expect(a.rows.every((r) => r.amount === 12000)).toBe(true);
    expect(a.total).toBe(7 * 10000 + 5 * 12000);
  });
  it("prorrogar de 12 para 18 meses mantém a referência mensal", () => {
    const a = amendMonthly(cur, new Set(), 10000, "2026-01-01", 18, "2027-01-01");
    expect(a.rows).toHaveLength(6);
    expect(a.total).toBe(180000);
  });
  it("recusa quando não sobra mês em aberto", () => {
    expect(() => amendMonthly(cur, new Set(), 12000, "2026-01-01", 12, "2027-06-01")).toThrow("NO_OPEN_MONTHS");
  });
});
