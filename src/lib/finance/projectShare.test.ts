import { describe, expect, it } from "vitest";
import { shareAll, shareAmount } from "./projectShare";

describe("rateio por projeto ativo", () => {
  it("8.800 de custo fixo entre 12 projetos ativos = 733,33", () => expect(shareAmount(8800, 12)).toBe(733.33));
  it("com 11 projetos ativos a parte sobe para 800,00", () => expect(shareAmount(8800, 11)).toBe(800));
  it("sem projetos ativos ninguém recebe custo", () => expect(shareAmount(8800, 0)).toBe(0));
  it("planilha: fixo 8.800 + operacional 10.000 + adm 14.000 entre 12", () =>
    expect(shareAll({ fixa: 8800, operacional: 10000, administrativa: 14000 }, 12).totalPerProject).toBe(2733.33));
});

import { splitByDays } from "./projectShare";
describe("rateio homologado (1.0-08)", () => {
  const p = (id: string, days: number, proBono = false) => ({ id, name: id, days, proBono });
  it("a soma das partes é exatamente o custo de origem", () => {
    const r = splitByDays(100, [p("a", 30), p("b", 30), p("c", 30)]);
    expect(r.parts.map((x) => x.amount).reduce((s, v) => s + v, 0)).toBeCloseTo(100, 10);
    expect(r.distributed).toBe(100);
  });
  it("pró-bono fica fora e os demais dividem tudo", () => {
    const r = splitByDays(9000, [p("a", 30), p("b", 30), p("pb", 30, true)]);
    expect(r.parts.find((x) => x.id === "pb")).toBeUndefined();
    expect(r.parts.map((x) => x.amount)).toEqual([4500, 4500]);
  });
  it("projeto ativo 15 de 30 dias recebe proporcionalmente", () => {
    const r = splitByDays(4500, [p("a", 30), p("b", 15)]);
    expect(r.parts.map((x) => x.amount)).toEqual([3000, 1500]);
  });
  it("sem projeto elegível o custo fica não distribuído", () => {
    expect(splitByDays(8800, [p("pb", 30, true), p("x", 0)])).toEqual({ parts: [], distributed: 0, unallocated: 8800 });
  });
});
