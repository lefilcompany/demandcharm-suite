// Single source of the financial formulas used on every finance screen.
// R gross, T taxes, E team cost, D direct expenses, F/O/A shared-cost allocations.

export type FinanceStatus = "rentavel" | "atencao" | "prejuizo" | "sem_dados" | "investimento";

export interface FinanceInputs {
  gross: number;
  tax: number;
  teamCost: number;
  directExpenses: number;
  fixedAlloc?: number;
  operationalAlloc?: number;
  adminAlloc?: number;
  performanceAlloc?: number;
  marginTarget: number; // 0..1
  /** pró-bono: sem receita comercial; status "investimento" em vez de prejuízo */
  proBono?: boolean;
}

/** Single margin rule (1.0-09): base = receita líquida; base ≤ 0 → null (indisponível). */
export function computeMargins(netRevenue: number, directResult: number, managerialResult: number) {
  const ok = Number.isFinite(netRevenue) && netRevenue > 0;
  return {
    base: netRevenue,
    directMargin: ok ? directResult / netRevenue : null,
    managerialMargin: ok ? managerialResult / netRevenue : null,
  };
}

export interface FinanceResult {
  gross: number;
  tax: number;
  netRevenue: number;
  contributionMargin: number;
  totalCost: number;
  result: number;
  /** receita líquida − custos diretos (pessoal + despesas diretas) */
  directResult: number;
  /** resultado direto ÷ receita líquida; null when net revenue ≤ 0 */
  directMargin: number | null;
  /** managerial margin: result ÷ receita líquida; null when net revenue ≤ 0 */
  margin: number | null;
  /** margin - target, in percentage points; null when margin unavailable */
  deviationPp: number | null;
  status: FinanceStatus;
}

/** Folga de ponto flutuante ao comparar margem e meta: a mesma em todo selo e status, para nunca divergirem na fronteira. */
export const TARGET_EPSILON = 1e-9;

export const DEFAULT_TAX_RATE = 0.21;
export const DEFAULT_MARGIN_TARGET = 0.4;

export const taxFor = (taxableGross: number, rate: number) => taxableGross * rate;

export function computeFinance(i: FinanceInputs): FinanceResult {
  const F = i.fixedAlloc ?? 0, O = i.operationalAlloc ?? 0, A = i.adminAlloc ?? 0, P = i.performanceAlloc ?? 0;
  const netRevenue = i.gross - i.tax;
  const contributionMargin = netRevenue - i.teamCost - i.directExpenses;
  const totalCost = i.teamCost + i.directExpenses + F + O + A + P;
  const result = i.gross - i.tax - totalCost;
  const { directMargin, managerialMargin: margin } = computeMargins(netRevenue, contributionMargin, result);
  const deviationPp = margin === null ? null : (margin - i.marginTarget) * 100;
  let status: FinanceStatus;
  if (i.proBono) status = totalCost > 0 || i.gross > 0 ? "investimento" : "sem_dados";
  else if (i.gross <= 0 && totalCost <= 0) status = "sem_dados";
  else if (result < 0) status = "prejuizo";
  else if (margin === null) status = "sem_dados";
  else status = margin >= i.marginTarget - TARGET_EPSILON ? "rentavel" : "atencao";
  return { gross: i.gross, tax: i.tax, netRevenue, contributionMargin, totalCost, result, directResult: contributionMargin, directMargin, margin, deviationPp, status };
}

/** cost per hour of a collaborator for one month */
export function costPerHour(monthlyCost: number, productiveHours: number): number | null {
  return productiveHours > 0 ? monthlyCost / productiveHours : null;
}

/** Margin on net revenue: P = C / ((1 - t)(1 - m) - r); null when the denominator is not positive */
export function minimumPrice(fixedCosts: number, taxRate: number, variableRate: number, margin: number): number | null {
  const d = (1 - taxRate) * (1 - margin) - variableRate;
  return d > 0 ? fixedCosts / d : null;
}

export const STATUS_LABEL: Record<FinanceStatus, string> = {
  rentavel: "Meta atingida",
  atencao: "Abaixo da meta",
  prejuizo: "Prejuízo",
  investimento: "Investimento (pró-bono)",
  sem_dados: "Sem dados",
};

/** Cor do resultado: vermelho no prejuízo, verde no lucro, neutro quando zero. */
export const resultTone = (v: number) => (v < 0 ? "text-destructive" : v > 0 ? "text-success" : "");

