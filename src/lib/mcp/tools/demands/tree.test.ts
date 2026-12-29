import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDependencyTool, createDemandWithSubdemandsTool } from "./index";
import { checkPlan, dependencyPath, idMap } from "./tree";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-28 — criação composta e dependências.
 *
 * Banco em memória que imita o que o banco do SoMA+ faz sozinho: a pessoa só enxerga demandas, dependências e
 * serviços dos seus quadros/equipe; `demand_dependencies` recusa par repetido (23505) e autorreferência (23514),
 * mas aceita ciclo e aceita depender de demanda que a pessoa não enxerga; a função composta é tudo ou nada.
 */
const U = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = U(1), TEAM = U(50), BOARD_A = U(101), BOARD_B = U(102), BOARD_OUTRO = U(103);
const ST = { iniciar: U(201) };
const D = { pai: U(401), s1: U(402), s2: U(403), s3: U(404), solta: U(405), lixeira: U(406), outroQuadro: U(407), invisivel: U(408), inexistente: U(499) };
const SVC = { meu: U(601), alheio: U(602) };

const ctx = { isAuthenticated: () => true, getUserId: () => ME, getToken: () => "token-sintetico" } as any;
const run = (tool: any, input: any) => tool.handler(input, ctx);
const sc = (r: any) => r.structuredContent;
const strip = (r: any) => { const { generated_at: _g, request_id: _r, ...rest } = sc(r); return rest; };

type World = ReturnType<typeof seed>;
function seed() {
  const d = (id: string, board_id: string, extra: Record<string, unknown> = {}) => ({ id, board_id, parent_demand_id: null as string | null, archived: false, ...extra });
  return {
    my_boards: [BOARD_A, BOARD_B],
    boards: [{ id: BOARD_A, team_id: TEAM }, { id: BOARD_B, team_id: TEAM }, { id: BOARD_OUTRO, team_id: U(51) }],
    board_statuses: [{ id: U(301), board_id: BOARD_A, status_id: ST.iniciar, position: 0, is_active: true, visible_to_roles: null, status: { id: ST.iniciar, name: "A Iniciar" } }],
    board_members: [{ board_id: BOARD_A, user_id: ME, role: "executor" }],
    services: [{ id: SVC.meu, team_id: TEAM }, { id: SVC.alheio, team_id: U(51) }],
    demands: [
      d(D.pai, BOARD_A), d(D.s1, BOARD_A, { parent_demand_id: D.pai }), d(D.s2, BOARD_A, { parent_demand_id: D.pai }), d(D.s3, BOARD_A, { parent_demand_id: D.pai }),
      d(D.solta, BOARD_A), d(D.lixeira, BOARD_A, { archived: true }), d(D.outroQuadro, BOARD_B), d(D.invisivel, BOARD_OUTRO),
    ] as Array<Record<string, any>>,
    demand_dependencies: [] as Array<{ id: string; demand_id: string; depends_on_demand_id: string; created_at: string }>,
  };
}

