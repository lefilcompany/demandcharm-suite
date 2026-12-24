import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientsManager } from "./ClientsManager";
const mock = vi.hoisted(() => ({ insert: vi.fn(), update: vi.fn(), clients: [] as unknown[] }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "user" } }) }));
vi.mock("@/hooks/useFinanceClients", () => ({ useFinanceClients: () => ({ data: mock.clients }), CONTRACT_KIND_LABEL: { sazonal: "Sazonal", fee_mensal: "Fee mensal" } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({
  select: () => ({ eq: () => ({ order: async () => ({ data: [], error: null }) }) }),
  insert: mock.insert,
  update: (row: unknown) => { mock.update(row); return { eq: () => ({ eq: async () => ({ error: null }) }) }; },
}) } }));
const client = () => new QueryClient({defaultOptions:{queries:{retry:false}}});
const mount = (canEdit = true, qc = client()) => render(<MemoryRouter><QueryClientProvider client={qc}><ClientsManager teamId="team" canEdit={canEdit} /></QueryClientProvider></MemoryRouter>);
describe("segmento no cadastro do cliente", () => {
  beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); mock.clients=[]; mock.insert.mockReset().mockResolvedValue({error:null}); mock.update.mockReset(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it("salva o segmento informado ao criar", async () => {
    const qc = client(); const invalidate = vi.spyOn(qc, "invalidateQueries");
    mount(true, qc); fireEvent.click(await screen.findByRole("button", {name:"Novo cliente"}));
    fireEvent.change(screen.getByLabelText("Nome do cliente"), {target:{value:"Loja teste"}});
    fireEvent.change(screen.getByLabelText("Segmento do cliente"), {target:{value:" Varejo "}});
    fireEvent.click(screen.getByRole("button", {name:"Salvar"}));
    await waitFor(() => expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({ name:"Loja teste", segment:"Varejo", team_id:"team" })));
    expect(invalidate).toHaveBeenCalledWith({queryKey:["project-client-options", "team"]});
    expect(invalidate).toHaveBeenCalledWith({queryKey:["team-projects-setup", "team"]});
  });
  it("pré-preenche o segmento e permite removê-lo na edição", async () => {
    mock.clients=[{id:"c",name:"Clínica",note:null,document:null,segment:"Saúde",is_active:true,contract_kind:null}];
    mount(); fireEvent.click(await screen.findByRole("button", {name:"Editar Clínica"}));
    expect(screen.getByLabelText("Segmento do cliente")).toHaveValue("Saúde");
    fireEvent.change(screen.getByLabelText("Segmento do cliente"), {target:{value:""}});
    fireEvent.click(screen.getByRole("button", {name:"Salvar"}));
    await waitFor(() => expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({segment:null})));
  });
  it("não oferece cadastro sem permissão de edição", async () => {
    mount(false); await screen.findByText("Clientes");
    expect(screen.queryByRole("button",{name:"Novo cliente"})).not.toBeInTheDocument();
    expect(mock.insert).not.toHaveBeenCalled();
  });
});
