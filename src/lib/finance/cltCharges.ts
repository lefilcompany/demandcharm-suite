/**
 * Encargos de CLT e benefícios do custo de uma pessoa (reunião de 15/12/2026, planilha enviada pela Ana Oliveira).
 * PJ nunca recebe encargos. Os valores calculados são sugestão: cada linha pode ser editada à mão.
 */
export type EmploymentKind = "clt" | "pj";

export const CHARGE_KEYS = ["thirteenth", "vacation", "fgts", "fgts_provision", "inss", "inss_provision"] as const;
export type ChargeKey = (typeof CHARGE_KEYS)[number];
export const CHARGE_LABEL: Record<ChargeKey, string> = {
  thirteenth: "Provisão de 13º",
  vacation: "Provisão de 1/3 férias",
  fgts: "FGTS",
  fgts_provision: "Provisão de FGTS sobre 13º e férias",
  inss: "INSS",
  inss_provision: "Provisão de INSS sobre 13º e férias",
};

export const BENEFIT_KEYS = ["transport", "transport_discount", "meal", "health", "other"] as const;
export type BenefitKey = (typeof BENEFIT_KEYS)[number];
export const BENEFIT_LABEL: Record<BenefitKey, string> = {
  transport: "Vale transporte",
  transport_discount: "Desconto de vale transporte",
  meal: "Vale refeição",
  health: "Plano de saúde",
  other: "Outros benefícios",
};

/** 13º = 1/12 do salário; 1/3 de férias = 1/36; FGTS fixo em 8%; INSS 20%. FGTS e INSS também incidem sobre as duas provisões. */
export const CLT_RATES = { thirteenth: 1 / 12, vacation: 1 / 36, fgts: 0.08, inss: 0.2 } as const;

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) && n > 0 ? n : 0; };

/** Valores exatos (sem arredondar) de cada encargo para um salário bruto. */
function exactCharges(salary: number): Record<ChargeKey, number> {
  const s = num(salary);
  const thirteenth = s * CLT_RATES.thirteenth, vacation = s * CLT_RATES.vacation;
  return {
    thirteenth, vacation,
    fgts: s * CLT_RATES.fgts, fgts_provision: (thirteenth + vacation) * CLT_RATES.fgts,
    inss: s * CLT_RATES.inss, inss_provision: (thirteenth + vacation) * CLT_RATES.inss,
  };
}

/** Encargos calculados, em reais com duas casas. */
export function cltCharges(salary: number): Record<ChargeKey, number> {
  const e = exactCharges(salary);
  return Object.fromEntries(CHARGE_KEYS.map((k) => [k, r2(e[k])])) as Record<ChargeKey, number>;
}

/**
 * Encargos finais: valor editado quando existe, calculado caso contrário. O total soma os valores exatos das linhas
 * calculadas, para bater ao centavo com a planilha (R$ 2.000 → R$ 844,44, e não a soma das linhas já arredondadas).
 */
export function resolveCharges(salary: number, overrides: Partial<Record<ChargeKey, number | string | null>> = {}) {
  const exact = exactCharges(salary);
  const edited = CHARGE_KEYS.filter((k) => overrides[k] != null && overrides[k] !== "");
  const values = Object.fromEntries(CHARGE_KEYS.map((k) => [k, edited.includes(k) ? r2(num(overrides[k])) : r2(exact[k])])) as Record<ChargeKey, number>;
  const total = r2(CHARGE_KEYS.reduce((s, k) => s + (edited.includes(k) ? values[k] : exact[k]), 0));
  return { values, total, edited };
}

/** Linhas guardadas que diferem do cálculo automático: são as que a pessoa editou à mão. */
export function overridesFromDetail(salary: number, detail: Partial<Record<ChargeKey, number>> | null | undefined): Partial<Record<ChargeKey, string>> {
  if (!detail) return {};
  const auto = cltCharges(salary);
  const out: Partial<Record<ChargeKey, string>> = {};
  CHARGE_KEYS.forEach((k) => { if (detail[k] != null && Math.abs(Number(detail[k]) - auto[k]) > 0.005) out[k] = String(detail[k]); });
  return out;
}

/** Benefícios pagos pela empresa: o desconto de vale transporte (parte da pessoa) reduz o custo, nunca abaixo de zero. */
export function benefitsTotal(b: Partial<Record<BenefitKey, number | string | null>>): number {
  const sum = num(b.transport) - num(b.transport_discount) + num(b.meal) + num(b.health) + num(b.other);
  return Math.max(0, r2(sum));
}
