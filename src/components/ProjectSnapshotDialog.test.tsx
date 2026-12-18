import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectSnapshotDialog } from "./ProjectSnapshotDialog";

const mocks = vi.hoisted(() => ({ canExport: true, rpc: vi.fn(), pdf: vi.fn() }));
vi.mock("@/hooks/useFinance", () => ({ useFinanceAccess: () => ({ canAny: () => mocks.canExport }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "test-user" } }) }));
vi.mock("@/hooks/useBoardsColumns", () => ({ useBoardsColumns: () => ({ data: {} }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc, from: vi.fn() } }));
vi.mock("@/lib/projectSnapshotPdf", () => ({ generateProjectSnapshotPDF: mocks.pdf }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function open() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ProjectSnapshotDialog projectId="test-project" teamId="test-team" projectName="Teste" authorName="Autor" filteredDemands={[]} allDemands={[]} hasActiveFilters={false} />
  </QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Baixar resumo" }));
}
afterEach(cleanup);
beforeEach(() => { mocks.canExport = true; vi.clearAllMocks(); });
describe("Escolha dos resumos do projeto", () => {
  it("não consulta financeiro quando apenas demandas estão selecionadas", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    expect(mocks.pdf).toHaveBeenCalledOnce();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("não permite baixar sem selecionar um resumo", () => {
    open();
    fireEvent.click(screen.getByRole("checkbox", { name: "Resumo das demandas" }));
    expect(screen.getByRole("button", { name: "PDF" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Planilha" })).toBeDisabled();
  });
  it("não permite selecionar nem consulta financeiro sem permissão de exportação", () => {
    mocks.canExport = false;
    open();
    expect(screen.getByRole("checkbox", { name: "Resumo financeiro" })).toBeDisabled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
