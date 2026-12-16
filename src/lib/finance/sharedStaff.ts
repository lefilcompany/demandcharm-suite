/** 1.0-05 — Shared personnel: equal split across the person's projects (management decision); hours are for reconciliation only. */
export interface ReconProject { project_id: string; name: string; share: number; dedicated: boolean; planned_hours: number; actual_hours: number }
export interface ReconRow { competence: string; user_id: string; name: string; monthly_cost: number | null; projects: ReconProject[] }

export interface ReconResult {
  parts: { project_id: string; name: string; cost: number; planned_hours: number; actual_hours: number; cost_per_actual_hour: number | null }[];
  total: number; allocated: number; reconciles: boolean; missingCost: boolean; unpricedHours: number;
}

/** Splits the person's monthly cost by share, in cents; rounding residue goes to the largest part so the sum always closes. */
export function reconcileShared(row: ReconRow): ReconResult {
  const totalCents = Math.round(Number(row.monthly_cost ?? 0) * 100);
  const missingCost = !(totalCents > 0);
  const cents = row.projects.map((p) => (missingCost ? 0 : Math.floor(totalCents * Number(p.share) + 1e-6)));
  const shareSum = row.projects.reduce((a, p) => a + Number(p.share), 0);
  if (!missingCost && shareSum > 0.999 && cents.length) {
    const diff = totalCents - cents.reduce((a, c) => a + c, 0);
    let big = 0; row.projects.forEach((p, i) => { if (Number(p.share) > Number(row.projects[big].share)) big = i; });
    cents[big] += diff;
  }
  const parts = row.projects.map((p, i) => ({
    project_id: p.project_id, name: p.name, cost: cents[i] / 100,
    planned_hours: Number(p.planned_hours) || 0, actual_hours: Number(p.actual_hours) || 0,
    cost_per_actual_hour: Number(p.actual_hours) > 0 && cents[i] > 0 ? cents[i] / 100 / Number(p.actual_hours) : null,
  }));
  const allocatedCents = cents.reduce((a, c) => a + c, 0);
  return {
    parts, total: totalCents / 100, allocated: allocatedCents / 100,
    reconciles: !missingCost && allocatedCents === totalCents, missingCost,
    unpricedHours: missingCost ? parts.reduce((a, p) => a + p.actual_hours, 0) : 0,
  };
}

/** The visible arithmetic of a shared person's part: monthly cost ÷ projects = part of one project. */
export interface SplitFormula { monthly: number; projects: number; part: number; residue: boolean }

/** Null when there is nothing to divide (no cost, a single project or an exclusive person). `residue` flags cents that do not divide evenly. */
export function splitFormula(monthly: number | null | undefined, projects: number | null | undefined, part: number | null | undefined): SplitFormula | null {
  const m = Math.round(Number(monthly ?? 0) * 100);
  const n = Math.floor(Number(projects) || 0);
  if (!(m > 0) || !(n > 1) || part == null) return null;
  return { monthly: m / 100, projects: n, part: Math.round(Number(part) * 100) / 100, residue: m % n !== 0 };
}

/** "R$ 6.000,00 ÷ 3 projetos = R$ 2.000,00 neste projeto" — one wording for every screen; "≈" when the cents do not divide evenly. */
export function splitFormulaText(f: SplitFormula, brl: (v: number) => string, where: string): string {
  return `${brl(f.monthly)} ÷ ${f.projects} projetos ${f.residue ? "≈" : "="} ${brl(f.part)} ${where}`;
}

/** 1-based pagination, clamped to the available range so a stale page never shows an empty list. */
export function paginate<T>(items: T[], page: number, perPage: number) {
  const total = items.length;
  const size = Math.max(1, Math.floor(perPage) || 1);
  const totalPages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const start = (current - 1) * size;
  return {
    items: items.slice(start, start + size),
    page: current,
    totalPages,
    from: total ? start + 1 : 0,
    to: Math.min(start + size, total),
    total,
  };
}
