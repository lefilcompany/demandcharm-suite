// Groups project finance by the project's fixed performance; each project counts in exactly one group.
// Every team performance appears (even with no projects) in the team's order; legacy projects without a
// (valid) performance go to NO_PERFORMANCE, always last, so they can be regularized.
import { projectResult, type ProjectMonth } from "./projectRollup";

export interface PerfProjectInput { project_id: string; name: string; months: ProjectMonth[]; performance_id: string | null; active: boolean; proBono?: boolean }
export interface PerfInfo { id: string; name: string; color: string }

export const NO_PERFORMANCE = "__none__";

export function rollupByPerformance(projects: PerfProjectInput[], perfs: PerfInfo[]) {
  const byId = new Map(perfs.map((p) => [p.id, p]));
  const groups = new Map<string, PerfProjectInput[]>(perfs.map((p) => [p.id, []]));
  projects.forEach((p) => {
    const k = p.performance_id && byId.has(p.performance_id) ? p.performance_id : NO_PERFORMANCE;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  });
  const order = [...perfs.map((p) => p.id), ...(groups.has(NO_PERFORMANCE) ? [NO_PERFORMANCE] : [])];
  return order.map((id) => {
    const list = groups.get(id) ?? [];
    const info = byId.get(id);
    const r = projectResult(list.flatMap((p) => p.months), { proBono: list.length > 0 && list.every((p) => p.proBono) });
    return {
      id, name: info?.name ?? "Sem performance", color: info?.color ?? "hsl(var(--muted-foreground))",
      legacy: id === NO_PERFORMANCE,
      projectCount: list.length, activeCount: list.filter((p) => p.active).length,
      r, projects: list.map((p) => ({ ...p, r: projectResult(p.months, { proBono: p.proBono }) })),
    };
  });
}

export type PerfGroup = ReturnType<typeof rollupByPerformance>[number];

const c = (v: number) => Math.round(v * 100);
/** Sum of groups vs. the team total from the same projects (same source as the Sumário). Differences in cents. */
export function reconcile(groups: PerfGroup[], projects: PerfProjectInput[]) {
  const team = projectResult(projects.flatMap((p) => p.months));
  const sum = (f: (g: PerfGroup) => number) => groups.reduce((a, g) => a + f(g), 0);
  const total = { gross: sum((g) => g.r.gross), netRevenue: sum((g) => g.r.netRevenue), result: sum((g) => g.r.result) };
  const diff = { gross: (c(total.gross) - c(team.gross)) / 100, netRevenue: (c(total.netRevenue) - c(team.netRevenue)) / 100, result: (c(total.result) - c(team.result)) / 100 };
  return { total, team, diff, ok: diff.gross === 0 && diff.netRevenue === 0 && diff.result === 0 };
}
