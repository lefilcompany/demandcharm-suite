import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { useInvalidateBoardLinks } from "./ProjectBoardsDialog";

describe("one board link across project views", () => {
  it("marks cached card names, counts, project demands and Hours and costs stale together", () => {
    const client = new QueryClient();
    const keys = [
      ["project-board-links", "card-names", "team", "reader"],
      ["project-board-links", "project", "project", "reader"],
      ["project-linked-board-demands", "team"],
      ["project-demand-board-links", "team"],
      ["all-team-demands", "team", "reader", "project"],
      ["folder-demand-ids", "project"],
      ["project-hours-costs", "project", "2026-12-01"],
      ["project-boards", "team"],
      ["project-hours-check", "project", "reader"],
      ["team-hours-check", "team", "reader"],
      ["project-pending-hours", "project", "all", "reader"],
      ["demand-folders", "team"],
    ];
    for (const key of keys) client.setQueryData(key, { linked: false });
    client.setQueryData(["unrelated"], { unchanged: true });
    const { result } = renderHook(() => useInvalidateBoardLinks(), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    result.current();
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(["unrelated"])?.isInvalidated).toBe(false);
    client.clear();
  });
});