type Opts = { fail?: { table: string; op: string; error: { code: string; message: string } }; before?: (table: string, op: string, w: World, n: number) => void };
function mockDb(w: World, opts: Opts = {}) {
  const writes: Array<{ table: string; op: string; row?: any }> = [];
  const rpcs: Array<{ fn: string; args: any }> = [];
  const counts = new Map<string, number>();
  const boardOf = (id: string) => w.demands.find((d) => d.id === id)?.board_id;
  const visible = (table: string, r: any) =>
    table === "demands" ? w.my_boards.includes(r.board_id)
      : table === "demand_dependencies" ? w.my_boards.includes(boardOf(r.demand_id) ?? "")
        : table === "services" ? r.team_id === TEAM
          : table === "boards" ? w.my_boards.includes(r.id) : true;
  const resolve = (table: string, steps: any[][]) => {
    const op = steps.find(([k]) => ["update", "delete", "insert", "upsert"].includes(k))?.[0] ?? "select";
    const key = `${table}:${op}`; counts.set(key, (counts.get(key) ?? 0) + 1);
    opts.before?.(table, op, w, counts.get(key)!);
    if (opts.fail && opts.fail.table === table && opts.fail.op === op) return { data: null, error: opts.fail.error };
    if (op === "upsert" || op === "update") throw new Error("gravação não esperada nestas ferramentas");
    const single = steps.some(([k]) => k === "maybeSingle");
    const store = (w as any)[table] as any[];
    let match = store.filter((r) => visible(table, r));
    for (const [k, col, val] of steps) {
      if (k === "eq") match = match.filter((r) => r[col] === val);
      if (k === "in") match = match.filter((r) => (val as string[]).includes(r[col]));
    }
    if (op === "insert") {
      const row = { id: U(900 + store.length), created_at: "2026-12-29T15:00:00.000Z", ...steps.find(([k]) => k === "insert")![1] };
      if (row.demand_id === row.depends_on_demand_id) return { data: null, error: { code: "23514", message: "violates check constraint" } };
      if (store.some((r) => r.demand_id === row.demand_id && r.depends_on_demand_id === row.depends_on_demand_id)) return { data: null, error: { code: "23505", message: "duplicate key value" } };
      // política do banco: só confere a demanda dependente
      if (!w.my_boards.includes(boardOf(row.demand_id) ?? "")) return { data: null, error: { code: "42501", message: "new row violates row-level security policy" } };
      store.push(row); writes.push({ table, op, row }); match = [row];
    } else if (op === "delete") {
      for (const r of match) store.splice(store.indexOf(r), 1);
      writes.push({ table, op, row: match[0] });
    }
    return { data: single ? match[0] ?? null : match, error: null };
  };
  const chain = (table: string, steps: any[][] = []): any => new Proxy({}, {
    get: (_t, k: string) => k === "then"
      ? (ok: any, ko: any) => Promise.resolve(resolve(table, steps)).then(ok, ko)
      : (...args: any[]) => chain(table, [...steps, [k, ...args]]),
  });
  let created = 0;
  const client = {
    from: (table: string) => chain(table),
    rpc: async (fn: string, args: any) => {
      rpcs.push({ fn, args });
      const n = (args.p_subdemands ?? args.p_args?.subdemands ?? []).length;
      const result = { parent_id: U(700 + created * 10), subdemand_ids: Array.from({ length: n }, (_x, i) => U(701 + created * 10 + i)) };
      created++;
      return fn === "mcp_idempotent_write"
        ? { data: { replayed: false, result, recorded_at: "2026-12-29T15:00:00.000Z", expires_at: "2027-01-05T15:00:00.000Z" }, error: null }
        : { data: result, error: null };
    },
  };
  vi.mocked(sb).mockReturnValue(client as any);
  return { writes, rpcs };
}

let w: World;
beforeEach(() => { w = seed(); vi.mocked(sb).mockReset(); });
const edge = (a: string, b: string) => w.demand_dependencies.push({ id: U(800 + w.demand_dependencies.length), demand_id: a, depends_on_demand_id: b, created_at: "2026-12-20T10:00:00.000Z" });

