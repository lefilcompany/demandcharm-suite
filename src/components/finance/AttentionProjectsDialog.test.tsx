import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
const access = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/hooks/useProjectFinance", () => ({ useCanManageFinance: () => ({ data: access.allowed }) }));
vi.mock("./ProjectRevenue", () => ({ ProjectRevenue: ({ projectId, canManage }: { projectId: string; canManage: boolean }) => <div>{projectId} · {canManage ? "editor permitido" : "somente consulta"}</div> }));
import { AttentionProjectsDialog } from "./AttentionProjectsDialog";
afterEach(() => { cleanup(); access.allowed = true; });
const setup = () => render(<MemoryRouter><AttentionProjectsDialog teamId="team" projects={[{ id: "a", name: "Projeto A" }, { id: "b", name: "Projeto B", financeOff: true }]} /></MemoryRouter>);
it("abre a lista e usa o faturamento do projeto escolhido sem navegar", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Ver projetos" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Projeto A");
  fireEvent.click(screen.getByRole("button", { name: "Abrir faturamento de Projeto A" }));
  expect(screen.getByText("a · editor permitido")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Voltar aos projetos" }));
  expect(screen.getByRole("button", { name: "Abrir faturamento de Projeto B" })).toBeInTheDocument();
});
it("mantém consulta sem permissão e não liga o controle financeiro", () => {
  access.allowed = false;
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Ver projetos" }));
  fireEvent.click(screen.getByRole("button", { name: "Abrir faturamento de Projeto B" }));
  expect(screen.getByText("b · somente consulta")).toBeInTheDocument();
  expect(screen.getByText(/Conferir ou editar os contratos não liga/)).toBeInTheDocument();
});