/**
 * Cores que a legenda de um gráfico de resultado deve mostrar: exatamente as que
 * aparecem nas barras, para a legenda nunca prometer uma cor que o gráfico não tem.
 */
export function resultLegendTones(values: number[]): { label: string; color: string }[] {
  const tones: { label: string; color: string }[] = [];
  if (values.some((v) => v < 0)) tones.push({ label: "Resultado (prejuízo)", color: "hsl(var(--destructive))" });
  if (values.some((v) => v > 0)) tones.push({ label: "Resultado (lucro)", color: "hsl(var(--success))" });
  if (!tones.length) tones.push({ label: "Resultado", color: "hsl(var(--muted-foreground))" });
  return tones;
}

export type MarginGoalTone = "muted" | "destructive" | "primary" | "success";

/** Margem de lucro frente à meta da equipe: preenchimento da barra, cor e frase em português. */
export function marginGoalState(margin: number | null, target: number): { tone: MarginGoalTone; progress: number; text: string } {
  if (margin === null)
    return { tone: "muted", progress: 0, text: "Margem indisponível — sem receita líquida no período." };
  // uma casa decimal, como o selo de margem (marginBand): "Faltam 2,6 p.p." aqui e "−2,6 p.p." no selo
  const pp = Math.round((margin - target) * 1000) / 10;
  const f = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  const progress = target > 0 ? Math.max(0, Math.min(1, margin / target)) : 1;
  if (margin < 0)
    return { tone: "destructive", progress: 0, text: `Prejuízo: os custos passaram o faturamento. Faltam ${f(-pp)} p.p. para a meta de lucro.` };
  if (margin >= target - TARGET_EPSILON)
    return { tone: "success", progress: 1, text: `Meta de lucro batida: ${f(pp)} p.p. acima dos ${formatPct(target)} pedidos.` };
  return { tone: "primary", progress, text: `Faltam ${f(-pp)} p.p. para a meta de lucro de ${formatPct(target)}.` };
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatBRL = (v: number) => brl.format(v);
export const formatPct = (v: number | null) =>
  v === null ? "—" : `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
export const formatPp = (v: number | null) =>
  v === null ? "—" : `${v > 0 ? "+" : ""}${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} p.p.`;

export type MarginBand = "prejuizo" | "abaixo_meta" | "meta_atingida" | "sem_dados" | "pro_bono";
export interface MarginBandInfo { band: MarginBand; label: string; tone: "destructive" | "primary" | "success" | "muted"; deviationPp: number | null; text: string; ariaLabel: string }

const BAND_LABEL: Record<MarginBand, string> = { prejuizo: "Prejuízo", abaixo_meta: "Abaixo da meta", meta_atingida: "Meta atingida", sem_dados: "Sem dados", pro_bono: "Investimento (pró-bono)" };

/** Faixa de margem (1.1-03): prejuízo (vermelho) · positivo abaixo da meta (laranja) · meta atingida (verde) · sem dados (cinza). */
export function marginBand(result: number, margin: number | null, target: number, proBono = false): MarginBandInfo {
  const pct = (v: number) => formatPct(v);
  let band: MarginBand;
  if (proBono) band = "pro_bono";
  else if (margin === null || !Number.isFinite(margin)) band = result < 0 ? "prejuizo" : "sem_dados";
  else if (result < 0 || margin < 0) band = "prejuizo";
  else band = margin >= target - TARGET_EPSILON ? "meta_atingida" : "abaixo_meta";
  const tone = band === "prejuizo" ? "destructive" : band === "abaixo_meta" ? "primary" : band === "meta_atingida" ? "success" : "muted";
  const deviationPp = band === "pro_bono" || margin === null || !Number.isFinite(margin) ? null : Math.round((margin - target) * 1000) / 10;
  const label = BAND_LABEL[band];
  const text = band === "pro_bono" ? "Margem não se aplica" : deviationPp === null ? "Margem indisponível" : `${pct(margin as number)} · ${formatPp(deviationPp)} da meta de ${pct(target)}`;
  const ariaLabel = band === "pro_bono" ? `${label}: margem não se aplica` : deviationPp === null ? `${label}: margem indisponível` :
    `${label}: margem de ${pct(margin as number)}, ${Math.abs(deviationPp).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} pontos percentuais ${deviationPp >= 0 ? "acima" : "abaixo"} da meta de ${pct(target)}`;
  return { band, label, tone, deviationPp, text, ariaLabel };
}
