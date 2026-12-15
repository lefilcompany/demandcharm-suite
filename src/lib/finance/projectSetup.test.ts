import { describe, expect, it } from "vitest";
import { contractState, daysUntil, directoryCounts, matchesFilter, setupIssues, sortDirectory, type ProjectSetupRow } from "./projectSetup";

const row = (o: Partial<ProjectSetupRow>): ProjectSetupRow => ({
  project_id: o.name ?? "p", name: "P", color: null, status: "active", finance_enabled: true, is_pro_bono: false,
  performance_name: null, client_name: null, boards: 1, staff: 2, has_revenue: true, contract_end: "2027-12-31", can_open: true, ...o,
});
const TODAY = "2026-12-15";

describe("contrato a vencer", () => {
  it("conta os dias corridos até o fim", () => {
    expect(daysUntil("2026-12-31", TODAY)).toBe(16);
    expect(daysUntil("2026-12-14", TODAY)).toBe(-1);
  });
  it("destaca quem termina dentro de 60 dias, inclusive hoje e no 60º dia", () => {
    expect(contractState(row({ contract_end: "2026-12-31" }), TODAY)).toBe("expiring");
    expect(contractState(row({ contract_end: TODAY }), TODAY)).toBe("expiring");
    expect(contractState(row({ contract_end: "2027-02-13" }), TODAY)).toBe("expiring");
    expect(contractState(row({ contract_end: "2027-02-14" }), TODAY)).toBe("ok");
  });
  it("marca como vencido o contrato que já terminou em projeto ativo", () => {
    expect(contractState(row({ contract_end: "2026-10-31" }), TODAY)).toBe("expired");
  });
  it("não destaca projeto inativo nem projeto sem contrato", () => {
    expect(contractState(row({ contract_end: "2026-10-31", status: "inactive" }), TODAY)).toBe("ok");
    expect(contractState(row({ contract_end: null }), TODAY)).toBe("none");
  });
});

describe("sem configuração financeira", () => {
  it("projeto completo não tem pendência", () => expect(setupIssues(row({}))).toEqual([]));
  it("lista financeiro desligado, sem faturamento e sem pessoas", () => {
    expect(setupIssues(row({ finance_enabled: false, has_revenue: false, staff: 0 }))).toEqual(["finance_off", "no_contract", "no_staff"]);
  });
  it("pró-bono não precisa de faturamento", () => {
    expect(setupIssues(row({ is_pro_bono: true, has_revenue: false }))).toEqual([]);
  });
});

describe("filtros e ordem", () => {
  const rows = [
    row({ name: "Completo" }),
    row({ name: "Vence", contract_end: "2027-01-10" }),
    row({ name: "Venceu", contract_end: "2026-11-30" }),
    row({ name: "Desligado", finance_enabled: false, has_revenue: false, contract_end: null, staff: 0 }),
  ];
  it("conta cada filtro", () => {
    expect(directoryCounts(rows, TODAY)).toEqual({ all: 4, expiring: 1, expired: 1, unconfigured: 1 });
    expect(rows.filter((r) => matchesFilter(r, "unconfigured", TODAY)).map((r) => r.name)).toEqual(["Desligado"]);
  });
  it("põe quem precisa de atenção primeiro", () => {
    expect(sortDirectory(rows, TODAY).map((r) => r.name)).toEqual(["Venceu", "Vence", "Desligado", "Completo"]);
  });
});
