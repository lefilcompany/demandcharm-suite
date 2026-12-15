import { describe, expect, it } from "vitest";
import { benefitsTotal, cltCharges, overridesFromDetail, resolveCharges } from "./cltCharges";

describe("encargos de CLT (planilha da Ana, salário de R$ 2.000)", () => {
  it("calcula cada linha como na planilha", () => {
    expect(cltCharges(2000)).toEqual({ thirteenth: 166.67, vacation: 55.56, fgts: 160, fgts_provision: 17.78, inss: 400, inss_provision: 44.44 });
  });
  it("custo total do funcionário fecha em R$ 2.844,44", () => {
    const { total } = resolveCharges(2000);
    expect(total).toBe(844.44);
    expect(2000 + total + benefitsTotal({})).toBe(2844.44);
  });
  it("FGTS é sempre 8% do salário", () => {
    expect(cltCharges(5000).fgts).toBe(400);
  });
  it("valor editado substitui só a própria linha e entra no total", () => {
    const r = resolveCharges(2000, { inss: "500" });
    expect(r.values.inss).toBe(500);
    expect(r.values.fgts).toBe(160);
    expect(r.edited).toEqual(["inss"]);
    expect(r.total).toBe(944.44);
  });
  it("salário zero não gera encargos", () => {
    expect(resolveCharges(0).total).toBe(0);
  });
  it("reconhece como editadas só as linhas guardadas diferentes do cálculo", () => {
    expect(overridesFromDetail(2000, { ...cltCharges(2000), inss: 500 })).toEqual({ inss: "500" });
    expect(overridesFromDetail(2000, null)).toEqual({});
  });
});

describe("benefícios", () => {
  it("soma os benefícios e abate o desconto de vale transporte", () => {
    expect(benefitsTotal({ transport: 300, transport_discount: 120, meal: 600, health: 450, other: 50 })).toBe(1280);
  });
  it("nunca fica negativo", () => {
    expect(benefitsTotal({ transport: 100, transport_discount: 180 })).toBe(0);
  });
});
