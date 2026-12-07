/** Normalização pura dos dados extraídos de arquivo na criação do projeto (sem efeitos colaterais). */
export type DirectCat = "tecnologia" | "terceiros" | "viagens" | "eventos" | "materiais" | "outros";
const CATS: DirectCat[] = ["tecnologia", "terceiros", "viagens", "eventos", "materiais", "outros"];

/** "R$ 1.234,56" → 1234.56; "1234.56" → 1234.56; número passa direto; inválido → null. */
export function parseMoney(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  if (typeof v !== "string") return null;
  let s = v.replace(/[R$\s]/g, "").replace(/[^\d,.-]/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** Aceita AAAA-MM-DD, AAAA-MM ou DD/MM/AAAA; devolve AAAA-MM-DD ou null. */
export function parseDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  let m = s.substring(0, 10).match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (m) return valid(+m[1], +m[2], m[3] ? +m[3] : 1);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return valid(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return valid(+m[2], +m[1], 1);
  return null;
}
function valid(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export const toMonth = (v: unknown): string | null => { const d = parseDate(v); return d ? `${d.substring(0, 7)}-01` : null; };

/** Percentual: 14,5 / "14,5%" → 14.5; frações (0,145) viram 14.5. Fora de 0–100 → null. */
export function parsePct(v: unknown): number | null {
  const n = typeof v === "string" ? parseMoney(v.replace("%", "")) : typeof v === "number" ? v : null;
  if (n === null || !Number.isFinite(n)) return null;
  const p = n > 0 && n < 1 ? n * 100 : n;
  return p >= 0 && p < 100 ? Math.round(p * 100) / 100 : null;
}

export const asCategory = (v: unknown): DirectCat => (CATS.includes(v as DirectCat) ? (v as DirectCat) : "outros");

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
/** Casa um nome com os membros da equipe: igual, depois contido; ambíguo ou ausente → null. */
export function matchPerson(name: string | null | undefined, members: { id: string; full_name: string | null }[]): string | null {
  if (!name) return null;
  const n = norm(name);
  if (!n) return null;
  const exact = members.filter((m) => m.full_name && norm(m.full_name) === n);
  if (exact.length === 1) return exact[0].id;
  const partial = members.filter((m) => m.full_name && (norm(m.full_name).includes(n) || n.includes(norm(m.full_name))));
  return partial.length === 1 ? partial[0].id : null;
}

export const isClosedMonth = (iso: string | null, closed: string[]) => !!iso && closed.some((c) => c.substring(0, 7) === iso.substring(0, 7));
