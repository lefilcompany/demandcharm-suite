import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  teamId: "team-1",
  userId: "user-1",
  access: { full: false, permissions: ["projects.edit"] },
  accessError: false,
  rpc: vi.fn(),
  navigate: vi.fn(),
  toast: vi.fn(),
  loadProjects: vi.fn(),
  loadPerformances: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => state.navigate,
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));
vi.mock("@/contexts/TeamContext", () => ({ useSelectedTeam: () => ({ selectedTeamId: state.teamId }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: state.userId } }) }));
vi.mock("@/hooks/useModuleAccess", () => ({ useModuleAccess: () => ({ data: state.access, isError: state.accessError }) }));
vi.mock("@/hooks/useTeamMembers", () => ({ useTeamMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/useBoards", () => ({ useBoards: () => ({ data: [] }) }));
vi.mock("@/hooks/useFinance", () => ({ useFinanceAccess: () => ({ hasModule: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: state.toast }) }));
vi.mock("@/components/CreateFolderDialog", () => ({ CreateFolderDialog: () => null }));
vi.mock("@/components/FolderShareDialog", () => ({ FolderShareDialog: () => null }));
vi.mock("@/components/projects/ProjectStatusControl", () => ({
  ProBonoBadge: () => null,
  ProjectStatusBadge: () => null,
  useProjectStatusToggle: () => ({ open: vi.fn(), dialog: null }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => state.rpc(...args),
    from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
  },
}));
vi.mock("@/hooks/useDemandFolders", async () => {
  const { useQuery } = await import("@tanstack/react-query");
  return {
    useDemandFolders: (teamId: string, userId: string) => useQuery({
      queryKey: ["demand-folders", teamId, "all", userId], queryFn: () => state.loadProjects(),
    }),
    useCreateFolder: () => ({ mutate: vi.fn() }),
    useUpdateFolder: () => ({ mutate: vi.fn() }),
    useDeleteFolder: () => ({ mutate: vi.fn() }),
  };
});
vi.mock("@/hooks/useTeamPositions", async () => {
  const { useQuery } = await import("@tanstack/react-query");
  return { useTeamPerformances: (teamId: string) => useQuery({
    queryKey: ["team-performances", teamId], queryFn: () => state.loadPerformances(),
  }) };
});

import Projects from "./Projects";
import { AssignLegacyPerformanceDialog } from "@/components/finance/AssignLegacyPerformanceDialog";

const performance = { id: "perf-1", name: "Criação", color: "#123456" };
const project = {
  id: "project-1", name: "Website", color: "#123456", team_id: "team-1",
  created_by: "someone-else", created_at: "2026-01-01T00:00:00Z", performance_id: null,
  is_owner: false, shared_with: [],
};

beforeAll(() => {
  // Radix Select uses browser pointer/scroll APIs that jsdom doesn't implement.
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
  HTMLElement.prototype.scrollIntoView = () => {};
});

let client: QueryClient;
beforeEach(() => {
  vi.resetAllMocks();
  state.teamId = "team-1";
  state.userId = "user-1";
  state.access = { full: false, permissions: ["projects.edit"] };
  state.accessError = false;
  state.loadProjects.mockResolvedValue([{ ...project }]);
  state.loadPerformances.mockResolvedValue([performance]);
  state.rpc.mockResolvedValue({ error: null });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(() => { cleanup(); client.clear(); });

function setup() {
  return render(<QueryClientProvider client={client}><Projects /></QueryClientProvider>);
}

async function openAssignment() {
  fireEvent.click(await screen.findByRole("button", { name: "Definir performance" }));
  return screen.getByRole("dialog");
}

async function selectPerformance() {
  const dialog = screen.getByRole("dialog");
  await waitFor(() => expect(within(dialog).getByRole("combobox")).toBeEnabled());
  fireEvent.keyDown(within(dialog).getByRole("combobox"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "Criação" }));
  return within(dialog).getByRole("button", { name: "Definir performance" });
}

describe("definir performance no card de Projetos", () => {
  it("abre sem navegar e salva sem acesso financeiro ou propriedade do projeto", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    setup();
    const dialog = await openAssignment();
    expect(state.navigate).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/podem trocar a performance depois/)).toBeInTheDocument();
    state.rpc.mockImplementationOnce(async () => {
      state.loadProjects.mockResolvedValue([{ ...project, performance_id: performance.id }]);
      return { error: null };
    });
    fireEvent.click(await selectPerformance());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(state.rpc).toHaveBeenCalledExactlyOnceWith("set_project_performance_once", {
      _project_id: project.id, _performance_id: performance.id,
    });
    expect(await screen.findByText("Criação")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Definir performance" })).not.toBeInTheDocument();
    for (const key of ["demand-folders", "performance-finance", "executive-summary"]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
    }
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it.each(["view", "finance-only", "access-error"])("não oferece associação com acesso %s", async (kind) => {
    if (kind === "access-error") state.accessError = true;
    else state.access.permissions = kind === "finance-only" ? ["finance.view_team"] : ["projects.view"];
    // Ser criador do projeto, por si só, não concede projects.edit.
    state.loadProjects.mockResolvedValue([{ ...project, is_owner: true, created_by: state.userId }]);
    setup();
    await screen.findByText("Website");
    expect(screen.queryByRole("button", { name: "Definir performance" })).not.toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("não oferece associação se o ID já existe, mesmo antes de carregar o nome", async () => {
    state.loadProjects.mockResolvedValue([{ ...project, performance_id: "existing" }]);
    state.loadPerformances.mockReturnValue(new Promise(() => {}));
    setup();
    await screen.findByText("Website");
    expect(screen.queryByRole("button", { name: "Definir performance" })).not.toBeInTheDocument();
  });

  it("cancelar não grava e reabrir exige uma nova seleção", async () => {
    setup();
    const dialog = await openAssignment();
    await selectPerformance();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(state.rpc).not.toHaveBeenCalled();
    const reopened = await openAssignment();
    expect(within(reopened).getByRole("button", { name: "Definir performance" })).toBeDisabled();
  });

  it("distingue carregamento de uma lista vazia", async () => {
    state.loadPerformances.mockReturnValue(new Promise(() => {}));
    setup();
    const dialog = await openAssignment();
    expect(within(dialog).getByRole("status")).toHaveTextContent("Carregando performances");
    expect(within(dialog).getByRole("combobox")).toBeDisabled();
    expect(within(dialog).queryByText(/ainda não tem performances/)).not.toBeInTheDocument();
  });

  it("oferece nova tentativa após falha de busca", async () => {
    state.loadPerformances.mockRejectedValue(new Error("offline"));
    setup();
    const dialog = await openAssignment();
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Não foi possível carregar");
    expect(within(dialog).queryByText(/ainda não tem performances/)).not.toBeInTheDocument();
    state.loadPerformances.mockResolvedValue([performance]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Tentar novamente" }));
    await selectPerformance();
    expect(within(dialog).getByRole("button", { name: "Definir performance" })).toBeEnabled();
  });

  it("orienta cadastrar performances quando a equipe não tem nenhuma", async () => {
    state.loadPerformances.mockResolvedValue([]);
    setup();
    const dialog = await openAssignment();
    expect(await within(dialog).findByText(/Crie em Equipe › Performances/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Definir performance" })).toBeDisabled();
  });

  it.each(["FORBIDDEN", "INVALID_PERFORMANCE", "PERFORMANCE_ALREADY_SET", "network"])("mantém o diálogo utilizável após %s", async (error) => {
    state.rpc.mockImplementationOnce(async () => {
      if (error === "network") throw new Error("offline");
      return { error: { message: error } };
    });
    setup();
    const dialog = await openAssignment();
    fireEvent.click(await selectPerformance());
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" })));
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Definir performance" })).toBeEnabled();
    expect(state.navigate).not.toHaveBeenCalled();
    if (error === "network") {
      fireEvent.click(within(dialog).getByRole("button", { name: "Definir performance" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(state.rpc).toHaveBeenCalledTimes(2);
    }
  });

  it("bloqueia duplo envio, cancelamento e Escape durante o salvamento", async () => {
    let resolveSave!: (value: { error: null }) => void;
    state.rpc.mockReturnValue(new Promise((resolve) => { resolveSave = resolve; }));
    setup();
    const dialog = await openAssignment();
    const save = await selectPerformance();
    fireEvent.click(save);
    fireEvent.click(save);
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: "Cancelar" })).toBeDisabled();
    expect(within(dialog).getByRole("combobox")).toBeDisabled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    resolveSave({ error: null });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it.each(["team", "user"])("fecha e limpa seleção ao trocar %s", async (scope) => {
    const view = setup();
    await openAssignment();
    await selectPerformance();
    if (scope === "team") state.teamId = "team-2";
    else state.userId = "user-2";
    view.rerender(<QueryClientProvider client={client}><Projects /></QueryClientProvider>);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    state.teamId = "team-1";
    state.userId = "user-1";
    view.rerender(<QueryClientProvider client={client}><Projects /></QueryClientProvider>);
    const dialog = await openAssignment();
    expect(within(dialog).getByRole("button", { name: "Definir performance" })).toBeDisabled();
  });

  it("uma resposta antiga não fecha o diálogo de outro projeto", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    let resolveSave!: (value: { error: null }) => void;
    state.rpc.mockReturnValue(new Promise((resolve) => { resolveSave = resolve; }));
    const onOpenChange = vi.fn();
    const renderDialog = (id: string) => (
      <QueryClientProvider client={client}>
        <AssignLegacyPerformanceDialog project={{ project_id: id, name: id }} perfs={[performance]} onOpenChange={onOpenChange} />
      </QueryClientProvider>
    );
    const view = render(renderDialog("old"));
    fireEvent.click(await selectPerformance());
    view.rerender(renderDialog("new"));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Definir performance" })).toBeDisabled();
    resolveSave({ error: null });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["demand-folders"] }));
    expect(screen.getByRole("dialog")).toHaveTextContent("new");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(state.toast).not.toHaveBeenCalled();
  });
});
