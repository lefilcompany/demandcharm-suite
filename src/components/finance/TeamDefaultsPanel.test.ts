import { describe, expect, it } from "vitest";
import { fieldHistory, inForceRow, mergeDefaults } from "./TeamDefaultsPanel";

const row = (valid_from: string, tax_rate: number) => ({ valid_from, tax_rate });
const ROWS = [row("2026-11-01", 0.12), row("2026-08-01", 0.09), row("2027-01-01", 0.18)];

describe("inForceRow", () => {
  it("usa a linha do próprio mês quando ela existe", () => {
    expect(inForceRow(ROWS, "2026-11")?.tax_rate).toBe(0.12);
  });

  it("retrocede para a linha mais recente anterior quando o mês não tem lançamento", () => {
    expect(inForceRow(ROWS, "2026-10")?.valid_from).toBe("2026-08-01");
    expect(inForceRow(ROWS, "2026-10")?.tax_rate).toBe(0.09);
  });

  it("não usa linha futura como valor em vigor", () => {
    expect(inForceRow([row("2027-01-01", 0.18)], "2026-11")).toBeUndefined();
  });

  it("não depende da ordem em que as linhas chegam", () => {
    expect(inForceRow([...ROWS].reverse(), "2026-11")?.tax_rate).toBe(0.12);
  });
});

describe("mergeDefaults", () => {
  const base = { tax_rate: 0.12, variable_rate: 0.03, allocation_pct: 0.05, margin_target: 0.35, max_discount: 0.1 };
  it("salvar só o imposto preserva custos variáveis, rateio, meta e desconto em vigor", () => {
    expect(mergeDefaults(base, { tax: "14" }, ["tax"])).toEqual({ ...base, tax_rate: 0.14 });
  });
  it("salvar só os custos variáveis preserva o imposto em vigor", () => {
    expect(mergeDefaults(base, { variable: "2,5", tax: "99" }, ["variable"])).toEqual({ ...base, variable_rate: 0.025 });
  });
  it("sem linha anterior, mantém a meta padrão de 40% e zera o resto", () => {
    expect(mergeDefaults(undefined, { tax: "10" }, ["tax"])).toEqual({ tax_rate: 0.1, variable_rate: 0, allocation_pct: 0, margin_target: 0.4, max_discount: 0 });
  });
  it("sem restrição, grava todos os campos digitados", () => {
    expect(mergeDefaults(base, { tax: "10", variable: "1", alloc: "2", target: "30", discount: "5" }))
      .toEqual({ tax_rate: 0.1, variable_rate: 0.01, allocation_pct: 0.02, margin_target: 0.3, max_discount: 0.05 });
  });
});

describe("fieldHistory", () => {
  it("lista só as vigências em que o valor mudou, da mais nova para a mais antiga", () => {
    const rows = [row("2026-11-01", 0.12), row("2026-08-01", 0.12), row("2026-01-01", 0.09)];
    expect(fieldHistory(rows, (r) => r.tax_rate)).toEqual([{ valid_from: "2026-08-01", value: 0.12 }, { valid_from: "2026-01-01", value: 0.09 }]);
  });
});
