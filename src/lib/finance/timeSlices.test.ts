import { describe, it, expect } from "vitest";
import { sliceEntries, personCost, monthExpensesTotal } from "./timeSlices";

const t = (iso: string) => new Date(iso).getTime();
const sum = (xs: { hours: number }[]) => xs.reduce((a, x) => a + x.hours, 0);

describe("sliceEntries", () => {
  it("timer de 31/out 23h a 01/nov 01h conta 1h em cada mês", () => {
    const e = [{ id: "a", userId: "u", start: t("2026-10-31T23:00:00-03:00"), end: t("2026-11-01T01:00:00-03:00") }];
    const oct = sliceEntries(e, "2026-10-01");
    const nov = sliceEntries(e, "2026-11-01");
    expect(oct[0].hours).toBeCloseTo(1);
    expect(nov[0].hours).toBeCloseTo(1);
    expect(oct[0].split).toBe(true);
  });

  it("timers paralelos da mesma pessoa contam o trecho comum uma vez só", () => {
    const e = [
      { id: "a", userId: "u", start: t("2026-11-05T10:00:00-03:00"), end: t("2026-11-05T12:00:00-03:00") },
      { id: "b", userId: "u", start: t("2026-11-05T11:00:00-03:00"), end: t("2026-11-05T13:00:00-03:00") },
    ];
    const s = sliceEntries(e, "2026-11-01");
    expect(sum(s)).toBeCloseTo(3);
    expect(s.find((x) => x.id === "a")!.hours).toBeCloseTo(1.5);
    expect(s.every((x) => x.overlapped)).toBe(true);
  });

  it("pessoas diferentes ao mesmo tempo não são deduplicadas", () => {
    const e = [
      { id: "a", userId: "u1", start: t("2026-11-05T10:00:00-03:00"), end: t("2026-11-05T12:00:00-03:00") },
      { id: "b", userId: "u2", start: t("2026-11-05T10:00:00-03:00"), end: t("2026-11-05T12:00:00-03:00") },
    ];
    expect(sum(sliceEntries(e, "2026-11-01"))).toBeCloseTo(4);
  });

  it("timer em andamento conta até agora e é sinalizado", () => {
    const now = t("2026-11-05T12:00:00-03:00");
    const s = sliceEntries([{ id: "a", userId: "u", start: t("2026-11-05T10:00:00-03:00"), end: null }], "2026-11-01", now);
    expect(s[0].hours).toBeCloseTo(2);
    expect(s[0].running).toBe(true);
  });
});

describe("limite de 16 h por dia por timer", () => {
  it("timer esquecido de sexta 09h a segunda 09h conta 15 + 16 + 16 + 9 h", () => {
    const e = [{ id: "a", userId: "u", start: t("2026-12-04T09:00:00-03:00"), end: t("2026-12-07T09:00:00-03:00") }];
    const s = sliceEntries(e, "2026-12-01");
    expect(s[0].hours).toBeCloseTo(56);
    expect(s[0].rawHours).toBeCloseTo(72);
  });
  it("dia inteiro ligado conta 16 h", () => {
    const e = [{ id: "a", userId: "u", start: t("2026-12-01T00:00:00-03:00"), end: t("2026-12-02T00:00:00-03:00") }];
    expect(sliceEntries(e, "2026-12-01")[0].hours).toBeCloseTo(16);
  });
  it("12 h no mesmo dia (almoço esquecido + hora extra) contam inteiras", () => {
    const e = [{ id: "a", userId: "u", start: t("2026-12-01T08:00:00-03:00"), end: t("2026-12-01T20:00:00-03:00") }];
    expect(sliceEntries(e, "2026-12-01")[0].hours).toBeCloseTo(12);
  });
  it("timer que atravessa o mês limita cada mês pelos seus dias", () => {
    const e = [{ id: "a", userId: "u", start: t("2026-11-30T00:00:00-03:00"), end: t("2026-12-02T00:00:00-03:00") }];
    expect(sliceEntries(e, "2026-11-01")[0].hours).toBeCloseTo(16);
    expect(sliceEntries(e, "2026-12-01")[0].hours).toBeCloseTo(16);
  });
});