describe("convenção de índices do pedido composto (checkPlan)", () => {
  it("aceita dependências entre subdemandas numeradas de 1 a N", () => {
    expect(checkPlan(3, [{ demand_index: 2, depends_on_index: 1 }, { demand_index: 3, depends_on_index: 2 }, { demand_index: 3, depends_on_index: 1 }])).toBeNull();
    expect(checkPlan(0, [])).toBeNull();
  });
  it.each([
    ["índice 0 (a principal não tem índice)", 2, [{ demand_index: 0, depends_on_index: 1 }], /fora do intervalo/],
    ["índice acima de N", 2, [{ demand_index: 3, depends_on_index: 1 }], /fora do intervalo.*1 a 2/],
    ["depends_on acima de N", 2, [{ demand_index: 1, depends_on_index: 5 }], /depends_on_index = 5/],
    ["número não inteiro", 2, [{ demand_index: 1.5, depends_on_index: 1 }], /fora do intervalo/],
    ["autorreferência", 2, [{ demand_index: 2, depends_on_index: 2 }], /si mesma/],
    ["par repetido", 2, [{ demand_index: 2, depends_on_index: 1 }, { demand_index: 2, depends_on_index: 1 }], /repete/],
    ["ciclo direto", 2, [{ demand_index: 2, depends_on_index: 1 }, { demand_index: 1, depends_on_index: 2 }], /ciclo/],
    ["ciclo de três", 3, [{ demand_index: 2, depends_on_index: 1 }, { demand_index: 3, depends_on_index: 2 }, { demand_index: 1, depends_on_index: 3 }], /ciclo.*1 → 3 → 2 → 1/],
    ["dependência sem subdemandas", 0, [{ demand_index: 1, depends_on_index: 1 }], /nenhuma subdemanda/],
  ])("recusa %s", (_n, count, deps, text) => {
    const r: any = checkPlan(count as number, deps as any);
    expect(sc(r).domain_code).toBe("VALIDATION");
    expect(sc(r).detail).toMatch(text as RegExp);
    expect(sc(r).detail).toContain("Nada foi criado.");
  });
  it("caminho de dependência e mapa de IDs", () => {
    expect(dependencyPath([["a", "b"], ["b", "c"]], "a", "c")).toEqual(["a", "b", "c"]);
    expect(dependencyPath([["a", "b"]], "b", "a")).toBeNull();
    const map = idMap({ parent_id: "P", subdemand_ids: ["S1", "S2"] }, [{ title: "um" }, { title: "dois" }], [{ demand_index: 2, depends_on_index: 1 }]);
    expect(map).toEqual({
      complete: true, parent: { id: "P" },
      subdemands: [{ index: 1, id: "S1", title: "um" }, { index: 2, id: "S2", title: "dois" }],
      dependencies: [{ demand_index: 2, depends_on_index: 1, demand_id: "S2", depends_on_demand_id: "S1" }],
    });
    expect(idMap({ parent_id: "P", subdemand_ids: ["S1"] }, [{ title: "um" }, { title: "dois" }], []).complete).toBe(false);
  });
});

describe("create_demand_with_subdemands", () => {
  const base = { parent: { board_id: BOARD_A, title: "Principal" }, subdemands: [{ title: "Sub 1" }, { title: "Sub 2" }], dependencies: [{ demand_index: 2, depends_on_index: 1 }] };
  const origin = { recommendation_id: "rec-ficticia-1", source: "aeiou" };

  it("pai, dois filhos e uma dependência: uma chamada à função, com o mapa dos IDs", async () => {
    const db = mockDb(w);
    const r = await run(createDemandWithSubdemandsTool, { ...base, aeiou_origin: origin, idempotency_key: "chave-0001" });
    expect(r.isError).toBeFalsy();
    expect(db.rpcs).toHaveLength(1);
    expect(db.rpcs[0].fn).toBe("mcp_idempotent_write");
    expect(db.rpcs[0].args.p_args.aeiou_origin).toEqual(origin);
    expect(db.rpcs[0].args.p_args.dependencies).toEqual(base.dependencies);
    const out = sc(r);
    expect(out.id_map).toEqual({
      complete: true, parent: { id: out.result.parent_id },
      subdemands: [{ index: 1, id: out.result.subdemand_ids[0], title: "Sub 1" }, { index: 2, id: out.result.subdemand_ids[1], title: "Sub 2" }],
      dependencies: [{ demand_index: 2, depends_on_index: 1, demand_id: out.result.subdemand_ids[1], depends_on_demand_id: out.result.subdemand_ids[0] }],
    });
    expect(out.idempotency.protected).toBe(true);
  });

  it.each([
    ["índice fora do intervalo", { dependencies: [{ demand_index: 3, depends_on_index: 1 }] }],
    ["índice 0", { dependencies: [{ demand_index: 0, depends_on_index: 1 }] }],
    ["ciclo", { dependencies: [{ demand_index: 2, depends_on_index: 1 }, { demand_index: 1, depends_on_index: 2 }] }],
    ["autorreferência", { dependencies: [{ demand_index: 1, depends_on_index: 1 }] }],
  ])("%s: recusado antes de qualquer leitura ou gravação", async (_n, patch) => {
    const db = mockDb(w);
    const r = await run(createDemandWithSubdemandsTool, { ...base, ...patch, idempotency_key: "chave-0002" });
    expect(sc(r).domain_code).toBe("VALIDATION");
    expect(db.rpcs).toHaveLength(0);
    expect(vi.mocked(sb)).not.toHaveBeenCalled();
  });

  it("serviço que a conta não enxerga (outra equipe) em uma subdemanda: nada é criado", async () => {
    const db = mockDb(w);
    const r = await run(createDemandWithSubdemandsTool, { ...base, subdemands: [{ title: "Sub 1", service_id: SVC.meu }, { title: "Sub 2", service_id: SVC.alheio }] });
    expect(sc(r).domain_code).toBe("VALIDATION");
    expect(sc(r).detail).toContain("Nada foi criado.");
    expect(db.rpcs).toHaveLength(0);
    const ok = await run(createDemandWithSubdemandsTool, { ...base, subdemands: [{ title: "Sub 1", service_id: SVC.meu }, { title: "Sub 2" }] });
    expect(ok.isError).toBeFalsy();
    expect(db.rpcs).toHaveLength(1);
  });

  it("quadro que a conta não enxerga: NOT_FOUND, sem chamar a função", async () => {
    const db = mockDb(w);
    const r = await run(createDemandWithSubdemandsTool, { ...base, parent: { board_id: BOARD_OUTRO, title: "Principal" } });
    expect(sc(r).domain_code).toBe("NOT_FOUND");
    expect(db.rpcs).toHaveLength(0);
  });

  it("o banco devolve menos subdemandas do que o pedido: a resposta avisa em vez de montar um mapa incompleto em silêncio", async () => {
    mockDb(w);
    vi.mocked(sb).mockReturnValue({ ...(vi.mocked(sb)(ctx) as any), rpc: async () => ({ data: { parent_id: U(700), subdemand_ids: [U(701)] }, error: null }) } as any);
    const r = await run(createDemandWithSubdemandsTool, { ...base, dependencies: [] });
    expect(sc(r).id_map.complete).toBe(false);
    expect(JSON.stringify(sc(r).warnings)).toContain("número de subdemandas diferente");
  });
});

