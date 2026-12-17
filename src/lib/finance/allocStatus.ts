// Situação do rateio indireto por projeto×mês (demanda 07). Espelha `alloc_status` de `_finance_project_month_live`:
// a tela nunca mostra "R$ 0,00" sem dizer se o custo é zero, não foi cadastrado ou não se aplica. Nenhum valor é estimado aqui.
export type AllocStatus = "allocated" | "zero" | "not_configured" | "partial" | "not_applicable";
export type AllocOverall = AllocStatus | "unknown";

export interface AllocMonthInput {
  competence: string;
  period_status?: string;
  alloc_fixed?: number | string | null;
  alloc_operational?: number | string | null;
  alloc_admin?: number | string | null;
  alloc_performance?: number | string | null;
  is_pro_bono?: boolean | null;
  performance_active_days?: number | null;
  alloc_status?: string | null;
  alloc_reason?: string | null;
  alloc_missing_types?: string[] | null;
  active_days?: number | null;
  days_in_month?: number | null;
}

const KNOWN: AllocStatus[] = ["allocated", "zero", "not_configured", "partial", "not_applicable"];
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const amount = (m: AllocMonthInput) => cents(m.alloc_fixed) + cents(m.alloc_operational) + cents(m.alloc_admin) + cents(m.alloc_performance);
const TYPE_ORDER = ["fixa", "operacional", "administrativa"];
export const ALLOC_TYPE_LABEL: Record<string, string> = { fixa: "Fixa", operacional: "Operacional", administrativa: "Administrativa" };

/** Month status; months stored before this field existed (old closings) are "allocated" when they carry a value, else "unknown". */
export function monthAllocStatus(m: AllocMonthInput): AllocOverall {
  if (m.alloc_status && (KNOWN as string[]).includes(m.alloc_status)) return m.alloc_status as AllocStatus;
  return amount(m) !== 0 ? "allocated" : "unknown";
}

export interface AllocSummary {
  total: number;
  status: AllocOverall;
  allocated: string[]; zero: string[]; notConfigured: string[]; partial: string[]; notApplicable: string[]; unknown: string[];
  /** cost types missing in the partially configured months */
  missingTypes: string[];
  /** allocated months that received a share for only part of the month */
  proRata: { month: string; days: number; of: number }[];
  performanceProBono: string[];
  reason: "pro_bono" | "inactive" | null;
}

/** Summarises any set of project×month rows (one project or many); month lists are distinct `YYYY-MM`, sorted. */
export function allocSummary(months: AllocMonthInput[]): AllocSummary {
  const sets: Record<AllocOverall, Set<string>> = { allocated: new Set(), zero: new Set(), not_configured: new Set(), partial: new Set(), not_applicable: new Set(), unknown: new Set() };
  const missing = new Set<string>();
  const proRata = new Map<string, { month: string; days: number; of: number }>();
  const performanceProBono = new Set<string>();
  let total = 0, proBono = false, inactive = false;
  for (const m of months) {
    const month = m.competence.substring(0, 7);
    const st = monthAllocStatus(m);
    sets[st].add(month);
    total += amount(m);
    if (st === "partial") (m.alloc_missing_types ?? []).forEach((t) => missing.add(t));
    if (st === "not_applicable") { if (m.alloc_reason === "pro_bono") proBono = true; else inactive = true; }
    if (m.is_pro_bono && cents(m.alloc_performance) !== 0) performanceProBono.add(month);
    const days = Number(m.active_days ?? 0) || Number(m.performance_active_days ?? 0), of = Number(m.days_in_month ?? 0);
    if ((st === "allocated" || st === "partial" || cents(m.alloc_performance) !== 0) && days > 0 && of > 0 && days < of) proRata.set(`${month}:${days}`, { month, days, of });
  }
  const list = (k: AllocOverall) => [...sets[k]].sort();
  const order: AllocOverall[] = ["not_configured", "partial", "zero", "not_applicable", "unknown"];
  const status: AllocOverall = total !== 0 ? "allocated" : order.find((k) => sets[k].size > 0) ?? "unknown";
  return {
    total: total / 100, status,
    allocated: list("allocated"), zero: list("zero"), notConfigured: list("not_configured"), partial: list("partial"),
    notApplicable: list("not_applicable"), unknown: list("unknown"),
    missingTypes: TYPE_ORDER.filter((t) => missing.has(t)),
    proRata: [...proRata.values()].sort((a, b) => a.month.localeCompare(b.month)),
    performanceProBono: [...performanceProBono].sort(),
    reason: proBono ? "pro_bono" : inactive ? "inactive" : null,
  };
}

