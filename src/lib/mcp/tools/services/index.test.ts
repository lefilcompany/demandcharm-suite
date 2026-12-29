import { beforeEach, describe, expect, it, vi } from "vitest";
import { sb } from "../../_shared/supabase";
import { fakeBackend, fakeCtx } from "../../test-support/fake-backend";
import { listServicesTool, SERVICE_SUMMARY_FIELDS } from "./index";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/** MCP-24 — catálogo de serviços: projeção curta por padrão e três escopos (todos, raiz, filhos). Dados fictícios. */
const TEAM = "a0c00024-0000-4000-8000-0000000000a1";
const FOLDER = "a0c00024-0000-4000-8000-0000000000f1";
const id = (n: number) => `a0c00024-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LONG = { description: "Texto longo. ".repeat(40), created_by: id(1), created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", board_id: null, is_catalog: true, hours_min: 1, hours_max: 2, hours_unit: "h", catalog_key: "chave", behavior: "standard" };
const short = (n: number, parent: string | null = null) => ({ id: id(n), name: `Serviço ${String(n).padStart(3, "0")}`, parent_id: parent, is_folder: false, is_active: true, estimated_hours: 24, price_cents: 0, sort_order: n });
const rows = (count: number, full: boolean) => Array.from({ length: count }, (_, i) => (full ? { ...short(i + 1), team_id: TEAM, ...LONG } : short(i + 1)));
const use = (data: unknown[]) => { const b = fakeBackend((t) => (t === "services" ? { data, error: null } : undefined)); vi.mocked(sb).mockReturnValue(b.client); return b.calls; };
const run = (input: Record<string, unknown>) => (listServicesTool as any).handler(input, fakeCtx);
const sc = (r: any) => r.structuredContent;
const filters = (calls: Array<[string, ...unknown[]]>) => calls.filter(([c]) => /^services\.(eq|is)$/.test(c)).map(([c, col, val]) => `${c.split(".")[1]}:${col}:${val}`);

beforeEach(() => vi.clearAllMocks());

describe("MCP-24 — list_services", () => {
  it("por padrão pede ao banco só os campos curtos e declara a projeção", async () => {
    const calls = use(rows(3, false));
    const r = await run({ team_id: TEAM });
    expect(calls.find(([c]) => c === "services.select")![1]).toBe(SERVICE_SUMMARY_FIELDS);
    expect(sc(r)).toMatchObject({ view: "summary", scope: "all", count: 3 });
    expect(Object.keys(sc(r).services[0]).sort()).toEqual(SERVICE_SUMMARY_FIELDS.split(", ").sort());
  });

  it("view: full continua trazendo todas as colunas", async () => {
    const calls = use(rows(3, true));
    const r = await run({ team_id: TEAM, view: "full" });
    expect(calls.find(([c]) => c === "services.select")![1]).toBe("*");
    expect(sc(r).view).toBe("full");
    expect(sc(r).services[0].description).toBe(LONG.description);
  });

  it("180 serviços: o retorno padrão é pelo menos 70% menor que o completo, com os mesmos IDs", async () => {
    use(rows(180, true)); const full = sc(await run({ team_id: TEAM, view: "full" }));
    use(rows(180, false)); const compact = sc(await run({ team_id: TEAM }));
    const size = (o: unknown) => JSON.stringify(o).length;
    expect(size(full)).toBeGreaterThan(100_000);
    expect(size(compact)).toBeLessThan(size(full) * 0.3);
    expect(compact.services.map((s: any) => s.id)).toEqual(full.services.map((s: any) => s.id));
  });

  it.each([
    ["todos: sem filtro de pasta", {}, "all", [`eq:team_id:${TEAM}`]],
    ["raiz: parent_id nulo, comparado com IS NULL", { parent_id: null }, "root", [`eq:team_id:${TEAM}`, "is:parent_id:null"]],
    ["filhos: igualdade com o ID da pasta, nunca IS", { parent_id: FOLDER }, "children", [`eq:team_id:${TEAM}`, `eq:parent_id:${FOLDER}`]],
  ])("%s", async (_label, extra, scope, expected) => {
    const calls = use([]);
    const r = await run({ team_id: TEAM, ...extra });
    expect(filters(calls)).toEqual(expected);
    expect(sc(r).scope).toBe(scope);
  });

  it("o cursor de um escopo não vale em outro (raiz × todos × pasta)", async () => {
    use(rows(3, false));
    const page = sc(await run({ team_id: TEAM, parent_id: null, limit: 2 }));
    expect(page.has_more).toBe(true);
    for (const other of [{}, { parent_id: FOLDER }]) {
      const calls = use(rows(3, false));
      const r = await run({ team_id: TEAM, ...other, limit: 2, cursor: page.next_cursor });
      expect(sc(r)).toMatchObject({ success: false, domain_code: "VALIDATION" });
      expect(calls.some(([c]) => c === "from:services")).toBe(false);
    }
  });

  it("falha da leitura vira erro, nunca lista vazia", async () => {
    const b = fakeBackend((t) => (t === "services" ? { data: null, error: { code: "XX000", message: "falha fictícia" } } : undefined));
    vi.mocked(sb).mockReturnValue(b.client);
    const r = await run({ team_id: TEAM });
    expect(r.isError).toBe(true); expect(sc(r).services).toBeUndefined();
  });
});
