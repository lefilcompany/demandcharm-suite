import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGithubAccount } from "./useBoardGithubLink";

const mocks = vi.hoisted(() => ({ userId: "owner-a", invoke: vi.fn() }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: mocks.userId } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));

describe("lista privada de repositórios", () => {
  beforeEach(() => {
    mocks.userId = "owner-a";
    mocks.invoke.mockReset();
    mocks.invoke.mockImplementation(async () => ({
      data: { connected: true, login: mocks.userId, repos: [{ id: 1, full_name: `${mocks.userId}/private` }] },
      error: null,
    }));
  });

  const setup = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    return { wrapper };
  };

  it("não reutiliza repositórios de outro usuário no mesmo quadro", async () => {
    const { wrapper } = setup();
    const hook = renderHook(() => useGithubAccount("board-a", true), { wrapper });
    await waitFor(() => expect(hook.result.current.data?.login).toBe("owner-a"));
    mocks.userId = "owner-b";
    hook.rerender();
    await waitFor(() => expect(hook.result.current.data?.login).toBe("owner-b"));
    expect(hook.result.current.data?.repos?.map(r => r.full_name)).toEqual(["owner-b/private"]);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    expect(mocks.invoke).toHaveBeenLastCalledWith("github-repos", { body: { board_id: "board-a" } });
  });

  it("revalida a autorização ao mudar de quadro", async () => {
    const { wrapper } = setup();
    const hook = renderHook(({ board }) => useGithubAccount(board, true), { wrapper, initialProps: { board: "board-a" } });
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    hook.rerender({ board: "board-b" });
    await waitFor(() => expect(mocks.invoke).toHaveBeenLastCalledWith("github-repos", { body: { board_id: "board-b" } }));
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });

  it("não consulta repositórios quando a configuração não está autorizada", () => {
    const { wrapper } = setup();
    renderHook(() => useGithubAccount("board-a", false), { wrapper });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});