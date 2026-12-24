export type ClientAddress = {
  postal_code: string | null;
  address_street: string | null;
  address_number: string | null;
  address_complement: string | null;
  address_neighborhood: string | null;
  address_city: string | null;
  address_state: string | null;
};

export type ClientAddressInput = Record<keyof ClientAddress, string>;

export const emptyClientAddress: ClientAddressInput = {
  postal_code: "",
  address_street: "",
  address_number: "",
  address_complement: "",
  address_neighborhood: "",
  address_city: "",
  address_state: "",
};

export const postalCodeDigits = (value: string) => value.replace(/\D/g, "").slice(0, 8);
export const formatPostalCode = (value: string) => {
  const digits = postalCodeDigits(value);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
};

export const addressInputFromClient = (client: Partial<ClientAddress> | null | undefined): ClientAddressInput => ({
  postal_code: formatPostalCode(client?.postal_code ?? ""),
  address_street: client?.address_street ?? "",
  address_number: client?.address_number ?? "",
  address_complement: client?.address_complement ?? "",
  address_neighborhood: client?.address_neighborhood ?? "",
  address_city: client?.address_city ?? "",
  address_state: client?.address_state ?? "",
});

export const addressForSave = (address: ClientAddressInput): ClientAddress => ({
  postal_code: postalCodeDigits(address.postal_code) || null,
  address_street: address.address_street.trim() || null,
  address_number: address.address_number.trim() || null,
  address_complement: address.address_complement.trim() || null,
  address_neighborhood: address.address_neighborhood.trim() || null,
  address_city: address.address_city.trim() || null,
  address_state: address.address_state.trim().toUpperCase() || null,
});

export const formatClientAddress = (client: Partial<ClientAddress>) => {
  const street = [client.address_street, client.address_number].filter(Boolean).join(", ");
  const districtCity = [client.address_neighborhood, client.address_city].filter(Boolean).join(" · ");
  const cityState = [districtCity, client.address_state].filter(Boolean).join(" / ");
  return [street, client.address_complement, cityState, client.postal_code ? `CEP ${formatPostalCode(client.postal_code)}` : ""].filter(Boolean).join(" — ");
};

type ViaCepResponse = {
  erro?: boolean;
  logradouro?: string;
  complemento?: string;
  bairro?: string;
  localidade?: string;
  uf?: string;
};

export class PostalCodeLookupError extends Error {
  constructor(public code: "not_found" | "unavailable") {
    super(code === "not_found" ? "CEP não encontrado. Preencha o endereço manualmente." : "Não foi possível consultar o CEP agora. Tente de novo ou preencha manualmente.");
  }
}

/** Consulta pública do ViaCEP. O CEP é o único dado enviado ao serviço. */
export async function lookupAddressByPostalCode(postalCode: string, signal?: AbortSignal): Promise<ClientAddressInput> {
  const digits = postalCodeDigits(postalCode);
  if (digits.length !== 8) throw new PostalCodeLookupError("not_found");
  let response: Response;
  try {
    response = await fetch(`https://viacep.com.br/ws/${digits}/json/`, { signal, headers: { Accept: "application/json" } });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new PostalCodeLookupError("unavailable");
  }
  if (!response.ok) throw new PostalCodeLookupError("unavailable");
  const data = await response.json() as ViaCepResponse;
  if (data.erro) throw new PostalCodeLookupError("not_found");
  if (!data.logradouro && !data.localidade) throw new PostalCodeLookupError("not_found");
  return {
    postal_code: formatPostalCode(digits),
    address_street: data.logradouro ?? "",
    address_number: "",
    address_complement: data.complemento ?? "",
    address_neighborhood: data.bairro ?? "",
    address_city: data.localidade ?? "",
    address_state: data.uf ?? "",
  };
}
