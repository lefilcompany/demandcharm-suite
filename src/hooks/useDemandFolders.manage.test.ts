import { describe, it, expect, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/projectCreatedNotifications", () => ({ notifyProjectCreatedEmail: vi.fn() }));
import { deleteProjectMessage, normalizeProjectRows } from "./useDemandFolders";

describe("who may modify a project", () => {
  const rows = [{ id: "p1", created_by: "creator" }, { id: "p2", created_by: "creator" }];
  it("the creator can modify their own projects", () => {
    expect(normalizeProjectRows(rows, "creator").every((p) => p.can_manage)).toBe(true);
  });
  it("the finance manager can modify projects created by others", () => {
    const [p1, p2] = normalizeProjectRows(rows, "fin", new Set(["p1", "p2"]));
    expect([p1.can_manage, p2.can_manage, p1.is_owner]).toEqual([true, true, false]);
  });
  it("other members cannot modify", () => {
    expect(normalizeProjectRows(rows, "member", new Set()).some((p) => p.can_manage)).toBe(false);
  });
});

describe("who may delete a project", () => {
  const rows = [{ id: "p1", created_by: "creator" }, { id: "p2", created_by: "creator" }];
  it("the creator can delete their own projects", () => {
    expect(normalizeProjectRows(rows, "creator").every((p) => p.can_delete)).toBe(true);
  });
  it("team owner and finance manager delete only the projects the database lists for them", () => {
    const [p1, p2] = normalizeProjectRows(rows, "fin", new Set(["p1", "p2"]), new Set(["p1"]));
    expect([p1.can_delete, p2.can_delete]).toEqual([true, false]);
  });
  it("being able to modify is not enough to delete", () => {
    expect(normalizeProjectRows(rows, "member", new Set(["p1"]), new Set()).some((p) => p.can_delete)).toBe(false);
  });
  it("explains a refusal for a closed month", () => {
    expect(deleteProjectMessage("PERIOD_CLOSED")).toMatch(/fechado/);
    expect(deleteProjectMessage("FORBIDDEN")).toMatch(/permissão/);
  });
});