const br = (m: string) => `${m.substring(5, 7)}/${m.substring(0, 4)}`;
const next = (m: string) => { const y = Number(m.substring(0, 4)), mo = Number(m.substring(5, 7)); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };
const join = (parts: string[]) => (parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}`);

/** "01/2026 a 09/2026 e 11/2026": consecutive months collapse into a range. */
export function formatMonthList(months: string[]): string {
  const sorted = [...new Set(months.map((m) => m.substring(0, 7)))].sort();
  const runs: [string, string][] = [];
  for (const m of sorted) {
    const last = runs[runs.length - 1];
    if (last && next(last[1]) === m) last[1] = m; else runs.push([m, m]);
  }
  return join(runs.map(([a, b]) => (a === b ? br(a) : `${br(a)} a ${br(b)}`)));
}

const typeNames = (types: string[]) => join(types.map((t) => ALLOC_TYPE_LABEL[t] ?? t));
const plural = (n: number) => `${n} ${n === 1 ? "mês" : "meses"}`;

/** Text shown instead of the money value; null = show the value (also for a real zero). */
export function allocValueText(s: AllocSummary): string | null {
  if (s.total !== 0) return null;
  if (s.status === "not_configured") return "Não configurado";
  if (s.status === "not_applicable") return "Não se aplica";
  return null;
}

/** Caption under the "Rateio indireto" line explaining the value. */
export function allocNote(s: AllocSummary): string | null {
  const out: string[] = [];
  if (s.notConfigured.length) out.push(`Sem custos gerais cadastrados em ${formatMonthList(s.notConfigured)}`);
  if (s.partial.length) out.push(`Cadastro incompleto em ${formatMonthList(s.partial)}${s.missingTypes.length ? ` (falta ${typeNames(s.missingTypes)})` : ""}`);
  if (s.zero.length) out.push(`Custos gerais cadastrados como R$ 0,00 em ${formatMonthList(s.zero)}`);
  if (s.proRata.length === 1 && s.allocated.length + s.partial.length + s.performanceProBono.length === 1) out.push(`Proporcional a ${s.proRata[0].days} de ${s.proRata[0].of} dias ativos`);
  else if (s.proRata.length) out.push(`Proporcional aos dias ativos em ${formatMonthList(s.proRata.map((p) => p.month))}`);
  if (s.performanceProBono.length) out.push(`Pró-bono não recebe custos gerais; custos da performance entram no rateio em ${formatMonthList(s.performanceProBono)}`);
  if (s.notApplicable.length && s.status === "not_applicable") out.push(s.reason === "pro_bono" ? "Pró-bono não recebe rateio" : "Projeto não iniciado ou inativo no período");
  else if (s.notApplicable.length && s.reason === "inactive") out.push(`Fora do rateio em ${formatMonthList(s.notApplicable)} (não iniciado ou inativo)`);
  if (s.unknown.length && !out.length) out.push(`Situação do rateio não registrada em ${formatMonthList(s.unknown)}`);
  return out.length ? out.join(" · ") : null;
}

/** Months whose result does not carry the full indirect cost (nothing or only part registered). */
export const allocGapMonths = (s: AllocSummary) => s.notConfigured.length + s.partial.length;

/** Short flag for result/margin indicators; null when every eligible month has the full indirect cost. */
export function allocGapBadge(s: AllocSummary): string | null {
  const out: string[] = [];
  if (s.notConfigured.length) out.push(`sem rateio em ${plural(s.notConfigured.length)}`);
  if (s.partial.length) out.push(`rateio incompleto em ${plural(s.partial.length)}`);
  return out.length ? out.join(" · ") : null;
}

/** Sentence for the warning shown above results. */
export function allocGapText(s: AllocSummary): string | null {
  const out: string[] = [];
  if (s.notConfigured.length) out.push(`sem nenhum custo geral cadastrado em ${formatMonthList(s.notConfigured)}`);
  if (s.partial.length) out.push(`com cadastro incompleto em ${formatMonthList(s.partial)}${s.missingTypes.length ? ` (falta ${typeNames(s.missingTypes)})` : ""}`);
  return out.length ? out.join(" e ") : null;
}

/** For the Custos screen: which of the three cost types have no value in force in each month. */
export function missingCostTypes(rows: { cost_type: string; valid_from: string }[], months: string[]) {
  return months.map((m) => {
    const month = m.substring(0, 7);
    const missing = TYPE_ORDER.filter((t) => !rows.some((r) => r.cost_type === t && r.valid_from.substring(0, 7) <= month));
    return { month, missing };
  }).filter((x) => x.missing.length > 0);
}

/** Groups months by the same set of missing types: "01/2026 a 09/2026: nenhum custo cadastrado". */
export function missingCostLines(rows: { cost_type: string; valid_from: string }[], months: string[]): string[] {
  const by = new Map<string, string[]>();
  for (const x of missingCostTypes(rows, months)) by.set(x.missing.join(","), [...(by.get(x.missing.join(",")) ?? []), x.month]);
  return [...by.entries()].sort((a, b) => a[1][0].localeCompare(b[1][0])).map(([k, ms]) => {
    const types = k.split(",");
    return `${formatMonthList(ms)}: ${types.length === 3 ? "nenhum custo cadastrado" : `falta ${typeNames(types)}`}`;
  });
}
