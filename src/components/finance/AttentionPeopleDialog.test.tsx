import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), detail: true, edit: true }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "viewer" } }) }));
vi.mock("@/hooks/useFinance", () => ({ useFinanceAccess: () => ({ can: (p: string) => p === "finance.view_employee_costs" ? mocks.detail : mocks.edit, refetch: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("./PersonCostEditor", () => ({ PersonCostEditor: ({ userId, canEdit }: { userId: string; canEdit: boolean }) => <div>{userId} · {canEdit ? "editor" : "consulta"}</div> }));
import { AttentionPeopleDialog } from "./AttentionPeopleDialog";
afterEach(() => { cleanup(); mocks.rpc.mockReset(); mocks.detail = true; mocks.edit = true; });
const months = ["2026-01-01", "2026-02-01"].map((competence) => ({ project_id: "p", project_name: "Projeto A", competence, people_without_cost: 1 }));
function setup() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AttentionPeopleDialog teamId="team" months={months} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Abrir Pessoas" }));
}
const report = () => ({ data: { can_see_people: true, people: [
  { user_id: "ana", name: "Ana", kind: "internal", hours: 0, actual_hours: 0, share: 0.5, hourly_cost: null },
  { user_id: "external", name: "Cliente externo", kind: "client_external", share: null, hourly_cost: null },
  { user_id: "costed", name: "Pessoa configurada", kind: "internal", share: 1, hourly_cost: 30 },
] }, error: null });
it("lista a pessoa alocada sem horas, uma vez só, e abre seu editor sem sair do modal", async () => {
  mocks.rpc.mockResolvedValue(report()); setup();
  expect(await screen.findByRole("button", { name: "Abrir custo de Ana" })).toBeInTheDocument();
  expect(within(screen.getByRole("dialog")).getAllByRole("listitem")).toHaveLength(1);
  expect(mocks.rpc).toHaveBeenCalledWith("get_project_hours_costs", { _project_id: "p", _competence: "2026-01-01" });
  expect(mocks.rpc).toHaveBeenCalledWith("get_project_hours_costs", { _project_id: "p", _competence: "2026-02-01" });
  expect(screen.queryByText("Cliente externo")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Abrir custo de Ana" }));
  expect(screen.getByText("ana · editor")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Voltar às pessoas" }));
  expect(screen.getByRole("button", { name: "Abrir custo de Ana" })).toBeInTheDocument();
});
it("preserva consulta sem permissão de edição", async () => {
  mocks.edit = false; mocks.rpc.mockResolvedValue(report()); setup();
  fireEvent.click(await screen.findByRole("button", { name: "Abrir custo de Ana" }));
  expect(screen.getByText("ana · consulta")).toBeInTheDocument();
});
it("não consulta nem revela pessoas sem permissão individual", async () => {
  mocks.detail = false; setup();
  expect(await screen.findByText(/Você não tem permissão para consultar os custos individuais/)).toBeInTheDocument();
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("falha de consulta mostra tentar novamente, não uma lista vazia", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: new Error("Falha") }); setup();
  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível consultar");
  expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
  expect(screen.queryByText(/Nenhuma pessoa com custo pendente/)).not.toBeInTheDocument();
});