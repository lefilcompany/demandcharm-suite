// Mirror of `_finance_performance_cost_share`: equal shares between performances, then active-day shares
// between their projects. Pro-bono projects are deliberately eligible here, unlike the general team-cost share.
export interface PerformanceCostProjectInput { id: string; name: string; days: number }
export interface PerformanceCostPerformanceInput { id: string; name: string; projects: PerformanceCostProjectInput[] }
export interface PerformanceCostInput {
  id: string;
  name: string;
  monthlyAmount: number;
  performances: PerformanceCostPerformanceInput[];
}

export interface PerformanceCostDetail {
  cost_id: string;
  cost_name: string;
  source_amount: number;
  performance_id: string;
  performance_name: string;
  performance_amount: number;
  project_id: string;
  project_name: string;
  days: number;
  total_days: number;
  amount: number;
}

export interface PerformanceCostResult {
  total: number;
  distributed: number;
  unallocated: number;
  details: PerformanceCostDetail[];
  performances: {
    cost_id: string;
    performance_id: string;
    amount: number;
    distributed: number;
    unallocated: number;
    total_days: number;
  }[];
}

const cents = (v: number) => Math.round(v * 100) / 100;
const sum = (values: number[]) => cents(values.reduce((acc, value) => acc + cents(value), 0));

/** Split one monthly performance cost without losing or redistributing cents silently. */
export function splitPerformanceCost(cost: PerformanceCostInput): PerformanceCostResult {
  if (!cost.performances.length) throw new Error("PERFORMANCE_REQUIRED");
  const total = cents(cost.monthlyAmount);
  const orderedPerformances = [...cost.performances].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const rawPerformanceAmounts = orderedPerformances.map(() => cents(total / orderedPerformances.length));
  const performanceResidue = cents(total - sum(rawPerformanceAmounts));

  const performances = orderedPerformances.map((performance, index) => {
    const amount = cents(rawPerformanceAmounts[index] + (index === 0 ? performanceResidue : 0));
    const projects = performance.projects.filter((project) => project.days > 0);
    const totalDays = projects.reduce((acc, project) => acc + project.days, 0);
    return { performance, amount, projects, totalDays };
  });

  const details = performances.flatMap(({ performance, amount, projects, totalDays }) => {
    if (!totalDays) return [];
    const orderedProjects = [...projects].sort((a, b) => b.days - a.days || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const rawAmounts = orderedProjects.map((project) => cents((amount * project.days) / totalDays));
    const residue = cents(amount - sum(rawAmounts));
    return orderedProjects.map((project, index): PerformanceCostDetail => ({
      cost_id: cost.id,
      cost_name: cost.name,
      source_amount: total,
      performance_id: performance.id,
      performance_name: performance.name,
      performance_amount: amount,
      project_id: project.id,
      project_name: project.name,
      days: project.days,
      total_days: totalDays,
      amount: cents(rawAmounts[index] + (index === 0 ? residue : 0)),
    }));
  });

  const performanceRows = performances.map(({ performance, amount, totalDays }) => {
    const distributed = sum(details.filter((detail) => detail.performance_id === performance.id).map((detail) => detail.amount));
    return {
      cost_id: cost.id,
      performance_id: performance.id,
      amount,
      distributed,
      unallocated: cents(amount - distributed),
      total_days: totalDays,
    };
  });

  return {
    total,
    distributed: sum(details.map((detail) => detail.amount)),
    unallocated: sum(performanceRows.map((performance) => performance.unallocated)),
    details,
    performances: performanceRows,
  };
}

export interface PerformanceCostVersionInput { valid_from: string; monthly_amount: number | string; recurring?: boolean }

/** Latest version in force in YYYY-MM; an ended cost never falls back to an older version. */
export function performanceCostVersion<T extends PerformanceCostVersionInput>(versions: T[], month: string, validTo?: string | null): T | null {
  const competence = month.substring(0, 7);
  if (validTo && validTo.substring(0, 7) < competence) return null;
  const version = [...versions]
    .filter((version) => version.valid_from.substring(0, 7) <= competence)
    .sort((a, b) => a.valid_from.localeCompare(b.valid_from))
    .pop() ?? null;
  if (version?.recurring === false && version.valid_from.substring(0, 7) !== competence) return null;
  return version;
}
