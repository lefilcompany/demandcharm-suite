import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { PerformanceCostsPanel } from "./PerformanceCostsPanel";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), costs: [] as any[], toast: vi.fn() }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "user" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@/hooks/useFinance", () => ({ useFinanceMutation: (mutationFn: () => Promise<unknown>) => useMutation({ mutationFn }) }));
vi.mock("@/hooks/useTeamPositions", () => ({ useTeamPerformances: () => ({ data: [
  { id: "community", name: "Comunidade" }, { id: "content", name: "Conteúdo" },
], isLoading: false, isError: false, refetch: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  rpc: mocks.rpc,
  from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: mocks.costs, error: null }) }) }) }),
} }));

function open(canEdit = true) {
  return render(<MemoryRouter initialEntries={["/app/finance?aba=manage&custos=performance&mesPerformance=2026-12"]}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PerformanceCostsPanel teamId="team" canEdit={canEdit} />
    </QueryClientProvider>
  </MemoryRouter>);
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.clearAllMocks();
  mocks.costs = [];
  mocks.rpc.mockImplementation(async (name: string) => name === "get_performance_cost_share"
    ? { data: { configured: false, total: 0, distributed: 0, unallocated: 0, projects: [], performances: [], details: [] }, error: null }
    : { data: "cost", error: null });
});

describe("cadastro de custos por performance", () => {
  it("exige pelo menos uma performance antes de salvar", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Novo custo" }));
    fireEvent.change(screen.getByLabelText("Nome do custo"), { target: { value: "Licenças" } });
    fireEvent.change(screen.getByLabelText("Valor mensal"), { target: { value: "120000" } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar custo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Selecione pelo menos uma performance");
    expect(mocks.rpc.mock.calls.some(([name]) => name === "finance_save_performance_cost_recurrence")).toBe(false);
  });

  it("salva valor, mês inicial e performances escolhidas", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Novo custo" }));
    fireEvent.change(screen.getByLabelText("Nome do custo"), { target: { value: "Licenças" } });
    fireEvent.change(screen.getByLabelText("Valor mensal"), { target: { value: "120000" } });
    fireEvent.click(screen.getByLabelText("Comunidade"));
    fireEvent.click(screen.getByLabelText("Conteúdo"));
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar custo" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("finance_save_performance_cost_recurrence", {
      _cost_id: null, _team_id: "team", _name: "Licenças", _monthly_amount: 1200,
      _valid_from: "2026-12-01", _performance_ids: ["community", "content"], _recurring: true,
    }));
  });

  it("desliga a recorrência e salva cobrança somente no mês de início", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Novo custo" }));
    fireEvent.change(screen.getByLabelText("Nome do custo"), { target: { value: "Serviço único" } });
    fireEvent.click(screen.getByRole("switch", { name: "Custo recorrente" }));
    fireEvent.change(screen.getByLabelText("Valor único"), { target: { value: "120000" } });
    fireEvent.click(screen.getByLabelText("Comunidade"));
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar custo" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("finance_save_performance_cost_recurrence", expect.objectContaining({
      _monthly_amount: 1200, _valid_from: "2026-12-01", _recurring: false,
    })));
  });

  it("abre a edição com a recorrência já salva desligada", async () => {
    mocks.costs = [{ id: "cost", name: "Serviço único", valid_to: null, updated_at: "2026-12-01", versions: [
      { id: "version", monthly_amount: 1000, valid_from: "2026-12-01", recurring: false, targets: [{ performance_id: "community" }] },
    ] }];
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Alterar" }));
    expect(screen.getByRole("switch", { name: "Custo recorrente" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Salvar nova vigência" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("finance_save_performance_cost_recurrence", expect.objectContaining({ _recurring: false })));
  });

  it("cria uma nova vigência e permite encerrar um custo existente", async () => {
    mocks.costs = [{ id: "cost", name: "Licenças", valid_to: null, updated_at: "2026-12-01", versions: [
      { id: "version", monthly_amount: 1000, valid_from: "2026-01-01", targets: [{ performance_id: "community" }] },
    ] }];
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Alterar" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar nova vigência" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("finance_save_performance_cost_recurrence", expect.objectContaining({ _cost_id: "cost", _valid_from: "2026-12-01", _performance_ids: ["community"] })));
    fireEvent.click(screen.getByRole("button", { name: "Encerrar" }));
    fireEvent.click(screen.getByRole("button", { name: "Encerrar custo" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("finance_end_performance_cost", { _cost_id: "cost", _end_from: "2026-12-01" }));
  });

  it("exclui somente um custo encerrado e somente após a confirmação", async () => {
    mocks.costs = [
      { id: "active", name: "Serviço ativo", valid_to: null, updated_at: "2026-12-01", versions: [
        { id: "active-version", monthly_amount: 1000, valid_from: "2026-01-01", targets: [{ performance_id: "community" }] },
      ] },
      { id: "ended", name: "Serviço encerrado", valid_to: "2026-11-01", updated_at: "2026-12-01", versions: [
        { id: "ended-version", monthly_amount: 1000, valid_from: "2026-01-01", targets: [{ performance_id: "community" }] },
      ] },
    ];
    open();
    await screen.findByText("Serviço encerrado");
    expect(screen.queryByRole("button", { name: "Excluir Serviço ativo" })).not.toBeInTheDocument();
    expect(mocks.rpc.mock.calls.some(([name]) => name === "finance_delete_ended_performance_cost")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Excluir Serviço encerrado" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("meses fechados não mudam");
    expect(mocks.rpc.mock.calls.some(([name]) => name === "finance_delete_ended_performance_cost")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Excluir custo" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("finance_delete_ended_performance_cost", { _cost_id: "ended" }));
  });

  it("não oferece excluir um custo encerrado para quem só consulta", async () => {
    mocks.costs = [{ id: "ended", name: "Serviço encerrado", valid_to: "2026-11-01", updated_at: "2026-12-01", versions: [] }];
    open(false);
    await screen.findByText("Serviço encerrado");
    expect(screen.queryByRole("button", { name: "Excluir Serviço encerrado" })).not.toBeInTheDocument();
  });

  it("não oferece escrita para quem só consulta", async () => {
    open(false);
    await screen.findByText("Nenhum custo por performance cadastrado");
    expect(screen.queryByRole("button", { name: "Novo custo" })).not.toBeInTheDocument();
  });
});
