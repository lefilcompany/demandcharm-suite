import type { ContractKind } from "@/hooks/useFinanceClients";

/** Regras puras da importação de clientes por arquivo: o que entra, o que é repetido e o que é gravado. */
export type ExistingClient = { name: string; document: string | null };
export interface ClientImportRow { key: string; include: boolean; name: string; document: string; segment: string; contract_kind: ContractKind | null; note: string }
/** ok = novo; name_match = mesmo nome de um cliente já cadastrado (a pessoa decide); os demais nunca são gravados. */
export type ClientRowStatus = "ok" | "name_match" | "existing" | "repeated" | "missing_name";

export const MAX_IMPORT_ROWS = 300;
const txt = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().slice(0, max) : "");
export const docDigits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");
export const nameKey = (v: string | null | undefined) => (v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const kind = (v: unknown): ContractKind | null => (v === "sazonal" || v === "fee_mensal" ? v : null);

/** Mesmo cliente dentro do arquivo: mesmo documento; sem documento em um dos dois, mesmo nome. */
const sameClient = (a: ClientImportRow, b: ClientImportRow) => {
  const da = docDigits(a.document), db = docDigits(b.document);
  return da && db ? da === db : nameKey(a.name) === nameKey(b.name);
};

export function rowStatus(row: ClientImportRow, index: number, rows: ClientImportRow[], existing: ExistingClient[]): ClientRowStatus {
  if (!nameKey(row.name)) return "missing_name";
  const digits = docDigits(row.document);
  if (digits && existing.some((c) => docDigits(c.document) === digits)) return "existing";
  if (rows.some((other, j) => j < index && other.include && nameKey(other.name) && sameClient(other, row))) return "repeated";
  if (existing.some((c) => nameKey(c.name) === nameKey(row.name))) return "name_match";
  return "ok";
}

export const canImport = (s: ClientRowStatus) => s === "ok" || s === "name_match";

/** Linhas da revisão a partir do que foi lido. Só entra marcado o que é claramente novo. */
export function toImportRows(extracted: unknown, existing: ExistingClient[]): ClientImportRow[] {
  const list = Array.isArray(extracted) ? extracted.slice(0, MAX_IMPORT_ROWS) : [];
  const rows: ClientImportRow[] = list.flatMap((r, i) => {
    const x = (r ?? {}) as Record<string, unknown>;
    const row: ClientImportRow = { key: `r${i}`, include: true, name: txt(x.name, 160), document: txt(x.document, 32), segment: txt(x.segment, 80), contract_kind: kind(x.contract_kind), note: txt(x.note, 500) };
    return row.name || row.document ? [row] : [];
  });
  return rows.map((row, i) => ({ ...row, include: rowStatus(row, i, rows, existing) === "ok" }));
}

/** O que será gravado: apenas linhas marcadas e válidas, nunca um cliente já cadastrado nem repetido. */
export function buildClientInserts(rows: ClientImportRow[], existing: ExistingClient[], teamId: string) {
  const inserts = rows.flatMap((row, i) =>
    row.include && canImport(rowStatus(row, i, rows, existing))
      ? [{ team_id: teamId, name: txt(row.name, 160), document: txt(row.document, 32) || null, segment: txt(row.segment, 80) || null, contract_kind: row.contract_kind, note: txt(row.note, 500) || null, is_active: true }]
      : []);
  return { inserts, blocked: rows.filter((row, i) => row.include && !canImport(rowStatus(row, i, rows, existing))).length };
}
