import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientImportDialog } from "./ClientImportDialog";

const mock = vi.hoisted(() => ({ invoke: vi.fn(), insert: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mock.toast }) }));
vi.mock("@/lib/finance/clientImportFile", () => ({ readClientFile: async () => ({ text: "conteúdo" }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mock.invoke }, from: () => ({ insert: mock.insert }) } }));

const file = new File(["x"], "clientes.csv");
const existing = [{ name: "Clínica Vida", document: "12.345.678/0001-90" }];
const found = [
  { name: "Mercado Bom", document: "98.765.432/0001-10", segment: "Varejo", contract_kind: "fee_mensal", note: null },
  { name: "Clínica Vida", document: "12345678000190", segment: "Saúde", contract_kind: null, note: null },
];
const mount = (props: Partial<Parameters<typeof ClientImportDialog>[0]> = {}) => {
  const onImported = vi.fn(), onClose = vi.fn();
  render(<ClientImportDialog teamId="team" file={file} existing={existing} segments={["Varejo"]} onClose={onClose} onImported={onImported} {...props} />);
  return { onImported, onClose };
};

describe("revisão da importação de clientes", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    mock.invoke.mockReset().mockResolvedValue({ data: { clients: found }, error: null });
    mock.insert.mockReset().mockResolvedValue({ error: null });
    mock.toast.mockReset();
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("não cadastra nada até a pessoa confirmar e grava só o que foi revisado", async () => {
    const { onImported } = mount();
    const name = await screen.findByLabelText("Nome de Mercado Bom");
    expect(mock.invoke).toHaveBeenCalledWith("extract-clients-from-document", { body: { team_id: "team", file_name: "clientes.csv", text: "conteúdo" } });
    expect(mock.insert).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Cadastrar Clínica Vida")).toBeDisabled();
    fireEvent.change(name, { target: { value: "Mercado Bom LTDA" } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar 1 cliente" }));
    await waitFor(() => expect(onImported).toHaveBeenCalled());
    expect(mock.insert).toHaveBeenCalledWith([
      { team_id: "team", name: "Mercado Bom LTDA", document: "98.765.432/0001-10", segment: "Varejo", contract_kind: "fee_mensal", note: null, is_active: true },
    ]);
  });

  it("desmarcar tudo impede o cadastro", async () => {
    mount();
    fireEvent.click(await screen.findByLabelText("Cadastrar Mercado Bom"));
    expect(screen.getByRole("button", { name: "Cadastrar 0 clientes" })).toBeDisabled();
    expect(mock.insert).not.toHaveBeenCalled();
  });

  it("mostra o erro da leitura e permite tentar de novo, sem cadastrar", async () => {
    mock.invoke.mockResolvedValueOnce({ data: { error: "Sem permissão para cadastrar clientes" }, error: null });
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("Sem permissão para cadastrar clientes");
    fireEvent.click(screen.getByRole("button", { name: "Ler de novo" }));
    expect(await screen.findByLabelText("Nome de Mercado Bom")).toBeInTheDocument();
    expect(mock.insert).not.toHaveBeenCalled();
  });

  it("falha ao gravar mantém a revisão aberta", async () => {
    mock.insert.mockResolvedValue({ error: { code: "23505" } });
    const { onImported } = mount();
    await screen.findByLabelText("Nome de Mercado Bom");
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar 1 cliente" }));
    await waitFor(() => expect(mock.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Nenhum cliente foi cadastrado" })));
    expect(onImported).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Nome de Mercado Bom")).toBeInTheDocument();
  });
});
