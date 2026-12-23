import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const state = vi.hoisted(() => ({ rows: [] as unknown[], listError: null as unknown, rpc: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const q: any = { select: () => q, order: () => q, then: (ok: any) => Promise.resolve({ data: state.rows, error: state.listError }).then(ok) };
      return q;
    },
    rpc: (...args: unknown[]) => state.rpc(...args),
  },
}));
vi.mock("@/components/SEOHead", () => ({ SEOHead: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import AdminIntegrationKeys from "./AdminIntegrationKeys";

const row = (over = {}) => ({ id: "k1", name: "Sistema de pedidos", key_prefix: "sk_int_abcde", is_active: true, expires_at: null, last_used_at: null, created_at: "2026-12-23T12:00:00Z", revoked_at: null, ...over });

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><AdminIntegrationKeys /></MemoryRouter></QueryClientProvider>);
}

describe("Chaves de integração", () => {
  beforeEach(() => { state.rows = []; state.listError = null; state.rpc.mockReset(); });

  it("mostra a chave uma única vez após criar", async () => {
    state.rpc.mockResolvedValue({ data: "sk_int_segredo", error: null });
    renderPage();
    await screen.findByText("Nenhuma chave criada ainda.");
    expect(screen.getByRole("button", { name: "Criar chave" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Nome da chave"), { target: { value: "  Sistema de pedidos " } });
    fireEvent.click(screen.getByRole("button", { name: "Criar chave" }));
    expect(await screen.findByLabelText("Chave criada")).toHaveValue("sk_int_segredo");
    expect(state.rpc).toHaveBeenCalledWith("create_platform_api_key", { _name: "Sistema de pedidos" });
    fireEvent.click(screen.getByRole("button", { name: "Já copiei" }));
    expect(screen.queryByLabelText("Chave criada")).toBeNull();
  });

  it("revoga só depois da confirmação e não oferece revogar chave já revogada", async () => {
    state.rows = [row(), row({ id: "k2", name: "Antiga", is_active: false, revoked_at: "2026-12-22T12:00:00Z" })];
    state.rpc.mockResolvedValue({ data: null, error: null });
    renderPage();
    await screen.findByText("Sistema de pedidos");
    expect(screen.queryByRole("button", { name: "Revogar Antiga" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Revogar Sistema de pedidos" }));
    expect(state.rpc).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Revogar chave" }));
    await waitFor(() => expect(state.rpc).toHaveBeenCalledWith("revoke_platform_api_key", { _id: "k1" }));
  });

  it("falha ao carregar mostra erro com nova tentativa, nunca lista vazia", async () => {
    state.listError = { message: "boom" };
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar as chaves.");
    expect(screen.queryByText("Nenhuma chave criada ainda.")).toBeNull();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
  });
});
