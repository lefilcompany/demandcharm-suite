import { describe, it, expect } from "vitest";
import { computeFinance, marginBand, costPerHour, marginGoalState, minimumPrice, resultLegendTones, resultTone, taxFor } from "./engine";

describe("finance engine", () => {
  it("applies 21% tax on gross", () => {
    expect(taxFor(10000, 0.21)).toBeCloseTo(2100);
  });

  it("computes result and margin from the documented formulas", () => {
    const r = computeFinance({ gross: 10000, tax: 2100, teamCost: 3000, directExpenses: 500, fixedAlloc: 200, operationalAlloc: 100, adminAlloc: 100, marginTarget: 0.4 });
    expect(r.netRevenue).toBe(7900);
    expect(r.contributionMargin).toBe(4400);
    expect(r.totalCost).toBe(3900);
    expect(r.result).toBe(4000);
    expect(r.margin).toBeCloseTo(4000 / 7900);
    expect(r.status).toBe("rentavel");
  });

  it("flags margin below the 40% target as atenção with deviation in p.p.", () => {
    const r = computeFinance({ gross: 10000, tax: 2100, teamCost: 5000, directExpenses: 0, marginTarget: 0.4 });
    expect(r.margin).toBeCloseTo(2900 / 7900);
    expect(r.deviationPp).toBeCloseTo((2900 / 7900 - 0.4) * 100);
    expect(r.status).toBe("atencao");
  });

  it("does not divide by zero when gross is zero", () => {
    const r = computeFinance({ gross: 0, tax: 0, teamCost: 1000, directExpenses: 0, marginTarget: 0.4 });
    expect(r.margin).toBeNull();
    expect(r.result).toBe(-1000);
    expect(r.status).toBe("prejuizo");
  });

  it("returns sem dados when there is nothing", () => {
    expect(computeFinance({ gross: 0, tax: 0, teamCost: 0, directExpenses: 0, marginTarget: 0.4 }).status).toBe("sem_dados");
  });

  it("negative result is prejuízo", () => {
    expect(computeFinance({ gross: 1000, tax: 210, teamCost: 900, directExpenses: 0, marginTarget: 0.4 }).status).toBe("prejuizo");
  });

  it("cost per hour and minimum price", () => {
    expect(costPerHour(7000, 140)).toBe(50);
    expect(costPerHour(7000, 0)).toBeNull();
    expect(minimumPrice(3900, 0.21, 0, 0.4)).toBeCloseTo(3900 / (0.79 * 0.6));
    expect(minimumPrice(1000, 0.5, 0.3, 0.4)).toBeNull();
  });

  it("result colour: red when negative, green when positive, neutral at zero", () => {
    expect(resultTone(-23416.67)).toBe("text-destructive");
    expect(resultTone(0.01)).toBe("text-success");
    expect(resultTone(0)).toBe("");
  });

  it("result legend shows only the colours the bars actually have", () => {
    expect(resultLegendTones([-100, -50])).toEqual([{ label: "Resultado (prejuízo)", color: "hsl(var(--destructive))" }]);
    expect(resultLegendTones([10, 0])).toEqual([{ label: "Resultado (lucro)", color: "hsl(var(--success))" }]);
    expect(resultLegendTones([-1, 2]).map((t) => t.label)).toEqual(["Resultado (prejuízo)", "Resultado (lucro)"]);
    expect(resultLegendTones([0])).toEqual([{ label: "Resultado", color: "hsl(var(--muted-foreground))" }]);
    expect(resultLegendTones([])).toEqual([{ label: "Resultado", color: "hsl(var(--muted-foreground))" }]);
  });

  it("margin goal: empty bar and prejudice copy below zero", () => {
    const s = marginGoalState(-2.81, 0.4);
    expect(s.tone).toBe("destructive");
    expect(s.progress).toBe(0);
    expect(s.text).toContain("Prejuízo");
    expect(s.text).toContain("Faltam 321 p.p.");
  });

  it("margin goal: partial bar below target, full bar when reached", () => {
    const below = marginGoalState(0.29, 0.4);
    expect(below.tone).toBe("primary");
    expect(below.progress).toBeCloseTo(0.725);
    expect(below.text).toContain("Faltam 11 p.p.");
    const ok = marginGoalState(0.52, 0.4);
    expect(ok.tone).toBe("success");
    expect(ok.progress).toBe(1);
    expect(ok.text).toContain("Meta de lucro batida");
    expect(ok.text).toContain("12 p.p. acima");
  });

  it("margin goal: no revenue explains why there is no margin", () => {
    const s = marginGoalState(null, 0.4);
    expect(s.tone).toBe("muted");
    expect(s.progress).toBe(0);
    expect(s.text).toContain("Margem indisponível");
  });

  it("o desvio da régua usa uma casa decimal, como o selo de margem", () => {
    expect(marginGoalState(0.374, 0.4).text).toContain("Faltam 2,6 p.p.");
    expect(marginBand(100, 0.374, 0.4).deviationPp).toBe(-2.6);
    expect(marginGoalState(0.427, 0.4).text).toContain("2,7 p.p. acima");
    expect(marginBand(100, 0.427, 0.4).deviationPp).toBe(2.7);
  });

  it("margem na fronteira da meta dá o mesmo veredito no status, no selo e na régua", () => {
    // 0,1 + 0,2 = 0,30000000000000004 em ponto flutuante: a meta é a mesma de 30%
    const target = 0.1 + 0.2;
    const r = computeFinance({ gross: 1000, tax: 0, teamCost: 700, directExpenses: 0, marginTarget: target });
    expect(r.margin).toBeLessThan(target);
    expect(r.status).toBe("rentavel");
    expect(marginBand(r.result, r.margin, target).band).toBe("meta_atingida");
    expect(marginGoalState(r.margin, target).tone).toBe("success");
  });
});

