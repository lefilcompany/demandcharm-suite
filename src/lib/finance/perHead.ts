// Resultado por cabeça (1.1-01). Base aprovada: pessoas internas alocadas em projetos ativos no mês,
// contadas uma vez (DISTINCT no banco, `get_team_allocated_people`). Período = média das contagens mensais.
export interface AllocatedMonth { competence: string; total: number; by_performance?: Record<string, number>; frozen?: boolean }

/** Average monthly base; months with nobody allocated still count (as 0) so the average is honest. */
export function averageBase(months: number[]): number {
  if (!months.length) return 0;
  return months.reduce((a, b) => a + b, 0) / months.length;
}

/** null = indisponível (base zero) — never divides by zero. */
export function resultPerHead(result: number, base: number): number | null {
  if (!(base > 0)) return null;
  return Math.round((result / base) * 100) / 100;
}

export function teamBase(months: AllocatedMonth[]) { return averageBase(months.map((m) => Number(m.total) || 0)); }
export function performanceBase(months: AllocatedMonth[], perfKey: string) {
  return averageBase(months.map((m) => Number(m.by_performance?.[perfKey]) || 0));
}

/** Receita por cabeça (1.1-02): bruta e líquida sobre a mesma base; null = indisponível. */
export function revenuePerHead(gross: number, net: number, base: number) {
  return { gross: resultPerHead(gross, base), net: resultPerHead(net, base) };
}
