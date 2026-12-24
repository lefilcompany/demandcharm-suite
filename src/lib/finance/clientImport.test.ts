import { describe, expect, it } from "vitest";
import { buildClientInserts, rowStatus, toImportRows } from "./clientImport";
import { fileProblem } from "./clientImportFile";

const existing = [{ name: "Clínica Vida", document: "12.345.678/0001-90" }, { name: "Loja Sol", document: null }];

describe("importação de clientes por arquivo", () => {
  it("cliente novo entra marcado, com os campos lidos", () => {
    const rows = toImportRows([{ name: " Mercado  Bom ", document: "98.765.432/0001-10", segment: "Varejo", contract_kind: "fee_mensal", note: null }], existing);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ include: true, name: "Mercado Bom", segment: "Varejo", contract_kind: "fee_mensal" });
    expect(buildClientInserts(rows, existing, "team").inserts).toEqual([
      { team_id: "team", name: "Mercado Bom", document: "98.765.432/0001-10", segment: "Varejo", contract_kind: "fee_mensal", note: null, is_active: true },
    ]);
  });

  it("documento já cadastrado nunca é gravado, mesmo marcado e escrito de outro jeito", () => {
    const rows = toImportRows([{ name: "Vida Clínica LTDA", document: "12345678000190" }], existing);
    expect(rowStatus(rows[0], 0, rows, existing)).toBe("existing");
    expect(rows[0].include).toBe(false);
    const forced = [{ ...rows[0], include: true }];
    expect(buildClientInserts(forced, existing, "team")).toEqual({ inserts: [], blocked: 1 });
  });

  it("nome igual a um cliente cadastrado entra desmarcado e só é gravado se a pessoa marcar", () => {
    const rows = toImportRows([{ name: "loja sol" }], existing);
    expect(rowStatus(rows[0], 0, rows, existing)).toBe("name_match");
    expect(rows[0].include).toBe(false);
    expect(buildClientInserts(rows, existing, "team").inserts).toHaveLength(0);
    expect(buildClientInserts([{ ...rows[0], include: true }], existing, "team").inserts).toHaveLength(1);
  });

  it("cliente repetido no arquivo é gravado uma vez só", () => {
    const rows = toImportRows([{ name: "Açaí Norte", document: "11.111.111/0001-11" }, { name: "Acai Norte LTDA", document: "11111111000111" }, { name: "Padaria" }, { name: "PADARIA" }], []);
    expect(rows.map((r, i) => rowStatus(r, i, rows, []))).toEqual(["ok", "repeated", "ok", "repeated"]);
    expect(buildClientInserts(rows, [], "team").inserts.map((r) => r.name)).toEqual(["Açaí Norte", "Padaria"]);
  });

  it("linha sem nome não é gravada e valores fora do padrão são descartados", () => {
    const rows = toImportRows([{ name: null, document: "22.222.222/0001-22" }, { name: "Escola", contract_kind: "anual" }, null, { name: "", document: "" }], []);
    expect(rows).toHaveLength(2);
    expect(rowStatus(rows[0], 0, rows, [])).toBe("missing_name");
    expect(rows[1].contract_kind).toBeNull();
    expect(buildClientInserts(rows.map((r) => ({ ...r, include: true })), [], "team").inserts.map((r) => r.name)).toEqual(["Escola"]);
  });

  it("aceita só PDF, CSV, XLSX e DOCX de até 10 MB", () => {
    expect(fileProblem({ name: "clientes.XLSX", size: 10 })).toBeNull();
    expect(fileProblem({ name: "clientes.docx", size: 10 })).toBeNull();
    expect(fileProblem({ name: "clientes.txt", size: 10 })).toMatch(/PDF, CSV, XLSX ou DOCX/);
    expect(fileProblem({ name: "clientes.pdf", size: 0 })).toMatch(/vazio/);
    expect(fileProblem({ name: "clientes.csv", size: 11 * 1024 * 1024 })).toMatch(/10 MB/);
  });
});
