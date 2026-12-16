import { describe, expect, it } from "vitest";
import { paginate, reconcileShared } from "./sharedStaff";

const p = (id: string, share: number, actual: number) => ({ project_id: id, name: id, share, dedicated: false, planned_hours: 80, actual_hours: actual });

describe("reconcileShared (1.0-05)", () => {
  it("R$ 6.000 em A e B: R$ 3.000 em cada, soma fecha e horas aparecem ao lado", () => {
    const r = reconcileShared({ competence: "2026-11-01", user_id: "u", name: "Ana", monthly_cost: 6000, projects: [p("A", 0.5, 100), p("B", 0.5, 40)] });
    expect(r.parts.map((x) => x.cost)).toEqual([3000, 3000]);
    expect(r.allocated).toBe(6000);
    expect(r.reconciles).toBe(true);
    expect(r.parts.map((x) => x.actual_hours)).toEqual([100, 40]);
    expect(r.parts[0].cost_per_actual_hour).toBe(30);
  });
  it("divisão por 3 com centavos fecha exatamente no custo", () => {
    const r = reconcileShared({ competence: "2026-11-01", user_id: "u", name: "Ana", monthly_cost: 1000, projects: [p("A", 1 / 3, 0), p("B", 1 / 3, 0), p("C", 1 / 3, 0)] });
    expect(r.allocated).toBe(1000);
    expect(r.reconciles).toBe(true);
  });
  it("horas sem custo cadastrado são sinalizadas e não somam custo", () => {
    const r = reconcileShared({ competence: "2026-11-01", user_id: "u", name: "Bia", monthly_cost: null, projects: [p("A", 0.5, 12), p("B", 0.5, 8)] });
    expect(r.missingCost).toBe(true);
    expect(r.unpricedHours).toBe(20);
    expect(r.allocated).toBe(0);
    expect(r.reconciles).toBe(false);
  });
});

describe("paginate (reconciliação)", () => {
  const items = Array.from({ length: 25 }, (_, i) => i + 1);

  it("primeira página de 10 traz os 10 primeiros e indica 3 páginas", () => {
    const r = paginate(items, 1, 10);
    expect(r.items).toEqual(items.slice(0, 10));
    expect(r.page).toBe(1);
    expect(r.totalPages).toBe(3);
    expect(r.from).toBe(1);
    expect(r.to).toBe(10);
    expect(r.total).toBe(25);
  });

  it("última página traz as 5 restantes", () => {
    const r = paginate(items, 3, 10);
    expect(r.items).toEqual([21, 22, 23, 24, 25]);
    expect(r.from).toBe(21);
    expect(r.to).toBe(25);
  });

  it("página além do fim volta para a última existente em vez de lista vazia", () => {
    const r = paginate(items, 9, 10);
    expect(r.page).toBe(3);
    expect(r.items).toEqual([21, 22, 23, 24, 25]);
  });

  it("lista vazia não quebra e não mostra intervalos", () => {
    const r = paginate([], 1, 10);
    expect(r.items).toEqual([]);
    expect(r.totalPages).toBe(1);
    expect(r.from).toBe(0);
    expect(r.to).toBe(0);
  });
});

import { splitFormula, splitFormulaText } from "./sharedStaff";
const brl = (v: number) => `R$ ${v.toFixed(2)}`;
describe("conta visível do pessoal compartilhado", () => {
  it("R$ 6.000 em 3 projetos: R$ 6.000 ÷ 3 = R$ 2.000 neste projeto", () => {
    const f = splitFormula(6000, 3, 2000)!;
    expect(f).toEqual({ monthly: 6000, projects: 3, part: 2000, residue: false });
    expect(splitFormulaText(f, brl, "neste projeto")).toBe("R$ 6000.00 ÷ 3 projetos = R$ 2000.00 neste projeto");
  });
  it("centavos que não dividem por igual são avisados", () => {
    const f = splitFormula(14434.5, 7, 2062.07)!;
    expect(f.residue).toBe(true);
    expect(splitFormulaText(f, brl, "neste projeto")).toBe("R$ 14434.50 ÷ 7 projetos ≈ R$ 2062.07 neste projeto");
  });
  it("sem custo, projeto único ou exclusivo não mostram conta", () => {
    expect(splitFormula(null, 3, 0)).toBeNull();
    expect(splitFormula(6000, 1, 6000)).toBeNull();
    expect(splitFormula(6000, 3, null)).toBeNull();
  });
});
