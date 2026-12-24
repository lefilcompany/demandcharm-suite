import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardGithubTab } from "./BoardGithubTab";

const mocks = vi.hoisted(() => ({ link: null as unknown, account: vi.fn() }));
vi.mock("@/hooks/useBoardStatuses", () => ({ useBoardStatuses: () => ({ data: [] }) }));
vi.mock("@/hooks/useBoardFrozen", () => ({ useBoardFrozen: () => false }));
vi.mock("@/hooks/useBoardGithubLink", () => ({
  useBoardGithubLink: () => ({ data: mocks.link, isSuccess: true }),
  useBoardGithubIssues: () => ({ data: [] }),
  useGithubAccount: mocks.account,
  useLinkBoardToGithub: () => ({}),
  useUnlinkBoardFromGithub: () => ({}),
  useSyncBoardGithub: () => ({}),
  connectGithubAccount: vi.fn(),
}));
const mount = (canManage: boolean) => render(
  <QueryClientProvider client={new QueryClient()}><BoardGithubTab boardId="board-a" canManage={canManage} /></QueryClientProvider>,
);
describe("visibilidade da integração no quadro", () => {
  beforeEach(() => { mocks.link = null; mocks.account.mockReset().mockReturnValue({ data: { connected: false } }); });
  afterEach(cleanup);
  it("mostra o quadro sem ligação a leitores, sem consultar conta ou oferecer escolha", () => {
    mount(false);
    expect(screen.getByText("Este quadro ainda não está ligado a um repositório do GitHub.")).toBeInTheDocument();
    expect(mocks.account).toHaveBeenCalledWith("board-a", false);
    expect(screen.queryByRole("button", { name: "Conectar GitHub" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Repositório" })).not.toBeInTheDocument();
  });
  it("mostra a ligação existente a leitores sem permitir sincronizar, desligar ou reconectar", () => {
    mocks.link = { repo_full_name: "empresa/soma", state: "needs_reconnect" };
    mount(false);
    expect(screen.getByText("empresa/soma")).toBeInTheDocument();
    expect(mocks.account).toHaveBeenCalledWith("board-a", false);
    for (const name of ["Sincronizar agora", "Desligar", "Reconectar com a minha conta"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });
  it("mantém a escolha de conta e repositório para administradores", () => {
    mount(true);
    expect(mocks.account).toHaveBeenCalledWith("board-a", true);
    expect(screen.getByRole("button", { name: "Conectar GitHub" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Repositório" })).toBeInTheDocument();
  });
});