describe("faixas de margem (1.1-03)", () => {
  it("prejuízo = vermelho com desvio negativo", () => {
    const b = marginBand(-1000, -0.1, 0.4);
    expect([b.band, b.label, b.tone, b.deviationPp]).toEqual(["prejuizo", "Prejuízo", "destructive", -50]);
    expect(b.ariaLabel).toContain("50 pontos percentuais abaixo da meta");
  });
  it("positivo abaixo da meta = laranja", () => {
    const b = marginBand(2840, 0.284, 0.4);
    expect([b.band, b.label, b.tone, b.deviationPp]).toEqual(["abaixo_meta", "Abaixo da meta", "primary", -11.6]);
  });
  it("resultado zero fica abaixo da meta, não prejuízo", () => {
    expect(marginBand(0, 0, 0.4).band).toBe("abaixo_meta");
  });
  it("exatamente na meta e acima = verde", () => {
    expect(marginBand(4000, 0.4, 0.4)).toMatchObject({ band: "meta_atingida", tone: "success", deviationPp: 0 });
    const b = marginBand(5000, 0.5, 0.4);
    expect([b.label, b.deviationPp]).toEqual(["Meta atingida", 10]);
    expect(b.ariaLabel).toContain("acima da meta");
  });
  it("sem receita = estado próprio, sem desvio", () => {
    expect(marginBand(0, null, 0.4)).toMatchObject({ band: "sem_dados", label: "Sem dados", tone: "muted", deviationPp: null, text: "Margem indisponível" });
  });
  it("custo sem receita = prejuízo mesmo sem margem", () => {
    expect(marginBand(-500, null, 0.4)).toMatchObject({ band: "prejuizo", deviationPp: null });
  });
  it("pró-bono fica fora das faixas", () => {
    expect(marginBand(-500, null, 0.4, true)).toMatchObject({ band: "pro_bono", tone: "muted", deviationPp: null });
  });
});
