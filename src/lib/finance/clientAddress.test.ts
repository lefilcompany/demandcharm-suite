import { afterEach, describe, expect, it, vi } from "vitest";
import { addressForSave, formatClientAddress, formatPostalCode, lookupAddressByPostalCode, postalCodeDigits } from "./clientAddress";

afterEach(() => vi.unstubAllGlobals());

describe("endereço do cliente", () => {
  it("normaliza e formata o CEP sem perder zeros à esquerda", () => {
    expect(postalCodeDigits("01.234-567")).toBe("01234567");
    expect(formatPostalCode("01234567")).toBe("01234-567");
  });

  it("salva somente os números do CEP e remove espaços do endereço", () => {
    expect(addressForSave({ postal_code: "01234-567", address_street: " Rua A ", address_number: " 10 ", address_complement: "", address_neighborhood: " Centro ", address_city: " Recife ", address_state: "pe" })).toEqual({ postal_code: "01234567", address_street: "Rua A", address_number: "10", address_complement: null, address_neighborhood: "Centro", address_city: "Recife", address_state: "PE" });
  });

  it("converte a resposta do ViaCEP nos campos editáveis", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ logradouro: "Avenida Boa Viagem", complemento: "", bairro: "Boa Viagem", localidade: "Recife", uf: "PE" }) }));
    await expect(lookupAddressByPostalCode("51011-000")).resolves.toMatchObject({ address_street: "Avenida Boa Viagem", address_neighborhood: "Boa Viagem", address_city: "Recife", address_state: "PE" });
  });

  it("informa quando o CEP não existe sem apagar o endereço", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ erro: true }) }));
    await expect(lookupAddressByPostalCode("00000-000")).rejects.toMatchObject({ code: "not_found" });
  });

  it("monta um resumo legível somente com as partes informadas", () => {
    expect(formatClientAddress({ address_street: "Rua A", address_number: "10", address_city: "Recife", address_state: "PE", postal_code: "50000000" })).toBe("Rua A, 10 — Recife / PE — CEP 50000-000");
  });
});
