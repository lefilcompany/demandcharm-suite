import { describe, expect, it } from "vitest";
import { performanceBase, resultPerHead, revenuePerHead, teamBase } from "./perHead";

describe("resultado por cabeça", () => {
  it("base zero é indisponível, nunca divide por zero", () => {
    expect(resultPerHead(10000, 0)).toBeNull();
  });
  it("média das contagens mensais no período", () => {
    const months = [{ competence: "2026-01-01", total: 4 }, { competence: "2026-02-01", total: 6 }];
    expect(teamBase(months)).toBe(5);
    expect(resultPerHead(50000, teamBase(months))).toBe(10000);
  });
  it("pessoa compartilhada conta uma vez no total (contagem distinta vem do banco)", () => {
    // 2 pessoas, uma em duas performances: total 2, cada performance conta a pessoa uma vez
    const months = [{ competence: "2026-01-01", total: 2, by_performance: { a: 2, b: 1 } }];
    expect(teamBase(months)).toBe(2);
    expect(performanceBase(months, "a")).toBe(2);
    expect(performanceBase(months, "b")).toBe(1);
    expect(performanceBase(months, "c")).toBe(0);
  });
});

describe("receita por cabeça", () => {
  it("base zero deixa bruta e líquida indisponíveis", () => {
    expect(revenuePerHead(1000, 900, 0)).toEqual({ gross: null, net: null });
  });
  it("valor × base reconcilia com a receita", () => {
    const r = revenuePerHead(100000, 85000, 4);
    expect(r).toEqual({ gross: 25000, net: 21250 });
    expect((r.gross ?? 0) * 4).toBe(100000);
    expect((r.net ?? 0) * 4).toBe(85000);
  });
});
