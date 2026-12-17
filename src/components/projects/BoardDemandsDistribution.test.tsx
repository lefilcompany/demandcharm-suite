import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), info: null as any }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { BoardDemandsDistribution } from "./BoardDemandsDistribution";

const demand = (id: string, title: string, project_ids: string[], extra: Record<string, unknown> = {}) => ({
  id, number: null, title, created_at: "2026-06-16T18:00:00Z", service: null, stage: "A iniciar", parent_id: null, hours: 0, project_ids, ...extra,
});
const info = (canManage: boolean) => ({
  can_manage: canManage, board: { id: "b", name: "CLIENTE: RDF" },
  projects: [{ id: "cal", name: "Calendário 2027", can_manage: canManage }, { id: "rdf", name: "RDF", can_manage: canManage }],
  demands: [
    demand("d1", "Reunião RDF", ["cal"], { hours: 3 }), demand("d2", "Reunião RDF", ["cal"]),
    demand("d3", "Enquete", ["cal", "rdf"]), demand("d4", "Planilhas", []), demand("d5", "Post", ["rdf"]),
  ],
});
const open = (canManage = true) => {
  mocks.info = info(canManage);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BoardDemandsDistribution projectId="rdf" boardId="b" boardName="CLIENTE: RDF" open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
};

describe("distribuir demandas de um quadro compartilhado", () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.rpc.mockImplementation(async (fn: string) =>
      fn === "get_project_board_demands" ? { data: mocks.info, error: null } : { data: { changed: 2 }, error: null });
  });

  it("mostra todas as demandas do quadro e a contagem por situação soma o total", async () => {
    open();
    expect(await screen.findByRole("tab", { name: "Todas 5" })).toBeInTheDocument();
    for (const name of ["Neste projeto 1", "Em outro projeto 2", "Em dois projetos 1", "Sem projeto 1"]) expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Demandas do quadro" })).getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getAllByText("Reunião RDF")).toHaveLength(2);
  });

  it("só move depois da confirmação, enviando os identificadores das demandas ao projeto escolhido", async () => {
    open();
    await screen.findByRole("tab", { name: "Todas 5" });
    fireEvent.click(screen.getByRole("tab", { name: "Em outro projeto 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Selecionar todas do filtro (2)" }));
    fireEvent.click(screen.getByRole("button", { name: "Trazer para este projeto" }));
    expect(screen.getByText(/Mover 2 demanda\(s\) para/)).toHaveTextContent("3 h registradas");
    expect(mocks.rpc.mock.calls.some(([fn]) => fn === "move_board_demands_to_project")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("move_board_demands_to_project", { _demand_ids: ["d1", "d2"], _project_id: "rdf" }));
  });

  it("não deixa confirmar quando as demandas escolhidas já estão só no destino", async () => {
    open();
    await screen.findByRole("tab", { name: "Todas 5" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar Post" }));
    fireEvent.click(screen.getByRole("button", { name: "Trazer para este projeto" }));
    expect(screen.getByText(/Nada muda/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar" })).toBeDisabled();
  });

  it("quem só consulta vê a lista, sem seleção nem botões de mover", async () => {
    open(false);
    await screen.findByRole("tab", { name: "Todas 5" });
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Trazer para este projeto" })).not.toBeInTheDocument();
    expect(screen.getByText(/Só quem gerencia os quadros/)).toBeInTheDocument();
  });
});
