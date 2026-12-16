import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { TeamCostsPanel } from "./TeamCostsPanel";

const mocks = vi.hoisted(() => ({ upsert: vi.fn(), rpc: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "user" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@/hooks/useFinance", () => ({ useFinanceMutation: (mutationFn: (v: unknown) => Promise<unknown>) => useMutation({ mutationFn }) }));
vi.mock("./TeamCostsHistory", () => ({ TeamCostsHistory: ({ onEditMonth }: { onEditMonth?: (month: string) => void }) => onEditMonth ? <button onClick={() => onEditMonth("2026-02")}>Editar custos de fev/2026</button> : null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  rpc: mocks.rpc,
  from: () => ({ upsert: mocks.upsert, select: () => ({ eq: () => ({ order: async () => ({ data: [], error: null }) }) }) }),
} }));

function open(canEdit = true) {
  return render(<MemoryRouter initialEntries={["/app/finance?aba=manage&mesCustos=2026-01"]}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TeamCostsPanel teamId="team" canEdit={canEdit} />
    </QueryClientProvider>
  </MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: { fixa: 8800, operacional: 10000, administrativa: 14000, active_projects: 0, days_in_month: 31, projects: [], pro_bono: [], unallocated: {} }, error: null });
  mocks.upsert.mockResolvedValue({ error: null });
});

describe("edição de custos anteriores", () => {
  it("consulta e salva o custo no mês anterior escolhido, não no mês atual", async () => {
    open();
    await screen.findByLabelText("Mês dos custos");
    fireEvent.click(screen.getByRole("button", { name: "Editar custos de fev/2026" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("get_team_cost_share", { _team_id: "team", _competence: "2026-02-01" }));
    fireEvent.click(await screen.findByRole("button", { name: "Editar Custo fixo" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ valid_from: "2026-02-01", monthly_amount: 8800, cost_type: "fixa", team_id: "team" }), { onConflict: "team_id,cost_type,valid_from" }));
  });

  it("descarta a edição pendente ao trocar o mês", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Editar Custo fixo" }));
    fireEvent.change(screen.getByLabelText("Mês dos custos"), { target: { value: "2026-03" } });
    await screen.findByRole("button", { name: "Editar Custo fixo" });
    expect(screen.queryByRole("button", { name: "Salvar" })).not.toBeInTheDocument();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("não oferece edição para quem só consulta", async () => {
    open(false);
    await screen.findByLabelText("Mês dos custos");
    expect(screen.queryByRole("button", { name: "Editar Custo fixo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar custos de fev/2026" })).not.toBeInTheDocument();
  });

  it("exibe a recusa de mês fechado sem anunciar sucesso", async () => {
    mocks.upsert.mockResolvedValue({ error: { message: "PERIOD_CLOSED" } });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Editar Custo fixo" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ title: "Mês fechado: crie a nova vigência a partir de um mês aberto.", variant: "destructive" }));
    expect(screen.getByRole("button", { name: "Salvar" })).toBeInTheDocument();
  });
});