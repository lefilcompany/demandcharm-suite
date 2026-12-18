import { describe, expect, it } from "vitest";
import { contractState, daysUntil, directoryCounts, directoryPage, expiresAutomatically, matchesFilter, projectEnd, setupIssues, sortDirectory, validateValidity, type ProjectSetupRow } from "./projectSetup";

const row = (o: Partial<ProjectSetupRow>): ProjectSetupRow => ({
  project_id: o.name ?? "p", name: "P", color: null, status: "active", finance_enabled: true, is_pro_bono: false,
  performance_name: null, client_name: null, boards: 1, staff: 2, has_revenue: true, contract_end: "2027-12-31", can_open: true, validity_start: null, validity_end: null, can_manage: true, ...o,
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
  it("lista sem faturamento e sem pessoas; a chave antiga do financeiro não é mais pendência", () => {
    expect(setupIssues(row({ finance_enabled: false, has_revenue: false, staff: 0 }))).toEqual(["no_contract", "no_staff"]);
    expect(setupIssues(row({ finance_enabled: false }))).toEqual([]);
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
  it("projeto sem quadro vinculado fica identificável no filtro", () => {
    const list = [...rows, row({ name: "Sem quadro", boards: 0 })];
    expect(directoryCounts(list, TODAY).no_board).toBe(1);
    expect(list.filter((r) => matchesFilter(r, "no_board", TODAY)).map((r) => r.name)).toEqual(["Sem quadro"]);
  });
  it("conta cada filtro", () => {
    expect(directoryCounts(rows, TODAY)).toEqual({ all: 4, expiring: 1, expired: 1, unconfigured: 1, no_board: 0 });
    expect(rows.filter((r) => matchesFilter(r, "unconfigured", TODAY)).map((r) => r.name)).toEqual(["Desligado"]);
  });
  it("põe quem precisa de atenção primeiro", () => {
    expect(sortDirectory(rows, TODAY).map((r) => r.name)).toEqual(["Venceu", "Vence", "Desligado", "Completo"]);
  });
});

describe("paginação progressiva", () => {
  const rows = Array.from({ length: 36 }, (_, i) => row({ project_id: String(i), name: `Projeto ${i}` }));

  it("mostra somente 5 projetos inicialmente", () => {
    const page = directoryPage(rows);
    expect(page.rows).toHaveLength(5);
    expect(page.remaining).toBe(31);
  });

  it("acrescenta 15 projetos a cada clique em Ver mais", () => {
    const first = directoryPage(rows);
    const second = directoryPage(rows, first.nextCount);
    const third = directoryPage(rows, second.nextCount);
    expect(second.rows).toHaveLength(20);
    expect(third.rows).toHaveLength(35);
    expect(third.remaining).toBe(1);
  });
});

describe("vigência do projeto", () => {
  it("a vigência definida vale mais que o fim do contrato lançado", () => {
    expect(projectEnd(row({ contract_end: "2027-12-31", validity_end: "2026-12-31" }))).toBe("2026-12-31");
    expect(contractState(row({ contract_end: "2027-12-31", validity_end: "2026-12-31" }), TODAY)).toBe("expiring");
  });
  it("sem vigência, usa o fim do contrato", () => {
    expect(projectEnd(row({ contract_end: "2027-03-31" }))).toBe("2027-03-31");
  });
  it("inativa sozinho só depois do último dia da vigência", () => {
    expect(expiresAutomatically(row({ validity_end: "2026-12-31" }), "2026-12-31")).toBe(false);
    expect(expiresAutomatically(row({ validity_end: "2026-12-31" }), "2027-01-01")).toBe(true);
  });
  it("projeto sem vigência ou já inativo nunca é inativado sozinho", () => {
    expect(expiresAutomatically(row({ validity_end: null }), "2030-01-01")).toBe(false);
    expect(expiresAutomatically(row({ validity_end: "2026-01-31", status: "inactive" }), "2027-01-01")).toBe(false);
  });
  it("prorrogar antes do fim mantém o projeto ativo", () => {
    expect(expiresAutomatically(row({ validity_end: "2027-12-31" }), "2027-01-01")).toBe(false);
  });
  it("recusa fim antes do início", () => {
    expect(validateValidity("2026-01-01", "2025-12-31")).toBe("INVALID_RANGE");
    expect(validateValidity("2026-01-01", "2026-12-31")).toBeNull();
    expect(validateValidity(null, null)).toBeNull();
  });
  it("projeto encerrado sem pessoas não fica pendente por falta de alocação", () => {
    const base = { finance_enabled: true, has_revenue: true, is_pro_bono: false, staff: 0 };
    expect(setupIssues({ ...base, status: "active" })).toContain("no_staff");
    expect(setupIssues({ ...base, status: "inactive" })).not.toContain("no_staff");
  });
});

import { billingReference } from "./projectSetup";
describe("referência do faturamento na lista de projetos", () => {
  it("sazonal mostra o valor global; mensal mostra a referência mensal; os dois juntos mostram ambos", () => {
    expect(billingReference({ billing_model: "global", global_total: 35670, monthly_reference: null, is_pro_bono: false })).toEqual([{ label: "Valor global", value: "R$\u00a035.670,00" }]);
    expect(billingReference({ billing_model: "monthly", global_total: null, monthly_reference: 7900, is_pro_bono: false })).toEqual([{ label: "Mensal", value: "R$\u00a07.900,00/mês" }]);
    expect(billingReference({ billing_model: "mixed", global_total: 25000, monthly_reference: 7900, is_pro_bono: false })).toHaveLength(2);
  });
  it("sem faturamento lançado ou pró-bono não mostra referência", () => {
    expect(billingReference({ billing_model: null, global_total: null, monthly_reference: null, is_pro_bono: false })).toBeNull();
    expect(billingReference({ billing_model: "monthly", global_total: null, monthly_reference: 1, is_pro_bono: true })).toBeNull();
  });
});
