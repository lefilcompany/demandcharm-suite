import { describe, it, expect } from "vitest";
import { profitability } from "./profitability";
const a = { id: "a", name: "A", gross: 10000, netRevenue: 8000, totalCost: 4000, hours: 40, result: 4000, hoursWithoutCost: 0 };
const b = { id: "b", name: "B", gross: 0, netRevenue: 0, totalCost: 2000, hours: 10, result: -2000, hoursWithoutCost: 0 };
describe("profitability", () => {
  it("margem = resultado ÷ receita líquida; rentabilidade = resultado ÷ custo", () => {
    const r = profitability([a]).rows[0];
    expect(r.margin).toBe(0.5); expect(r.roi).toBe(1); expect(r.resultPerHour).toBe(100);
  });
  it("sem faturamento a margem fica indisponível e o projeto não conta como completo", () => {
    const r = profitability([a, b]);
    expect(r.rows[1].margin).toBeNull(); expect(r.coverage).toBe(0.5);
  });
  it("pró-bono é investimento: margem e rentabilidade comercial não se aplicam", () => {
    const r = profitability([{ ...b, proBono: true }]).rows[0];
    expect(r.margin).toBeNull();
    expect(r.roi).toBeNull();
    expect(r.totalCost).toBe(2000);
    expect(r.result).toBe(-2000);
    expect(r.complete).toBe(true);
  });
  it("total da equipe é calculado sobre as somas", () => {
    const t = profitability([a, b]).total;
    expect(t.result).toBe(2000); expect(t.margin).toBe(0.25); expect(t.roi).toBeCloseTo(2000 / 6000);
  });
  it("horas sem custo deixam o projeto incompleto", () => {
    expect(profitability([{ ...a, hoursWithoutCost: 2 }]).coverage).toBe(0);
  });
});