describe("limite de 16 h por dia por pessoa", () => {
  it("dois timers esquecidos no mesmo dia somam 16 h, não 24 h", () => {
    const e = [
      { id: "a", userId: "u", start: t("2026-12-01T00:00:00-03:00"), end: t("2026-12-02T00:00:00-03:00") },
      { id: "b", userId: "u", start: t("2026-12-01T00:00:00-03:00"), end: t("2026-12-02T00:00:00-03:00") },
    ];
    const s = sliceEntries(e, "2026-12-01");
    expect(sum(s)).toBeCloseTo(16);
    expect(s[0].hours).toBeCloseTo(8);
    expect(s[0].cappedHours).toBeCloseTo(4);
  });
  it("quatorze timers ligados o mês inteiro contam 16 h por dia para a pessoa", () => {
    const e = Array.from({ length: 14 }, (_, i) => ({ id: `t${i}`, userId: "u", start: t("2026-11-01T00:00:00-03:00"), end: t("2026-12-01T00:00:00-03:00") }));
    expect(sum(sliceEntries(e, "2026-11-01"))).toBeCloseTo(30 * 16);
  });
  it("9 h de trabalho em dois timers seguidos não são cortadas", () => {
    const e = [
      { id: "a", userId: "u", start: t("2026-12-01T08:00:00-03:00"), end: t("2026-12-01T12:00:00-03:00") },
      { id: "b", userId: "u", start: t("2026-12-01T13:00:00-03:00"), end: t("2026-12-01T18:00:00-03:00") },
    ];
    const s = sliceEntries(e, "2026-12-01");
    expect(sum(s)).toBeCloseTo(9);
    expect(s.every((x) => x.cappedHours === 0)).toBe(true);
  });
  it("pessoas diferentes têm limites separados", () => {
    const e = [
      { id: "a", userId: "u1", start: t("2026-12-01T00:00:00-03:00"), end: t("2026-12-02T00:00:00-03:00") },
      { id: "b", userId: "u2", start: t("2026-12-01T00:00:00-03:00"), end: t("2026-12-02T00:00:00-03:00") },
    ];
    expect(sum(sliceEntries(e, "2026-12-01"))).toBeCloseTo(32);
  });
});

describe("fim no futuro", () => {
  it("apontamento com fim em 2029 conta só até agora, e nada nos meses seguintes", () => {
    const now = t("2026-12-16T12:00:00-03:00");
    const e = [{ id: "a", userId: "u", start: t("2026-12-16T09:00:00-03:00"), end: t("2029-09-23T09:00:00-03:00") }];
    expect(sliceEntries(e, "2026-12-01", now)[0].hours).toBeCloseTo(3);
    expect(sliceEntries(e, "2027-01-01", now)).toEqual([]);
  });
});

describe("personCost", () => {
  it("pessoa com horas e sem custo/hora fica faltante, não zero", () => {
    expect(personCost(4, null)).toBeNull();
  });
  it("calcula horas × custo/hora", () => {
    expect(personCost(2.5, 80)).toBe(200);
  });
});

describe("monthExpensesTotal", () => {
  const base = { personnel_cost: 14450, direct: 0, fixa: 5000, operacional: 3333.33, administrativa: 1666.67, tax: 5250 };

  it("soma o custo hora/homem do projeto às demais despesas do mês", () => {
    expect(monthExpensesTotal(base)).toBe(29700);
  });

  it("sem custo hora/homem o total é menor que o total com ele", () => {
    expect(monthExpensesTotal({ ...base, personnel_cost: 0 })).toBe(15250);
  });

  it("inclui custos variáveis e a parcela dos custos por performance, como a DRE do projeto", () => {
    // impostos 3.600 + pessoal 4.166,67 + variáveis 3.000 + direto 1.234,56 + rateio geral 2.874,89 + performance 1.333,34
    expect(monthExpensesTotal({ personnel_cost: 4166.67, direct: 1234.56, variable: 3000, fixa: 1463.42, operacional: 914.63,
      administrativa: 496.84, performance: 1333.34, tax: 3600 })).toBe(16209.46);
  });

  it("não perde centavos na soma", () => {
    expect(monthExpensesTotal({ personnel_cost: 0.1, direct: 0.2, fixa: 0, operacional: 0, administrativa: 0, tax: 0 })).toBe(0.3);
  });
});
