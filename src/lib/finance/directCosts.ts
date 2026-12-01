/** 1.0-07 — fixed direct-cost categories per project. Mirrors finance_validate_direct_expense + _finance_project_month_live. */
export type DirectCategory = "tecnologia" | "terceiros" | "viagens" | "eventos" | "materiais" | "outros";
export type TechKind = "apis" | "infraestrutura" | "licencas" | "outro";

export const DIRECT_CATEGORIES: { v: DirectCategory; label: string; hint: string }[] = [
  { v: "tecnologia", label: "Tecnologia", hint: "APIs, infraestrutura e licenças. Horas de desenvolvimento da equipe já entram no pessoal." },
  { v: "terceiros", label: "Terceiros", hint: "Fornecedor externo contratado para o projeto." },
  { v: "viagens", label: "Viagens", hint: "Deslocamento, hospedagem e diárias." },
  { v: "eventos", label: "Eventos", hint: "Eventos realizados para o projeto." },
  { v: "materiais", label: "Materiais", hint: "Materiais comprados para o projeto." },
  { v: "outros", label: "Outros", hint: "Demais custos específicos do projeto." },
];
export const TECH_KINDS: { v: TechKind; label: string }[] = [
  { v: "apis", label: "APIs" }, { v: "infraestrutura", label: "Infraestrutura" }, { v: "licencas", label: "Licenças" }, { v: "outro", label: "Outro" },
];
export const categoryLabel = (c: string) => DIRECT_CATEGORIES.find((x) => x.v === c)?.label ?? "Outros";

/** Legacy free-text category → fixed category (same mapping as the migration backfill). */
export function legacyCategory(c: string | null | undefined): DirectCategory {
  const s = (c ?? "").toLowerCase();
  if (["tecnologia", "technology", "tech"].includes(s)) return "tecnologia";
  if (["terceiros", "third_party"].includes(s)) return "terceiros";
  return (DIRECT_CATEGORIES.some((x) => x.v === s) ? s : "outros") as DirectCategory;
}

export interface DirectCostInput { category: DirectCategory; techKind?: TechKind | null; supplier?: string; description: string; amount: number; competence: string }

/** Returns the first validation message, or null when the entry can be saved. */
export function validateDirectCost(i: DirectCostInput, closedMonths: string[] = []): string | null {
  if (!(i.amount > 0)) return "Informe um valor maior que zero.";
  if (!i.description.trim()) return "Descreva o custo.";
  if (i.category === "tecnologia" && !i.techKind) return "Escolha o tipo de tecnologia.";
  if (i.category === "terceiros" && !(i.supplier ?? "").trim()) return "Informe o fornecedor externo.";
  if (!/^\d{4}-\d{2}/.test(i.competence)) return "Escolha a competência.";
  if (closedMonths.some((m) => m.substring(0, 7) === i.competence.substring(0, 7))) return "Esse mês já está fechado.";
  return null;
}

/** Totals per category in cents-safe math; sum of categories always equals the total. */
export function totalsByCategory(rows: { direct_category: string; amount: number }[]) {
  const t = Object.fromEntries(DIRECT_CATEGORIES.map((c) => [c.v, 0])) as Record<DirectCategory, number>;
  let total = 0;
  for (const r of rows) {
    const cents = Math.round(Number(r.amount) * 100);
    t[legacyCategory(r.direct_category)] += cents; total += cents;
  }
  return { byCategory: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v / 100])) as Record<DirectCategory, number>, total: total / 100 };
}
