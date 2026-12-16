import { describe, it, expect } from "vitest";
import { showsInFinance, canRemoveFromProject, exitDateError, countsInMonth, countsInProjectCost, effectiveMemberKind } from "./financePeople";

describe("pessoas no financeiro", () => {
  it("externos do cliente saem do financeiro; internos e prestadores ficam", () => {
    expect(showsInFinance("client_external")).toBe(false);
    expect(showsInFinance("internal")).toBe(true);
    expect(showsInFinance("contractor")).toBe(true);
    expect(showsInFinance(null)).toBe(true);
  });
  it("interno sem perfil complementar continua Interno, nunca Sem vínculo", () => {
    expect(effectiveMemberKind("internal")).toBe("internal");
    expect(effectiveMemberKind("internal", null)).toBe("internal");
    expect(effectiveMemberKind(null)).toBeNull();
  });
  it("o perfil financeiro vigente tem prioridade sobre o tipo da equipe", () => {
    expect(effectiveMemberKind("internal", "contractor")).toBe("contractor");
    expect(effectiveMemberKind("internal", "client_external")).toBe("client_external");
  });
  it("interno conta no custo de pessoal do projeto, seja qual for o papel na equipe; externo do cliente não", () => {
    expect(countsInProjectCost("internal")).toBe(true);
    expect(countsInProjectCost("internal", "internal")).toBe(true);
    expect(countsInProjectCost("client_external")).toBe(false);
    expect(countsInProjectCost("internal", "client_external")).toBe(false);
    expect(countsInProjectCost("internal", "contractor")).toBe(false);
  });
  it("só quem gerencia o projeto remove pessoas, e só de projeto encerrado", () => {
    expect(canRemoveFromProject("inactive", true)).toBe(true);
    expect(canRemoveFromProject("active", true)).toBe(false);
    expect(canRemoveFromProject("inactive", false)).toBe(false);
  });
  it("a data de saída é obrigatória e não pode ser futura", () => {
    expect(exitDateError("", "2026-12-15")).toBe("REQUIRED");
    expect(exitDateError("2026-12-16", "2026-12-15")).toBe("FUTURE");
    expect(exitDateError("2026-12-15", "2026-12-15")).toBeNull();
    expect(exitDateError("2026-10-31", "2026-12-15")).toBeNull();
  });
  it("o custo conta até o mês da saída e para depois", () => {
    expect(countsInMonth("2026-10-31", "2026-09")).toBe(true);
    expect(countsInMonth("2026-10-31", "2026-10")).toBe(true);
    expect(countsInMonth("2026-10-31", "2026-11")).toBe(false);
  });
});
