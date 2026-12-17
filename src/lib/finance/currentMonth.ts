// "Hoje" e "mês atual" do financeiro, sempre no fuso de São Paulo — o mesmo corte de mês do banco (_sp_month).
// Nunca use toISOString() (UTC) nem getMonth() (fuso do navegador) para isso: das 21h à meia-noite do último dia
// do mês o UTC já está no mês seguinte, e um custo lançado nessa hora cairia na competência errada.
const TZ = "America/Sao_Paulo";

/** Data de hoje (AAAA-MM-DD) em São Paulo. */
export const todaySP = (now: Date = new Date()): string => now.toLocaleDateString("en-CA", { timeZone: TZ });

/** Mês corrente (AAAA-MM) em São Paulo. */
export const currentMonthSP = (now: Date = new Date()): string => todaySP(now).substring(0, 7);

/** Ano corrente em São Paulo. */
export const currentYearSP = (now: Date = new Date()): number => Number(todaySP(now).substring(0, 4));

/** Mês anterior ao corrente (AAAA-MM) em São Paulo. */
export function previousMonthSP(now: Date = new Date()): string {
  const [y, m] = currentMonthSP(now).split("-").map(Number);
  const t = y * 12 + (m - 1) - 1;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
