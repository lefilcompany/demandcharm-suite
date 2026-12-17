import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), map: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { BoardProjectMapDialog } from "./BoardProjectMapDialog";

const b = (id: string, name: string, projects: { id: string; name: string }[] = [], extra = {}) => ({
  id, name, demands: 5, entries: 2, first_entry: "2026-03-02T12:00:00Z", last_entry: null, hours: 4, pending_hours: 0, undistributed_demands: 0, projects, ...extra,
});
const p = (id: string, name: string, client: string | null, boards: { id: string; name: string }[], can_manage: boolean) => ({
  id, name, status: "active", finance_enabled: true, can_manage, client, added_demands: 0, hours: 0, boards,
});
const map = (canManage: boolean) => ({
  boards: [
    b("b-ofb", "CLIENTE: Oficina Brennand"), b("b-paiva", "CLIENTE: Paiva"),
    b("b-rdf", "CLIENTE: COMUNIDADE - RDF", [{ id: "rdf", name: "RDF - AÇÕES" }, { id: "cal", name: "CALENDÁRIO 2027" }], { undistributed_demands: 4, pending_hours: 1 }),
    b("b-morada", "CLIENTE: Morada da Paz", [{ id: "morada", name: "MORADA" }]),
  ],
  projects: [
    p("ofb", "OFB - TRAFEGO PAGO", "OFB - INSTITUTO OFICINA CERAMICA FRANCISCO BRENNAND", [], canManage),
    p("rdf", "RDF - AÇÕES", "RDF", [{ id: "b-rdf", name: "CLIENTE: COMUNIDADE - RDF" }], canManage),
    p("cal", "CALENDÁRIO 2027", "RDF", [{ id: "b-rdf", name: "CLIENTE: COMUNIDADE - RDF" }], canManage),
    p("morada", "MORADA", "MORADA DA PAZ", [{ id: "b-morada", name: "CLIENTE: Morada da Paz" }], canManage),
  ],
  hours: { registered: 16, in_projects: 7, pending: 1, unlinked: 8 },
});
const open = (canManage = true) => {
  mocks.map = map(canManage);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BoardProjectMapDialog teamId="t" open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
};

describe("mapa de quadros e projetos", () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.rpc.mockImplementation(async (fn: string) => (fn === "get_team_board_project_map" ? { data: mocks.map, error: null } : { data: null, error: null }));
  });

  it("identifica projetos sem quadro e quadros sem projeto, e as horas fecham sem duplicidade", async () => {
    open();
    expect(await screen.findByRole("tab", { name: "Sem quadro 1" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Com quadro compartilhado 2" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Em ordem 1" })).toBeInTheDocument();
    expect(screen.getByLabelText("Conferência das horas")).toHaveTextContent("Nenhuma hora é contada duas vezes");
    fireEvent.click(screen.getByRole("tab", { name: "Por quadro" }));
    expect(screen.getByRole("tab", { name: "Sem projeto 2" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Em vários projetos 1" })).toBeInTheDocument();
  });

  it("sugere o quadro do cliente e só vincula depois da confirmação", async () => {
    open();
    fireEvent.click(await screen.findByRole("tab", { name: "Sem quadro 1" }));
    const row = within(screen.getByRole("list", { name: "Projetos e seus quadros" })).getByRole("listitem");
    expect(row).toHaveTextContent("Sugestão: CLIENTE: Oficina Brennand");
    fireEvent.click(within(row).getByRole("button", { name: "Vincular CLIENTE: Oficina Brennand a OFB - TRAFEGO PAGO" }));
    expect(mocks.rpc.mock.calls.some(([fn]) => fn === "link_project_board")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar vínculo" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("link_project_board", { _project_id: "ofb", _board_id: "b-ofb" }));
  });

  it("quem só consulta vê o mapa sem botões de vincular", async () => {
    open(false);
    fireEvent.click(await screen.findByRole("tab", { name: "Sem quadro 1" }));
    expect(screen.getByText(/Sugestão: CLIENTE: Oficina Brennand/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Vincular/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Somente consulta/)).toBeInTheDocument();
  });
});