describe("add_dependency", () => {
  it("grava a dependência entre duas demandas do mesmo quadro e devolve a ligação", async () => {
    const db = mockDb(w);
    const r = await run(addDependencyTool, { demand_id: D.s2, depends_on_demand_id: D.s1 });
    expect(strip(r)).toMatchObject({ operation: "create", effect: "confirmed", already_linked: false, dependency: { demand_id: D.s2, depends_on_demand_id: D.s1 } });
    expect(db.writes).toHaveLength(1);
  });

  it("repetir a mesma dependência devolve a mesma ligação, sem gravar de novo", async () => {
    const db = mockDb(w);
    const first = await run(addDependencyTool, { demand_id: D.s2, depends_on_demand_id: D.s1 });
    const again = await run(addDependencyTool, { demand_id: D.s2, depends_on_demand_id: D.s1 });
    const third = await run(addDependencyTool, { demand_id: D.s2, depends_on_demand_id: D.s1 });
    expect(strip(again)).toMatchObject({ effect: "already_applied", already_linked: true });
    expect(sc(again).dependency).toEqual(sc(first).dependency);
    expect(strip(third)).toEqual(strip(again));
    expect(db.writes).toHaveLength(1);
    expect(w.demand_dependencies).toHaveLength(1);
  });

  it("duas chamadas iguais ao mesmo tempo: a recusa de par repetido vira estado já aplicado", async () => {
    mockDb(w, { before: (t, op, world) => { if (t === "demand_dependencies" && op === "insert" && !world.demand_dependencies.length) edge(D.s2, D.s1); } });
    const r = await run(addDependencyTool, { demand_id: D.s2, depends_on_demand_id: D.s1 });
    expect(strip(r)).toMatchObject({ effect: "already_applied", already_linked: true });
    expect(w.demand_dependencies).toHaveLength(1);
  });

  it.each([
    ["autorreferência", D.s1, D.s1, "VALIDATION", /si mesma/],
    ["a outra demanda em quadro que a conta não enxerga", D.s1, D.invisivel, "NOT_FOUND", /uma das duas demandas/],
    ["a demanda dependente invisível", D.invisivel, D.s1, "NOT_FOUND", /uma das duas demandas/],
    ["demanda inexistente", D.s1, D.inexistente, "NOT_FOUND", /uma das duas demandas/],
    ["demandas de quadros diferentes", D.s1, D.outroQuadro, "VALIDATION", /mesmo quadro/],
    ["demanda na lixeira", D.s1, D.lixeira, "VALIDATION", /lixeira/],
    ["subdemanda dependendo da própria principal", D.s1, D.pai, "VALIDATION", /principal/],
  ])("%s: recusado sem gravar", async (_n, a, b, code, text) => {
    const db = mockDb(w);
    const r = await run(addDependencyTool, { demand_id: a, depends_on_demand_id: b });
    expect(sc(r).domain_code).toBe(code);
    expect(sc(r).detail).toMatch(text as RegExp);
    expect(db.writes).toHaveLength(0);
    expect(w.demand_dependencies).toHaveLength(0);
  });

  it("invisível e inexistente respondem igual (a ausência não revela a demanda de outro quadro)", async () => {
    mockDb(w);
    const a = strip(await run(addDependencyTool, { demand_id: D.s1, depends_on_demand_id: D.invisivel }));
    const b = strip(await run(addDependencyTool, { demand_id: D.s1, depends_on_demand_id: D.inexistente }));
    expect(a).toEqual(b);
  });

  it("ciclo direto e ciclo por cadeia são recusados sem gravar", async () => {
    const db = mockDb(w);
    edge(D.s2, D.s1);
    const direct = await run(addDependencyTool, { demand_id: D.s1, depends_on_demand_id: D.s2 });
    expect(sc(direct).domain_code).toBe("VALIDATION");
    expect(sc(direct).detail).toMatch(/ciclo.*1 ligação/);
    edge(D.s3, D.s2);
    const chain = await run(addDependencyTool, { demand_id: D.s1, depends_on_demand_id: D.s3 });
    expect(sc(chain).detail).toMatch(/ciclo.*2 ligação/);
    expect(db.writes).toHaveLength(0);
    expect(w.demand_dependencies).toHaveLength(2);
    // o sentido que não fecha ciclo continua permitido
    expect((await run(addDependencyTool, { demand_id: D.s3, depends_on_demand_id: D.s1 })).isError).toBeFalsy();
  });

  it("ligação contrária criada entre a conferência e a gravação: a própria é desfeita e a resposta é CONFLICT", async () => {
    const db = mockDb(w, { before: (t, op) => { if (t === "demand_dependencies" && op === "insert") edge(D.s1, D.s2); } });
    const r = await run(addDependencyTool, { demand_id: D.s2, depends_on_demand_id: D.s1 });
    expect(sc(r).domain_code).toBe("CONFLICT");
    expect(db.writes.map((x) => x.op)).toEqual(["insert", "delete"]);
    expect(w.demand_dependencies.map((e) => [e.demand_id, e.depends_on_demand_id])).toEqual([[D.s1, D.s2]]);
  });

  it("falha de leitura da cadeia não vira 'sem ciclo': nada é gravado", async () => {
    const db = mockDb(w, { before: () => {}, fail: undefined });
    let n = 0;
    const real = vi.mocked(sb)(ctx) as any;
    vi.mocked(sb).mockReturnValue({ ...real, from: (table: string) => {
      if (table !== "demand_dependencies") return real.from(table);
      n++;
      // 1ª leitura: ligação existente; 2ª: cadeia (falha)
      return n === 2 ? { select: () => ({ in: async () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }) }) } : real.from(table);
    } } as any);
    const r = await run(addDependencyTool, { demand_id: D.s2, depends_on_demand_id: D.s1 });
    expect(r.isError).toBe(true);
    expect(db.writes).toHaveLength(0);
  });

  it("recusa do banco na gravação (política) não é confirmada como criada", async () => {
    const db = mockDb(w, { fail: { table: "demand_dependencies", op: "insert", error: { code: "42501", message: "new row violates row-level security policy for table \"demand_dependencies\"" } } });
    // a falha configurada vale também para a leitura? não: só para insert
    const r = await run(addDependencyTool, { demand_id: D.s2, depends_on_demand_id: D.s1 });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(sc(r))).not.toMatch(/row-level|demand_dependencies/);
    expect(db.writes).toHaveLength(0);
  });
});
