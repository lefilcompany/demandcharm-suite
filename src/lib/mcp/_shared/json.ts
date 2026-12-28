import type { Json } from "./supabase";

/** Retorno `Json` de uma função do banco lido como objeto; qualquer outra forma vira null. */
export function jsonObject(value: Json | null | undefined): Record<string, any> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}
