import { describe, it, expect } from "vitest";
import { projectStart, activeDaysInMonth, validateEffectiveDate, inactiveEffects } from "./projectValidity";

describe("vigência de status do projeto", () => {
  it("inativado no dia 11 de junho fica ativo 10 dias e zero nos meses seguintes", () => {
    const h = [{ status: "inactive" as const, effective: "2026-06-11" }];
    expect(activeDaysInMonth("2026-06", "2026-01-01", h)).toBe(10);
    expect(activeDaysInMonth("2026-07", "2026-01-01", h)).toBe(0);
  });
  it("preserva o passado: meses antes da inativação seguem cheios", () => {
    expect(activeDaysInMonth("2026-05", "2026-01-01", [{ status: "inactive", effective: "2026-06-11" }])).toBe(31);
  });
  it("reativação volta a contar a partir da data", () => {
    const h = [{ status: "inactive" as const, effective: "2026-06-01" }, { status: "active" as const, effective: "2026-08-21" }];
    expect(activeDaysInMonth("2026-08", "2026-01-01", h)).toBe(11);
  });
  it("recusa data em mês fechado, futura ou antes da última mudança", () => {
    expect(validateEffectiveDate("2026-03-10", "2026-12-02", "2026-03", null)).toBe("PERIOD_CLOSED");
    expect(validateEffectiveDate("2026-12-05", "2026-12-02", null, null)).toBe("EFFECTIVE_IN_FUTURE");
    expect(validateEffectiveDate("2026-10-01", "2026-12-02", null, "2026-11-01")).toBe("EFFECTIVE_BEFORE_LAST_CHANGE");
    expect(validateEffectiveDate("2026-11-15", "2026-12-02", "2026-10", "2026-11-01")).toBeNull();
  });
  it("contrato retroativo: projeto cadastrado em dezembro conta desde o início do contrato", () => {
    const start = projectStart("2026-12-15", "2026-06-14", null);
    expect(start).toBe("2026-06-14");
    expect(activeDaysInMonth("2026-05", start, [])).toBe(0);
    expect(activeDaysInMonth("2026-06", start, [])).toBe(17);
    expect(activeDaysInMonth("2026-07", start, [])).toBe(31);
  });
  it("sem contrato nem vigência anteriores, vale a data do cadastro", () => {
    expect(projectStart("2026-12-15", null, null)).toBe("2026-12-15");
    expect(projectStart("2026-12-15", "2027-01-01", "2026-12-20")).toBe("2026-12-15");
  });
  it("inativo só perde o rateio; receita e pessoal seguem", () => {
    expect(inactiveEffects(0)).toEqual({ receivesIndirect: false, keepsRevenue: true, keepsPersonnel: true });
  });
});
