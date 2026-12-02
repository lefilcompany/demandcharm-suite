import { describe, expect, it } from "vitest";
import { can, PROFILE_PERMISSIONS, type SystemProfile } from "./permissionMatrix";

const all = Object.keys(PROFILE_PERMISSIONS) as SystemProfile[];
const who = (p: string) => all.filter((k) => can(k, p)).sort();

describe("finance permission matrix", () => {
  it("only the finance manager sees individual pay", () => expect(who("finance.view_employee_costs")).toEqual(["finance_manager"]));
  it("cost composition: analyst and manager", () => expect(who("finance.view_cost_details")).toEqual(["finance_analyst", "finance_manager"]));
  it("export: analyst and manager", () => expect(who("finance.export")).toEqual(["finance_analyst", "finance_manager"]));
  it("finance results: reader, analyst, manager", () => expect(who("finance.view_team")).toEqual(["finance_analyst", "finance_manager", "finance_reader"]));
  it.each(["finance.manage_revenue", "finance.manage_expenses", "finance.manage_allocations", "finance.manage_settings", "finance.close_period"])("%s is manager-only", (p) => expect(who(p)).toEqual(["finance_manager"]));
  it("project manager edits projects but sees no finance number", () => {
    expect(can("project_manager", "projects.edit")).toBe(true);
    expect(PROFILE_PERMISSIONS.project_manager.some((p) => p.startsWith("finance."))).toBe(false);
  });
  it("no access means nothing", () => expect(PROFILE_PERMISSIONS.none).toEqual([]));
});
