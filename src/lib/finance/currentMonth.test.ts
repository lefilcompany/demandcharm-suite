import { describe, expect, it } from "vitest";
import { currentMonthSP, currentYearSP, previousMonthSP, todaySP } from "./currentMonth";
import { monthEnded } from "./closing";

describe("mês atual do financeiro (São Paulo)", () => {
  it("às 22h30 do último dia do mês ainda é o mês corrente, embora o UTC já esteja no seguinte", () => {
    const now = new Date("2026-11-30T22:30:00-03:00"); // 01/12 01:30 UTC
    expect(now.toISOString().substring(0, 7)).toBe("2026-12");
    expect(currentMonthSP(now)).toBe("2026-11");
    expect(todaySP(now)).toBe("2026-11-30");
  });

  it("à meia-noite e um de São Paulo o mês vira", () => {
    expect(currentMonthSP(new Date("2026-12-01T00:01:00-03:00"))).toBe("2026-12");
  });

  it("na noite de 31/12 o ano e o mês anterior seguem São Paulo", () => {
    const now = new Date("2026-12-31T23:10:00-03:00");
    expect(currentYearSP(now)).toBe(2026);
    expect(previousMonthSP(now)).toBe("2026-11");
    expect(previousMonthSP(new Date("2027-01-01T08:00:00-03:00"))).toBe("2026-12");
  });

  it("um mês só conta como encerrado depois da virada em São Paulo", () => {
    const lastNight = new Date("2026-11-30T22:30:00-03:00");
    expect(monthEnded("2026-11", lastNight)).toBe(false);
    expect(monthEnded("2026-11", new Date("2026-12-01T00:01:00-03:00"))).toBe(true);
  });
});
