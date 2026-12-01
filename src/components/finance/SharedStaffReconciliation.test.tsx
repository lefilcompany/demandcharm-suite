import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));

import { SharedStaffReconciliation } from "./SharedStaffReconciliation";

const rows = Array.from({ length: 25 }, (_, i) => ({
  competence: "2026-01-01",
  user_id: `u${i + 1}`,
  name: `Pessoa ${String(i + 1).padStart(3, "0")}`,
  monthly_cost: 6000,
  projects: [
    { project_id: "a", name: "Projeto A", share: 0.5, dedicated: false, planned_hours: 80, actual_hours: 60 },
    { project_id: "b", name: "Projeto B", share: 0.5, dedicated: false, planned_hours: 40, actual_hours: 20 },
  ],
}));

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SharedStaffReconciliation teamId="t1" from="2026-01" to="2026-12" />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  rpc.mockReset();
});

describe("paginação da reconciliação", () => {
  it("abre com 10 linhas e a barra dizendo 1–10 de 25, página 1 de 3", async () => {
    rpc.mockResolvedValue({ data: rows, error: null });
    setup();
    await waitFor(() => expect(screen.getByText(/^Pessoa 001$/)).toBeInTheDocument());
    expect(screen.getByText("Mostrando 1–10 de 25")).toBeInTheDocument();
    expect(screen.getByText("Página 1 de 3")).toBeInTheDocument();
    expect(screen.queryByText(/^Pessoa 011$/)).not.toBeInTheDocument();
  });

  it("avança para a próxima página e troca as linhas mostradas", async () => {
    rpc.mockResolvedValue({ data: rows, error: null });
    setup();
    await waitFor(() => expect(screen.getByText(/^Pessoa 001$/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Próxima página" }));
    await waitFor(() => expect(screen.getByText(/^Pessoa 011$/)).toBeInTheDocument());
    expect(screen.queryByText(/^Pessoa 001$/)).not.toBeInTheDocument();
    expect(screen.getByText("Página 2 de 3")).toBeInTheDocument();
  });

  it("não mostra a barra quando tudo cabe em uma página", async () => {
    rpc.mockResolvedValue({ data: rows.slice(0, 5), error: null });
    setup();
    await waitFor(() => expect(screen.getByText(/^Pessoa 001$/)).toBeInTheDocument());
    expect(screen.queryByText(/Página \d de \d/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Itens por página/)).not.toBeInTheDocument();
  });
});
