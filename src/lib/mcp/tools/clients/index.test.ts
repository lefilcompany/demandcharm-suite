import { beforeEach, describe, expect, it, vi } from "vitest";
import { sb } from "../../_shared/supabase";
import { fakeBackend, fakeCtx } from "../../test-support/fake-backend";
import { ADDRESS_COLS, CLIENT_FULL_COLS, CLIENT_SUMMARY_COLS, listClientsTool } from "./index";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/** Consulta de clientes por segmento e por cidade/endereço. Dados fictícios. */
const TEAM = "a0c00031-0000-4000-8000-0000000000a1";
const id = (n: number) => `a0c00031-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number, extra: Record<string, unknown> = {}) => ({
  id: id(n), name: `Cliente ${String(n).padStart(3, "0")}`, segment: "Varejo", address_city: "São Paulo", address_state: "SP", is_active: true, ...extra,
});
type Access = { structure?: boolean; viewer?: boolean; team?: boolean; fail?: string };
const use = (data: unknown[], access: Access = {}) => {
  const failure = { data: null, error: { code: "XX000", message: "falha simulada" } };
  const b = fakeBackend((t) => {
    if (access.fail === t) return failure;
    if (t === "teams") return { data: access.team === false ? null : { id: TEAM }, error: null };
    if (t === "rpc/can_read_finance_structure") return { data: access.structure ?? true, error: null };
    if (t === "rpc/has_finance_permission") return { data: access.viewer ?? false, error: null };
    if (t === "finance_clients") return { data, error: null, count: data.length };
    return undefined;
  });
  vi.mocked(sb).mockReturnValue(b.client);
  return b.calls;
};
const run = (input: Record<string, unknown> = {}) => (listClientsTool as any).handler({ team_id: TEAM, ...input }, fakeCtx);
const sc = (r: any) => r.structuredContent;
const on = (calls: Array<[string, ...unknown[]]>, op: string) => calls.filter(([c]) => c === `finance_clients.${op}`).map(([, ...a]) => a);
const read = (calls: Array<[string, ...unknown[]]>) => calls.some(([c]) => c === "from:finance_clients");

beforeEach(() => vi.clearAllMocks());

describe("list_clients — filtros", () => {
  it("sem filtro: clientes ativos da equipe, por nome, só com os campos curtos", async () => {
    const calls = use([row(1), row(2)]);
    const r = sc(await run());
    expect(on(calls, "select")[0][0]).toBe(CLIENT_SUMMARY_COLS);
    expect(on(calls, "eq")).toEqual([["team_id", TEAM], ["is_active", true]]);
    expect(on(calls, "order")[0]).toEqual(["name", expect.objectContaining({ ascending: true })]);
    expect(r).toMatchObject({ view: "summary", count: 2, has_more: false });
    expect(Object.keys(r.clients[0]).sort()).toEqual(CLIENT_SUMMARY_COLS.split(", ").sort());
  });

  it("segmento: igualdade sem diferenciar maiúsculas, aplicada no banco", async () => {
    const calls = use([row(1)]);
    const r = sc(await run({ segment: "  varejo " }));
    expect(on(calls, "or")).toContainEqual(['segment.imatch."^varejo$"']);
    expect(r.filters.segment).toBe("varejo");
  });

  it("sem segmento: compara com nulo; junto com segment é recusado sem leitura", async () => {
    const calls = use([]);
    await run({ without_segment: true });
    expect(on(calls, "is")).toEqual([["segment", null]]);
    const again = use([]);
    const r = sc(await run({ segment: "Saúde", without_segment: true }));
    expect(r.domain_code).toBe("VALIDATION");
    expect(again.length).toBe(0);
  });

  it("cidade e UF: igualdade; a UF é normalizada para maiúsculas", async () => {
    const calls = use([row(1)]);
    const r = sc(await run({ city: "São Paulo", state: "sp" }));
    expect(on(calls, "or")).toEqual([['address_city.imatch."^São Paulo$"'], ['address_state.imatch."^SP$"']]);
    expect(r.filters).toMatchObject({ city: "São Paulo", state: "SP" });
  });

  it("endereço: procura em rua, bairro, complemento e cidade", async () => {
    const calls = use([row(1)]);
    await run({ address: "Paulista" });
    const [filter] = on(calls, "or")[0] as [string];
    expect(filter.split(",").map((p) => p.split(".")[0])).toEqual([...ADDRESS_COLS]);
    expect(filter).toContain('address_street.imatch."Paulista"');
  });

  it("CEP: aceita máscara e prefixo; menos de 2 números é recusado sem leitura", async () => {
    const calls = use([row(1)]);
    const r = sc(await run({ postal_code: "01310-100" }));
    expect(on(calls, "like")).toEqual([["postal_code", "01310100%"]]);
    expect(r.filters.postal_code).toBe("01310100");
    const prefix = use([]);
    await run({ postal_code: "013" });
    expect(on(prefix, "like")).toEqual([["postal_code", "013%"]]);
    for (const bad of ["1", "abc", "123456789"]) {
      const c = use([]);
      expect(sc(await run({ postal_code: bad })).domain_code).toBe("VALIDATION");
      expect(c.length).toBe(0);
    }
  });

  it("texto com pontuação, aspas e curingas vira literal no filtro", async () => {
    const calls = use([]);
    await run({ city: 'S. "Paulo" (SP)*', name: "A,B.C%" });
    const filters = on(calls, "or").map(([f]) => f as string);
    expect(filters[0]).toBe('address_city.imatch."^S\\\\. \\"Paulo\\" \\\\(SP\\\\)\\\\*$"');
    expect(filters[1]).toBe('name.imatch."A,B\\\\.C%"');
  });

  it("combinação: todos os filtros vão juntos na mesma consulta", async () => {
    const calls = use([row(1)]);
    await run({ segment: "Saúde", city: "Recife", state: "PE", address: "Boa Viagem", postal_code: "51" });
    expect(on(calls, "or").length).toBe(4);
    expect(on(calls, "like").length).toBe(1);
    expect(calls.filter(([c]) => c === "from:finance_clients").length).toBe(1);
  });

  it("inativos só entram a pedido", async () => {
    const calls = use([row(1, { is_active: false })]);
    const r = sc(await run({ include_inactive: true }));
    expect(on(calls, "eq")).toEqual([["team_id", TEAM]]);
    expect(r.filters.include_inactive).toBe(true);
  });
});

describe("list_clients — o que sai na resposta", () => {
  it("nenhuma projeção pede documento, observação ou autor", () => {
    for (const cols of [CLIENT_SUMMARY_COLS, CLIENT_FULL_COLS]) {
      for (const hidden of ["document", "note", "created_by", "*"]) expect(cols.split(", ")).not.toContain(hidden);
    }
  });

  it("view: full acrescenta o endereço completo e o tipo de contrato", async () => {
    const calls = use([row(1, { contract_kind: "fee", postal_code: "01310100", address_street: "Av. Fictícia", address_number: "10", address_complement: null, address_neighborhood: "Centro" })]);
    const r = sc(await run({ view: "full" }));
    expect(on(calls, "select")[0][0]).toBe(CLIENT_FULL_COLS);
    expect(r.view).toBe("full");
    expect(r.clients[0].address_street).toBe("Av. Fictícia");
  });

  it("o cursor de um filtro não vale em outro", async () => {
    use([row(1), row(2), row(3)]);
    const first = sc(await run({ segment: "Varejo", limit: 2 }));
    expect(first.has_more).toBe(true);
    use([row(3)]);
    expect(sc(await run({ segment: "Varejo", limit: 2, cursor: first.next_cursor })).count).toBe(1);
    const calls = use([row(3)]);
    const other = sc(await run({ segment: "Saúde", limit: 2, cursor: first.next_cursor }));
    expect(other.domain_code).toBe("VALIDATION");
    expect(read(calls)).toBe(false);
  });
});

describe("list_clients — acesso", () => {
  it("sem acesso financeiro: recusa, não lista vazia, e nenhum cliente é lido", async () => {
    const calls = use([row(1)], { structure: false, viewer: false });
    const r = sc(await run({ segment: "Varejo" }));
    expect(r).toMatchObject({ success: false, domain_code: "PERMISSION_DENIED" });
    expect(read(calls)).toBe(false);
  });

  it("acesso só a projetos no financeiro também lê (segunda condição da política)", async () => {
    const calls = use([row(1)], { structure: false, viewer: true });
    expect(sc(await run()).count).toBe(1);
    expect(calls.find(([c]) => c === "rpc:has_finance_permission")![1]).toMatchObject({ _permission: "finance.view_project", _team_id: TEAM });
  });

  it("equipe invisível ou inexistente: NOT_FOUND antes de qualquer função do banco", async () => {
    const calls = use([row(1)], { team: false });
    expect(sc(await run()).domain_code).toBe("NOT_FOUND");
    expect(calls.some(([c]) => c.startsWith("rpc:"))).toBe(false);
    expect(read(calls)).toBe(false);
  });

  it.each(["teams", "rpc/can_read_finance_structure", "finance_clients"])("falha em %s não vira lista vazia", async (target) => {
    use([row(1)], { fail: target });
    const r = sc(await run());
    expect(r.success).toBe(false);
    expect(r.clients).toBeUndefined();
    expect(r.domain_code).toBe("DB_ERROR");
    expect(r.message).not.toContain("falha simulada");
  });

  it("a conferência de acesso usa a conta do token, nunca um ID da entrada", async () => {
    const calls = use([row(1)]);
    await run({ user_id: id(999) } as any);
    expect(calls.find(([c]) => c === "rpc:can_read_finance_structure")![1]).toEqual({ _user_id: fakeCtx.getUserId(), _team_id: TEAM });
  });
});
