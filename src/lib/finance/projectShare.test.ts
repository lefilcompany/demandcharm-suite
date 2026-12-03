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

import { convertSharedExpense } from "./projectShare";
describe("despesa compartilhada antiga vira custo geral (1.0-17)", () => {
  it("equipe sem custo: R$ 90 mil só em out/2026 e zero a partir de nov", () =>
    expect(convertSharedExpense([], "2026-10-01", 90000)).toEqual([{ validFrom: "2026-10-01", amount: 90000 }, { validFrom: "2026-11-01", amount: 0 }]));
  it("soma ao custo em vigor no mês e devolve o valor anterior no mês seguinte", () =>
    expect(convertSharedExpense([{ validFrom: "2026-08-01", amount: 15000 }], "2026-11-01", 2000))
      .toEqual([{ validFrom: "2026-08-01", amount: 15000 }, { validFrom: "2026-11-01", amount: 17000 }, { validFrom: "2026-12-01", amount: 15000 }]));
  it("não mexe numa vigência que já começa no mês seguinte", () =>
    expect(convertSharedExpense([{ validFrom: "2026-01-01", amount: 100 }, { validFrom: "2026-12-01", amount: 300 }], "2026-11-01", 50))
      .toEqual([{ validFrom: "2026-01-01", amount: 100 }, { validFrom: "2026-11-01", amount: 150 }, { validFrom: "2026-12-01", amount: 300 }]));
});
