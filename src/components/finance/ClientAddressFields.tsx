import { useEffect, useRef, useState } from "react";
import { Loader2, MapPin, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatPostalCode, lookupAddressByPostalCode, postalCodeDigits, PostalCodeLookupError, type ClientAddressInput } from "@/lib/finance/clientAddress";

const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];
type LookupState = "idle" | "loading" | "found" | "not_found" | "unavailable";

/** CEP e endereço editáveis. A consulta só começa depois que a pessoa altera o CEP. */
export function ClientAddressFields({ value, onChange }: { value: ClientAddressInput; onChange: (value: ClientAddressInput) => void }) {
  const [dirty, setDirty] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LookupState>("idle");
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;
  const digits = postalCodeDigits(value.postal_code);
  const set = (key: keyof ClientAddressInput, next: string) => onChange({ ...value, [key]: next });

  useEffect(() => {
    if ((!dirty && attempt === 0) || digits.length !== 8) return;
    const controller = new AbortController();
    setState("loading");
    lookupAddressByPostalCode(digits, controller.signal).then((found) => {
      onChangeRef.current({ ...found, address_number: valueRef.current.address_number });
      setState("found");
    }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setState(error instanceof PostalCodeLookupError && error.code === "not_found" ? "not_found" : "unavailable");
    });
    return () => controller.abort();
    // O número digitado é preservado; os demais campos vêm da consulta concluída.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits, dirty, attempt]);

  const message = state === "found" ? "Endereço localizado. Confira e complete o número."
    : state === "not_found" ? "CEP não encontrado. Preencha o endereço manualmente."
      : state === "unavailable" ? "Não foi possível consultar agora. Tente de novo ou preencha manualmente." : "";

  return (
    <fieldset className="rounded-lg border bg-muted/20 p-3">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-medium text-foreground"><MapPin className="h-3.5 w-3.5 text-primary" />Endereço (opcional)</legend>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="block space-y-1.5 text-xs text-muted-foreground">CEP
          <div className="relative">
            <Input aria-label="CEP" inputMode="numeric" autoComplete="postal-code" maxLength={9} placeholder="00000-000" value={value.postal_code}
              onChange={(e) => { setDirty(true); setState("idle"); set("postal_code", formatPostalCode(e.target.value)); }} className="pr-8 tabular-nums" />
            {state === "loading" && <Loader2 aria-label="Consultando CEP" className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-primary" />}
          </div>
        </label>
        <Button type="button" size="sm" variant="outline" disabled={digits.length !== 8 || state === "loading"} onClick={() => setAttempt((n) => n + 1)}>
          <Search className="mr-1 h-4 w-4" />Buscar endereço
        </Button>
      </div>
      <p aria-live="polite" className="mt-1.5 min-h-4 text-[11px] text-muted-foreground">{state === "idle" ? "Ao informar os 8 números, buscamos rua, bairro, cidade e estado pelo ViaCEP." : message}</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <label className="block space-y-1.5 text-xs text-muted-foreground">Rua / avenida<Input aria-label="Rua ou avenida" autoComplete="address-line1" maxLength={160} value={value.address_street} onChange={(e) => set("address_street", e.target.value)} /></label>
        <label className="block space-y-1.5 text-xs text-muted-foreground">Número<Input aria-label="Número do endereço" maxLength={20} value={value.address_number} onChange={(e) => set("address_number", e.target.value)} /></label>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5 text-xs text-muted-foreground">Complemento<Input aria-label="Complemento do endereço" autoComplete="address-line2" maxLength={120} value={value.address_complement} onChange={(e) => set("address_complement", e.target.value)} /></label>
        <label className="block space-y-1.5 text-xs text-muted-foreground">Bairro<Input aria-label="Bairro" autoComplete="address-level3" maxLength={100} value={value.address_neighborhood} onChange={(e) => set("address_neighborhood", e.target.value)} /></label>
        <label className="block space-y-1.5 text-xs text-muted-foreground">Cidade<Input aria-label="Cidade" autoComplete="address-level2" maxLength={100} value={value.address_city} onChange={(e) => set("address_city", e.target.value)} /></label>
        <div className="space-y-1.5 text-xs text-muted-foreground"><span>Estado</span>
          <Select value={value.address_state || "none"} onValueChange={(state) => set("address_state", state === "none" ? "" : state)}>
            <SelectTrigger aria-label="Estado" className="w-full"><SelectValue placeholder="Selecione" /></SelectTrigger>
            <SelectContent className="max-h-64"><SelectItem value="none">Selecione</SelectItem>{UFS.map((uf) => <SelectItem key={uf} value={uf}>{uf}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
    </fieldset>
  );
}
