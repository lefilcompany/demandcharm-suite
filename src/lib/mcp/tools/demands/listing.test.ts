import { beforeEach, describe, expect, it, vi } from "vitest";
import { sb } from "../../_shared/supabase";
import { fakeBackend, fakeCtx } from "../../test-support/fake-backend";
import { listDemandsTool, searchDemandsTool } from "./index";
import { DEMAND_SUMMARY, assigneeEmbed, assigneeFilter, literalPattern, searchFilter, toListedDemand, type DemandListRow } from "./listing";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/** MCP-25 — filtros, busca literal e atraso das listas de demandas. Dados fictícios. */
const id = (n: number) => `a0c00025-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BOARD = id(900), BOARD_2 = id(901), TEAM = id(800), STAGE = id(700), PERSON = id(600), OTHER = id(601);
const demand = (n: number, extra: Record<string, unknown> = {}) => ({
  id: id(n), title: n % 2 ? "Relatório mensal" : `Demanda ${n}`, description: "Texto longo do briefing. ".repeat(30), status_id: STAGE, board_id: BOARD, team_id: TEAM,
  due_date: "2026-01-10T00:00:00+00:00", original_due_date: null, priority: "alta", board_sequence_number: n, service_id: null, parent_demand_id: null,
  // marca gravada: desatualizada de propósito (diz o contrário da regra)
  is_overdue: n % 2 === 0, archived: false, delivered_at: null, created_by: PERSON, created_at: "2026-01-01T10:00:00+00:00", updated_at: "2026-01-01T10:00:00+00:00",
  responsible: n % 3 ? [{ user_id: PERSON }] : [], participant: [{ user_id: PERSON }, { user_id: OTHER }],
  ...extra,
});
type Facts = { data: unknown; error: unknown };
const use = (rows: unknown[], facts: (boardId: string) => Facts = () => ({ data: (rows as any[]).map((r) => ({ id: r.id, is_overdue_now: Number(r.board_sequence_number) % 2 === 1 })), error: null })) => {
  let lastBoard = "";
  const b = fakeBackend((t) => (t === "demands" ? { data: rows, error: null, count: rows.length } : t === "rpc/board_demand_facts" ? facts(lastBoard) : undefined));
  const rpc = b.client.rpc;
  b.client.rpc = (fn: string, args: any) => { if (fn === "board_demand_facts") lastBoard = args.p_board_id; return rpc(fn, args); };
  vi.mocked(sb).mockReturnValue(b.client);
  return b.calls;
};
const list = (input: Record<string, unknown>) => (listDemandsTool as any).handler({ board_id: BOARD, ...input }, fakeCtx);
const search = (input: Record<string, unknown>) => (searchDemandsTool as any).handler(input, fakeCtx);
const sc = (r: any) => r.structuredContent;
const sent = (calls: Array<[string, ...unknown[]]>) => calls.filter(([c]) => /^demands\.(eq|not|or|is)$/.test(c)).map(([c, ...a]) => `${c.split(".")[1]}:${a.join(":")}`);

beforeEach(() => vi.clearAllMocks());

describe("MCP-25 — texto da busca como literal", () => {
  it.each([
    ["ação", "ação"], ["100%", "100%"], ["relatorio_2026", "relatorio_2026"], ["a*b", "a\\*b"], ["C++", "C\\+\\+"], ["[urgente]?", "\\[urgente\\]\\?"],
    ["R$ 1.500,00", "R\\$ 1\\.500,00"], ["(v2), \"final\"", "\\(v2\\), \"final\""], ["C:\\pasta", "C:\\\\pasta"], ["a|b^c{2}", "a\\|b\\^c\\{2\\}"],
  ])("%s vira %s", (text, pattern) => expect(literalPattern(text)).toBe(pattern));

  it("o padrão casa só o texto digitado, sem diferenciar maiúsculas e respeitando acentos", () => {
    const has = (text: string, title: string) => new RegExp(literalPattern(text), "iu").test(title);
    expect(has("a*b", "relatorio a*b")).toBe(true);
    expect(has("a*b", "relatorio axb")).toBe(false);
    expect(has(".", "sem ponto")).toBe(false);
    expect(has("ação", "AÇÃO 100%")).toBe(true);
    expect(has("ação", "Acao sem acento")).toBe(false);
    expect(has("(v2), \"final\"", "E-mail (v2), \"final\"")).toBe(true);
  });

  it("o filtro procura no título ou na descrição, com o texto entre aspas (vírgula e parênteses não viram outro filtro)", () => {
    expect(searchFilter("(v2), \"final\"")).toBe("title.imatch.\"\\\\(v2\\\\), \\\"final\\\"\",description.imatch.\"\\\\(v2\\\\), \\\"final\\\"\"");
    expect(searchFilter("ação")).toBe("title.imatch.\"ação\",description.imatch.\"ação\"");
  });
});

describe("MCP-25 — filtro de responsável", () => {
  it("sem pessoa não há filtro; papel sem pessoa é pedido incompleto", () => {
    expect(assigneeFilter(undefined, undefined)).toEqual({ filter: null });
    const refused: any = assigneeFilter(undefined, "any");
    expect(refused.error.structuredContent.domain_code).toBe("VALIDATION");
  });

  it("o padrão é o vínculo principal; any usa o vínculo de participação", () => {
    expect(assigneeEmbed(assigneeFilter(PERSON, undefined).filter!)).toEqual({ embed: "responsible", id: PERSON });
    expect(assigneeEmbed(assigneeFilter(PERSON, "responsible").filter!)).toEqual({ embed: "responsible", id: PERSON });
    expect(assigneeEmbed(assigneeFilter(PERSON, "any").filter!)).toEqual({ embed: "participant", id: PERSON });
    expect(assigneeEmbed(null)).toBeNull();
  });

  it("list_demands envia etapa, prioridade, quadro e responsável ao banco na mesma consulta", async () => {
    const calls = use([demand(1)]);
    await list({ status_id: STAGE, priority: "high", assignee_id: PERSON });
    expect(sent(calls)).toEqual([
      `eq:board_id:${BOARD}`, "eq:responsible.is_primary:true", `eq:responsible.user_id:${PERSON}`, "not:responsible:is:", `eq:status_id:${STAGE}`, "eq:priority:alta", "eq:archived:false",
    ]);
  });

  it("assignee_role any exige a participação e mantém o responsável restrito ao vínculo principal", async () => {
    const calls = use([demand(1)]);
    await list({ assignee_id: PERSON, assignee_role: "any" });
    expect(sent(calls)).toEqual([`eq:board_id:${BOARD}`, "eq:responsible.is_primary:true", `eq:participant.user_id:${PERSON}`, "not:participant:is:", "eq:archived:false"]);
  });

  it("sem filtro de pessoa nenhuma junção obrigatória é pedida", async () => {
    const calls = use([demand(1)]);
    await list({});
    expect(sent(calls)).toEqual([`eq:board_id:${BOARD}`, "eq:responsible.is_primary:true", "eq:archived:false"]);
  });

  it("search_demands combina texto, equipe, quadro, etapa, prioridade e responsável no banco", async () => {
    const calls = use([demand(1)]);
    await search({ query: "a*b", team_id: TEAM, board_id: BOARD, status_id: STAGE, priority: "urgent", assignee_id: PERSON });
    expect(sent(calls)).toEqual([
      "eq:archived:false", "eq:responsible.is_primary:true", `eq:responsible.user_id:${PERSON}`, "not:responsible:is:",
      "or:title.imatch.\"a\\\\*b\",description.imatch.\"a\\\\*b\"", `eq:team_id:${TEAM}`, `eq:board_id:${BOARD}`, `eq:status_id:${STAGE}`, "eq:priority:urgente",
    ]);
  });

  it("papel sem pessoa e fuso inexistente são recusados antes de qualquer leitura", async () => {
    const calls = use([demand(1)]);
    expect(sc(await list({ assignee_role: "any" })).domain_code).toBe("VALIDATION");
    expect(sc(await search({ query: "x", timezone: "Marte/Olimpo" })).domain_code).toBe("VALIDATION");
    expect(calls).toEqual([]);
  });

  it("o filtro de pessoa entra no cursor: trocar a pessoa ou o tipo de vínculo invalida a continuação", async () => {
    use([demand(1), demand(2), demand(3)]);
    const first = sc(await list({ assignee_id: PERSON, limit: 2 }));
    expect(first.has_more).toBe(true);
    expect(sc(await list({ assignee_id: PERSON, limit: 2, cursor: first.next_cursor })).domain_code).toBeUndefined();
    expect(sc(await list({ assignee_id: OTHER, limit: 2, cursor: first.next_cursor })).domain_code).toBe("VALIDATION");
    expect(sc(await list({ assignee_id: PERSON, assignee_role: "any", limit: 2, cursor: first.next_cursor })).domain_code).toBe("VALIDATION");
    expect(sc(await list({ limit: 2, cursor: first.next_cursor })).domain_code).toBe("VALIDATION");
  });
});

describe("MCP-25 — linha devolvida, atraso e modo curto", () => {
  it("a linha leva responsible_id do vínculo principal e nunca os vínculos lidos para o filtro", () => {
    const row = toListedDemand(demand(1) as DemandListRow, new Map([[id(1), true]]));
    expect(row).toMatchObject({ id: id(1), responsible_id: PERSON, is_overdue: true });
    expect(row).not.toHaveProperty("responsible");
    expect(row).not.toHaveProperty("participant");
    expect(toListedDemand(demand(3) as DemandListRow, new Map()).responsible_id).toBeNull();
  });

  it("is_overdue vem da regra do resumo, não da marca gravada", async () => {
    const calls = use([demand(1), demand(2), demand(3), demand(4)]);
    const r = sc(await list({ timezone: "America/Sao_Paulo" }));
    // a marca gravada diz o contrário em todas as linhas
    expect(r.demands.map((d: any) => d.is_overdue)).toEqual([true, false, true, false]);
    expect(r.partial).toBe(false);
    expect(r.reference).toMatchObject({ timezone: "America/Sao_Paulo", today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(calls.find(([c]) => c === "rpc:board_demand_facts")![1]).toEqual({ p_board_id: BOARD, p_tz: "America/Sao_Paulo" });
    expect(calls.find(([c]) => c === "rpc/board_demand_facts.in")!.slice(1)).toEqual(["id", [id(1), id(2), id(3), id(4)]]);
  });

  it("consulta o resumo uma vez por quadro e só para as linhas da página; arquivada sai como não atrasada sem consulta", async () => {
    const rows = [demand(1), demand(2, { board_id: BOARD_2 }), demand(3, { archived: true }), demand(5)];
    const calls = use(rows);
    const r = sc(await search({ query: "demanda", limit: 3 }));
    expect(r.demands).toHaveLength(3);
    expect(r.demands[2]).toMatchObject({ id: id(3), archived: true, is_overdue: false });
    const asked = calls.filter(([c]) => c === "rpc/board_demand_facts.in").map(([, , ids]) => ids);
    expect(asked).toEqual([[id(1)], [id(2)]]); // a linha além da página (5) e a arquivada (3) não são consultadas
  });

  it("resumo indisponível: is_overdue null, aviso e partial — nunca falso", async () => {
    use([demand(1), demand(2)], () => ({ data: null, error: { code: "42501", message: "PERMISSION_DENIED: você não tem acesso a este quadro" } }));
    const r = sc(await list({}));
    expect(r.demands.map((d: any) => d.is_overdue)).toEqual([null, null]);
    expect(r.partial).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/atraso indisponível para 2 demanda/);
    expect(JSON.stringify(r)).not.toMatch(/PERMISSION_DENIED|42501/);
  });

  it("resumo que não devolve uma das linhas deixa só ela como desconhecida", async () => {
    use([demand(1), demand(2)], () => ({ data: [{ id: id(1), is_overdue_now: true }], error: null }));
    const r = sc(await list({}));
    expect(r.demands.map((d: any) => d.is_overdue)).toEqual([true, null]);
    expect(r.partial).toBe(true);
  });

  it("181 demandas: o modo curto traz os mesmos IDs, só os campos de escolha, com menos da metade do tamanho", async () => {
    const rows = Array.from({ length: 181 }, (_, i) => demand(i + 1));
    use(rows); const full = sc(await list({ limit: 200 }));
    use(rows); const short = sc(await list({ limit: 200, view: "summary" }));
    const size = (o: unknown) => JSON.stringify(o).length;
    expect(size(full)).toBeGreaterThan(150_000);
    expect(size(short)).toBeLessThan(size(full) * 0.5);
    expect(short.demands.map((d: any) => d.id)).toEqual(full.demands.map((d: any) => d.id));
    expect(Object.keys(short.demands[0]).sort()).toEqual([...DEMAND_SUMMARY].sort());
    expect(Object.keys(full.demands[0])).toContain("description");
    expect(full.demands[0]).not.toHaveProperty("participant");
  });
});
