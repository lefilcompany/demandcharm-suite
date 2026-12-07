// Margin target precedence (1.1-06), mirrors `_finance_project_rates` / `get_project_margin_target`:
// closed month (frozen) → project adjustment → contract type → copied preset → team default.
export type TargetSource = "closed" | "project" | "contract_type" | "preset" | "team";
export interface Version { margin_target: number; valid_from: string }

/** Latest version with valid_from ≤ month (YYYY-MM or YYYY-MM-DD); null when none in force. */
export function inForce(versions: Version[], month: string): Version | null {
  const m = month.substring(0, 7);
  return versions.filter((v) => v.valid_from.substring(0, 7) <= m)
    .sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0] ?? null;
}

export function resolveMarginTarget(i: {
  month: string; closedTarget?: number | null; project: Version[]; contractType: Version[]; preset?: number | null; team: number;
}): { target: number; source: TargetSource } {
  if (i.closedTarget != null) return { target: i.closedTarget, source: "closed" };
  const p = inForce(i.project, i.month); if (p) return { target: p.margin_target, source: "project" };
  const c = inForce(i.contractType, i.month); if (c) return { target: c.margin_target, source: "contract_type" };
  if (i.preset != null) return { target: i.preset, source: "preset" };
  return { target: i.team, source: "team" };
}

/** Deviation from the project's own target, in percentage points; null when margin unavailable. */
export const deviationPp = (margin: number | null, target: number) => (margin == null ? null : Math.round((margin - target) * 10000) / 100);

/** Simulator suggestion: the contract type's target in force in the scenario month, else keep the current value. */
export function suggestScenarioTarget(typeTargets: Version[], competence: string, current: number): { target: number; suggested: boolean } {
  const v = inForce(typeTargets, competence);
  return v ? { target: v.margin_target, suggested: true } : { target: current, suggested: false };
}
