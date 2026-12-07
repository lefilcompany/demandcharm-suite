import { describe, it, expect } from "vitest";
import { buildPayload, type ImportDraft } from "./ProjectImportStep";

const base: ImportDraft = {
  fileName: "x.csv", members: [], params: null,
  contract: { include: true, total: "12000", start: "2026-01-01", duration: "3", unit: "months", description: "", installments: [] },
  costs: [
    { include: true, description: "Licença", amount: "500,00", competence: "2026-02", category: "tecnologia", supplier: "" },
    { include: true, description: "Antigo", amount: "100", competence: "2025-12", category: "outros", supplier: "" },
  ],
  people: [{ include: true, name: "Ana", userId: "u1", salary: "5000", charges: "0", benefits: "0", hours: "160", validFrom: "2026-01" }],
};

describe("buildPayload", () => {
  it("divide o contrato, exclui custo de mês fechado e conta os itens", () => {
    const r = buildPayload(base, ["2025-12-01"], false);
    expect(r.payload.contract?.installments.map((i) => i.amount)).toEqual([4000, 4000, 4000]);
    expect(r.payload.costs).toHaveLength(1);
    expect(r.errors).toBe(1);
    expect(r.count).toBe(3);
  });
  it("recusa custo de pessoa que começa em mês fechado ou sem pessoa", () => {
    const r = buildPayload({ ...base, people: [...base.people, { ...base.people[0], userId: "" }] }, ["2026-01-01"], false);
    expect(r.payload.people).toHaveLength(0);
  });
  it("custo de terceiros sem fornecedor fica fora", () => {
    const r = buildPayload({ ...base, costs: [{ ...base.costs[0], category: "terceiros", supplier: "" }, { ...base.costs[0], category: "terceiros", supplier: "Studio X" }] }, [], false);
    expect(r.payload.costs).toHaveLength(1);
    expect(r.payload.costs[0].supplier).toBe("Studio X");
  });
  it("projeto sem quadro não grava custos diretos", () => {
    const r = buildPayload({ ...base, costsBlocked: true }, [], false);
    expect(r.payload.costs).toHaveLength(0);
    expect(r.payload.contract).not.toBeNull();
  });
  it("parâmetros em % viram frações para gravar", () => {
    const r = buildPayload({ ...base, params: { include: true, tax: "14", variable: "2", margin: "35" } }, [], true);
    expect(r.payload.params).toMatchObject({ tax_rate: 0.14, variable_rate: 0.02, margin_target: 0.35 });
  });
});
