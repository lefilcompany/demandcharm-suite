import { describe, expect, it } from "vitest";
import { deviationPp, resolveMarginTarget } from "./marginTarget";

const base = { month: "2026-11", project: [], contractType: [], team: 0.4 };
describe("margin target precedence (1.1-06)", () => {
  it("falls back to the team default", () => expect(resolveMarginTarget(base)).toEqual({ target: 0.4, source: "team" }));
  it("copied preset beats team", () => expect(resolveMarginTarget({ ...base, preset: 0.35 }).source).toBe("preset"));
  it("contract type beats preset", () => expect(resolveMarginTarget({ ...base, preset: 0.35, contractType: [{ margin_target: 0.3, valid_from: "2026-01-01" }] })).toEqual({ target: 0.3, source: "contract_type" }));
  it("project adjustment beats contract type", () => expect(resolveMarginTarget({ ...base, contractType: [{ margin_target: 0.3, valid_from: "2026-01-01" }], project: [{ margin_target: 0.5, valid_from: "2026-10-01" }] })).toEqual({ target: 0.5, source: "project" }));
  it("a version starting later is not in force yet", () => expect(resolveMarginTarget({ ...base, project: [{ margin_target: 0.5, valid_from: "2026-12-01" }] }).source).toBe("team"));
  it("latest version in force wins", () => expect(resolveMarginTarget({ ...base, project: [{ margin_target: 0.5, valid_from: "2026-01-01" }, { margin_target: 0.2, valid_from: "2026-06-01" }] }).target).toBe(0.2));
  it("closed month keeps the frozen target", () => expect(resolveMarginTarget({ ...base, closedTarget: 0.25, project: [{ margin_target: 0.5, valid_from: "2026-01-01" }] })).toEqual({ target: 0.25, source: "closed" }));
  it("same margin, different targets → different deviations", () => {
    expect(deviationPp(0.35, 0.3)).toBe(5);
    expect(deviationPp(0.35, 0.4)).toBe(-5);
    expect(deviationPp(null, 0.4)).toBeNull();
  });
});

import { suggestScenarioTarget } from "./marginTarget";
describe("simulator contract-type suggestion", () => {
  const t = [{ margin_target: 0.35, valid_from: "2026-01-01" }, { margin_target: 0.5, valid_from: "2027-01-01" }];
  it("uses the version in force in the scenario month", () => expect(suggestScenarioTarget(t, "2026-11-01", 0.4)).toEqual({ target: 0.35, suggested: true }));
  it("ignores future versions until their month", () => expect(suggestScenarioTarget(t, "2027-02-01", 0.4).target).toBe(0.5));
  it("keeps the current target when the type has no version in force", () => expect(suggestScenarioTarget(t, "2025-12-01", 0.4)).toEqual({ target: 0.4, suggested: false }));
});
