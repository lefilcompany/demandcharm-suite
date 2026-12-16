import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAllTeamDemands } from "./useAllTeamDemands";

const mocks = vi.hoisted(() => ({ from: vi.fn(), pages: [] as any[][], filters: [] as any[] }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "reader" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from } }));

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
}
beforeEach(() => {
  mocks.from.mockReset(); mocks.pages = []; mocks.filters = [];
  mocks.from.mockImplementation((table: string) => {
    const q: any = {};
    q.select = q.eq = q.order = () => q;
    q.in = (column: string, ids: string[]) => { mocks.filters.push([column, ids]); return q; };
    q.range = () => Promise.resolve({ data: mocks.pages.shift() ?? [], error: null });
    if (table === "board_members") q.eq = () => Promise.resolve({ data: [], error: null });
    return q;
  });
});
describe("project demand reads", () => {
  it("reads linked boards without requiring board membership, and deduplicates explicit demands", async () => {
    mocks.pages = [[{ id: "d1", board_id: "b1" }], [], [{ id: "d1", board_id: "b1" }, { id: "d2", board_id: "shared" }], []];
    const { result } = renderHook(() => useAllTeamDemands("team", { projectScope: { id: "project", boardIds: ["b1"], demandIds: ["d1", "d2"] } }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(mocks.from.mock.calls.every(([table]) => table === "demands")).toBe(true);
    expect(mocks.filters).toEqual([["board_id", ["b1"]], ["board_id", ["b1"]], ["id", ["d1", "d2"]], ["id", ["d1", "d2"]]]);
  });
  it("ordinary team lists still require board membership", async () => {
    const { result } = renderHook(() => useAllTeamDemands("team"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(mocks.from).toHaveBeenCalledWith("board_members");
    expect(mocks.from).not.toHaveBeenCalledWith("demands");
  });
  it("a project without linked or explicit demands remains empty", async () => {
    const { result } = renderHook(() => useAllTeamDemands("team", { projectScope: { id: "project", boardIds: [], demandIds: [] } }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});