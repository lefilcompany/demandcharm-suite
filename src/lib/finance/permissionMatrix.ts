// Agreed finance permission matrix (1.0-14). Mirrors the system access profiles in the
// database; e2e/finance_permissions.py checks the backend against the same matrix.
import type { FinancePermission } from "@/hooks/useFinance";

export type SystemProfile = "none" | "finance_reader" | "finance_analyst" | "project_manager" | "finance_manager";

export const PROFILE_PERMISSIONS: Record<SystemProfile, readonly string[]> = {
  none: [],
  finance_reader: ["finance.view_team", "finance.view_board", "finance.view_project", "projects.view", "reports.view"],
  finance_analyst: ["finance.view_team", "finance.view_board", "finance.view_project", "finance.view_cost_details", "finance.export", "projects.view", "reports.view"],
  project_manager: ["projects.view", "projects.edit", "reports.view"],
  finance_manager: ["finance.view_team", "finance.view_board", "finance.view_project", "finance.view_cost_details", "finance.view_employee_costs",
    "finance.manage_revenue", "finance.manage_expenses", "finance.manage_allocations", "finance.manage_settings", "finance.export", "finance.close_period",
    "projects.view", "projects.edit", "reports.view"],
};

export const can = (profile: SystemProfile, p: FinancePermission | string) => PROFILE_PERMISSIONS[profile].includes(p);
