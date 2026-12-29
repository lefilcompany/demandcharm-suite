import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanTitle, createSubtaskTool, deleteSubtaskTool, toggleSubtaskTool, updateSubtaskTool } from "./index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-29 — gravações de subtarefas.
 *
 * Banco em memória que imita o que o banco do SoMA+ faz sozinho: a pessoa só enxerga demandas e subtarefas da
 * sua equipe; toda alteração troca `updated_at`, mesmo gravando o valor que já estava; posição padrão 0;
 * exclusão sem linha volta sem erro. `events` conta cada gravação em demand_subtasks.
 */
const U = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = U(1), TEAM = U(50), OUTRA_EQUIPE = U(51);
const D = { aberta: U(401), vazia: U(402), lixeira: U(403), invisivel: U(404), inexistente: U(499) };
const S = { a: U(501), b: U(502), alheia: U(503), inexistente: U(599) };

const ctx = { isAuthenticated: () => true, getUserId: () => ME, getToken: () => "token-sintetico" } as any;
const run = (tool: any, input: any) => tool.handler(input, ctx);
const sc = (r: any) => r.structuredContent;
const strip = (r: any) => { const { generated_at: _g, request_id: _r, ...rest } = sc(r); return rest; };

type World = ReturnType<typeof seed>;
function seed() {
  let tick = 0;
  const sub = (id: string, demand_id: string, title: string, sort_order: number, completed = false) =>
    ({ id, demand_id, title, completed, sort_order, created_at: "2026-12-01T10:00:00.000Z", updated_at: "2026-12-01T10:00:00.000Z" });
  return {
    clock: () => `2026-12-29T15:00:${String(++tick).padStart(2, "0")}.000Z`,
    demands: [
      { id: D.aberta, team_id: TEAM, archived: false }, { id: D.vazia, team_id: TEAM, archived: false },
      { id: D.lixeira, team_id: TEAM, archived: true }, { id: D.invisivel, team_id: OUTRA_EQUIPE, archived: false },
    ],
    demand_subtasks: [sub(S.a, D.aberta, "Item A", 0), sub(S.b, D.aberta, "Item B", 4, true), sub(S.alheia, D.invisivel, "Item de outra equipe", 0)],
    events: [] as string[],
  };
}

type Opts = { fail?: { table: string; op: string; error: { code: string; message: string } }; before?: (table: string, op: string, w: World) => void; replay?: boolean };
function mockDb(w: World, opts: Opts = {}) {
  const rpcs: Array<{ fn: string; args: any }> = [];
  const teamOf = (r: any, table: string) => (table === "demands" ? r.team_id : w.demands.find((d) => d.id === r.demand_id)?.team_id);
  const resolve = (table: string, steps: any[][]) => {
    const op = steps.find(([k]) => ["update", "delete", "insert", "upsert"].includes(k))?.[0] ?? "select";
    opts.before?.(table, op, w);
    if (opts.fail && opts.fail.table === table && opts.fail.op === op) return { data: null, error: opts.fail.error };
    if (op === "upsert") throw new Error("incluir-ou-atualizar não é permitido nestas ferramentas");
    const single = steps.some(([k]) => k === "maybeSingle");
    const store = (w as any)[table] as any[];
    let match = store.filter((r) => teamOf(r, table) === TEAM);
    for (const [k, col, val] of steps) if (k === "eq") match = match.filter((r) => r[col] === val);
    if (op === "insert") {
      const row = { id: U(900 + store.length), completed: false, sort_order: 0, created_at: w.clock(), updated_at: w.clock(), ...steps.find(([k]) => k === "insert")![1] };
      if (teamOf(row, table) !== TEAM) return { data: null, error: { code: "42501", message: "new row violates row-level security policy" } };
      store.push(row); w.events.push(`INSERT ${row.id}`); match = [row];
    } else if (op === "update") {
      for (const r of match) { Object.assign(r, steps.find(([k]) => k === "update")![1], { updated_at: w.clock() }); w.events.push(`UPDATE ${r.id}`); }
    } else if (op === "delete") {
      for (const r of match) { store.splice(store.indexOf(r), 1); w.events.push(`DELETE ${r.id}`); }
    } else {
      const order = steps.find(([k]) => k === "order");
      if (order) match = [...match].sort((x, y) => (order[2]?.ascending === false ? y[order[1]] - x[order[1]] : x[order[1]] - y[order[1]]));
      const limit = steps.find(([k]) => k === "limit");
      if (limit) match = match.slice(0, limit[1]);
    }
    return { data: single ? match[0] ?? null : match.map((r) => ({ ...r })), error: null };
  };
  const chain = (table: string, steps: any[][] = []): any => new Proxy({}, {
    get: (_t, k: string) => k === "then"
      ? (ok: any, ko: any) => Promise.resolve(resolve(table, steps)).then(ok, ko)
      : (...args: any[]) => chain(table, [...steps, [k, ...args]]),
  });
  const keys = new Map<string, any>();
  const client = {
    from: (table: string) => chain(table),
    rpc: async (fn: string, args: any) => {
      rpcs.push({ fn, args });
      const k = `${args.p_idempotency_key}`;
      if (keys.has(k)) {
        if (keys.get(k).hash !== args.p_request_hash) return { data: null, error: { code: "P0001", message: "IDEMPOTENCY_CONFLICT: a chave já foi usada com outro conteúdo" } };
        return { data: { replayed: true, result: { row: keys.get(k).row }, recorded_at: "2026-12-29T15:00:00.000Z", expires_at: "2027-01-05T15:00:00.000Z" }, error: null };
      }
      const made = resolve("demand_subtasks", [["insert", args.p_args.row]]);
      if (made.error) return made;
      keys.set(k, { hash: args.p_request_hash, row: (made.data as any[])[0] });
      return { data: { replayed: false, result: { row: (made.data as any[])[0] }, recorded_at: "2026-12-29T15:00:00.000Z", expires_at: "2027-01-05T15:00:00.000Z" }, error: null };
    },
  };
  vi.mocked(sb).mockReturnValue(client as any);
  return { rpcs };
}

let w: World;
beforeEach(() => { w = seed(); vi.mocked(sb).mockReset(); });
const items = (demand: string) => w.demand_subtasks.filter((s) => s.demand_id === demand);
const get = (id: string) => w.demand_subtasks.find((s) => s.id === id)!;

describe("título", () => {
  it("remove espaços das pontas e devolve null quando sobra vazio", () => {
    expect(cleanTitle("  Revisar texto  ")).toBe("Revisar texto");
    expect(cleanTitle("Revisar  texto")).toBe("Revisar  texto");
    for (const blank of ["", " ", "   ", "\t\n ", "\u00a0 "]) expect(cleanTitle(blank)).toBeNull();
  });
});

describe("create_subtask", () => {
  it("cria no fim da lista, com o título sem espaços nas pontas e ligado à demanda pedida", async () => {
    mockDb(w);
    const r = await run(createSubtaskTool, { demand_id: D.aberta, title: "  Novo item  " });
    expect(strip(r)).toMatchObject({ operation: "create", subtask: { demand_id: D.aberta, title: "Novo item", sort_order: 5, completed: false }, idempotency: { protected: false } });
    expect(items(D.aberta)).toHaveLength(3);
    expect(JSON.stringify(sc(r).warnings)).toContain("idempotency_key");
  });

  it("primeiro item de uma demanda fica na posição 0 e o seguinte na 1", async () => {
    mockDb(w);
    expect(sc(await run(createSubtaskTool, { demand_id: D.vazia, title: "Primeiro" })).subtask.sort_order).toBe(0);
    expect(sc(await run(createSubtaskTool, { demand_id: D.vazia, title: "Segundo" })).subtask.sort_order).toBe(1);
  });

  it.each([[""], ["   "], ["\t\n"]])("título em branco (%j) é recusado sem tocar no banco", async (title) => {
    mockDb(w);
    const r = await run(createSubtaskTool, { demand_id: D.aberta, title, idempotency_key: "chave-0001" });
    expect(sc(r).domain_code).toBe("VALIDATION");
    expect(sc(r).detail).toMatch(/em branco.*Nada foi criado/);
    expect(vi.mocked(sb)).not.toHaveBeenCalled();
    expect(w.events).toEqual([]);
  });

  it.each([
    ["demanda de outra equipe", D.invisivel, "NOT_FOUND"],
    ["demanda inexistente", D.inexistente, "NOT_FOUND"],
    ["demanda na lixeira", D.lixeira, "VALIDATION"],
  ])("%s: recusado, nada criado", async (_n, demand_id, code) => {
    const db = mockDb(w);
    const r = await run(createSubtaskTool, { demand_id, title: "Item", idempotency_key: "chave-0002" });
    expect(sc(r).domain_code).toBe(code);
    expect(db.rpcs).toHaveLength(0);
    expect(w.events).toEqual([]);
  });

  it("outra equipe e inexistente respondem igual", async () => {
    mockDb(w);
    expect(strip(await run(createSubtaskTool, { demand_id: D.invisivel, title: "Item" }))).toEqual(strip(await run(createSubtaskTool, { demand_id: D.inexistente, title: "Item" })));
  });

  it("repetir com a mesma chave mantém um item; espaços nas pontas não mudam a intenção", async () => {
    const db = mockDb(w);
    const first = await run(createSubtaskTool, { demand_id: D.vazia, title: "Item único", idempotency_key: "chave-0003" });
    const again = await run(createSubtaskTool, { demand_id: D.vazia, title: "  Item único ", idempotency_key: "chave-0003" });
    expect(sc(first).idempotency).toMatchObject({ protected: true, replayed: false });
    expect(sc(again).idempotency.replayed).toBe(true);
    expect(sc(again).subtask).toEqual(sc(first).subtask);
    expect(items(D.vazia)).toHaveLength(1);
    expect(db.rpcs[0].args.p_args.row).toEqual({ demand_id: D.vazia, title: "Item único", sort_order: 0 });
    expect(db.rpcs[0].args.p_team_id).toBe(TEAM);
  });

  it("a mesma chave com outro título é conflito e não cria", async () => {
    mockDb(w);
    await run(createSubtaskTool, { demand_id: D.vazia, title: "Item único", idempotency_key: "chave-0004" });
    const other = await run(createSubtaskTool, { demand_id: D.vazia, title: "Outro item", idempotency_key: "chave-0004" });
    expect(sc(other).domain_code).toBe("CONFLICT");
    expect(items(D.vazia)).toHaveLength(1);
  });

  it("falha ao ler a posição não vira posição 0: nada é criado", async () => {
    mockDb(w, { fail: { table: "demand_subtasks", op: "select", error: { code: "57014", message: "canceling statement due to statement timeout" } } });
    const r = await run(createSubtaskTool, { demand_id: D.aberta, title: "Item" });
    expect(r.isError).toBe(true);
    expect(w.events).toEqual([]);
  });
});

describe("toggle_subtask", () => {
  it("define o estado pedido e, repetido, não grava de novo", async () => {
    mockDb(w);
    const first = await run(toggleSubtaskTool, { subtask_id: S.a, completed: true });
    const stamp = get(S.a).updated_at;
    const again = await run(toggleSubtaskTool, { subtask_id: S.a, completed: true });
    const third = await run(toggleSubtaskTool, { subtask_id: S.a, completed: true });
    expect(strip(first)).toMatchObject({ effect: "confirmed", subtask: { id: S.a, completed: true } });
    expect(strip(again)).toMatchObject({ effect: "already_applied", subtask: { id: S.a, completed: true } });
    expect(strip(third)).toEqual(strip(again));
    expect(get(S.a).updated_at).toBe(stamp);
    expect(w.events).toEqual([`UPDATE ${S.a}`]);
  });

  it("é estado desejado, não inversão: pedir 'concluída' para quem já está concluída não reabre", async () => {
    mockDb(w);
    const r = await run(toggleSubtaskTool, { subtask_id: S.b, completed: true });
    expect(sc(r).effect).toBe("already_applied");
    expect(get(S.b).completed).toBe(true);
    expect(w.events).toEqual([]);
    expect(sc(await run(toggleSubtaskTool, { subtask_id: S.b, completed: false }))).toMatchObject({ effect: "confirmed", subtask: { completed: false } });
  });

  it("outra chamada aplicou o mesmo estado entre a leitura e a gravação: já aplicado, um evento só", async () => {
    let done = false;
    mockDb(w, { before: (t, op, world) => { if (t === "demand_subtasks" && op === "update" && !done) { done = true; Object.assign(get(S.a), { completed: true }); world.events.push(`UPDATE ${S.a}`); } } });
    const r = await run(toggleSubtaskTool, { subtask_id: S.a, completed: true });
    expect(sc(r).effect).toBe("already_applied");
    expect(w.events).toEqual([`UPDATE ${S.a}`]);
  });

  it("subtarefa de outra equipe e inexistente: mesma recusa, sem gravar", async () => {
    mockDb(w);
    const a = await run(toggleSubtaskTool, { subtask_id: S.alheia, completed: true });
    const b = await run(toggleSubtaskTool, { subtask_id: S.inexistente, completed: true });
    expect(sc(a)).toMatchObject({ domain_code: "NOT_FOUND", effect: "none" });
    expect(strip(a)).toEqual(strip(b));
    expect(get(S.alheia).completed).toBe(false);
  });
});

describe("update_subtask", () => {
  it("troca só o título e preserva ID, demanda, posição e conclusão", async () => {
    mockDb(w);
    const before = { ...get(S.b) };
    const r = await run(updateSubtaskTool, { subtask_id: S.b, title: "  Item B revisado " });
    expect(strip(r)).toMatchObject({ effect: "confirmed", subtask: { id: S.b, title: "Item B revisado" } });
    const { title: _t, updated_at: _u, ...rest } = get(S.b);
    const { title: _t0, updated_at: _u0, ...rest0 } = before;
    expect(rest).toEqual(rest0);
    expect(w.demand_subtasks).toHaveLength(3);
  });

  it("o mesmo título (com ou sem espaços nas pontas) não grava", async () => {
    mockDb(w);
    const r = await run(updateSubtaskTool, { subtask_id: S.a, title: " Item A " });
    expect(sc(r).effect).toBe("already_applied");
    expect(w.events).toEqual([]);
  });

  it("título em branco é recusado e o item fica como estava", async () => {
    mockDb(w);
    const r = await run(updateSubtaskTool, { subtask_id: S.a, title: "   " });
    expect(sc(r).domain_code).toBe("VALIDATION");
    expect(sc(r).detail).toContain("A subtarefa não foi alterada.");
    expect(get(S.a).title).toBe("Item A");
    expect(vi.mocked(sb)).not.toHaveBeenCalled();
  });

  it("subtarefa de outra equipe: recusa igual à inexistente, título intacto", async () => {
    mockDb(w);
    const a = await run(updateSubtaskTool, { subtask_id: S.alheia, title: "Tomado" });
    expect(strip(a)).toEqual(strip(await run(updateSubtaskTool, { subtask_id: S.inexistente, title: "Tomado" })));
    expect(get(S.alheia).title).toBe("Item de outra equipe");
  });

  it("gravação que não devolve linha (regra de acesso) não é confirmada", async () => {
    mockDb(w, { before: (t, op, world) => { if (t === "demand_subtasks" && op === "update") world.demands.find((d) => d.id === D.aberta)!.team_id = OUTRA_EQUIPE; } });
    const r = await run(updateSubtaskTool, { subtask_id: S.a, title: "Outro" });
    expect(sc(r)).toMatchObject({ domain_code: "NOT_FOUND", effect: "none" });
  });
});

describe("delete_subtask", () => {
  it("exclui só o item pedido e devolve o item afetado e a demanda", async () => {
    mockDb(w);
    const r = await run(deleteSubtaskTool, { subtask_id: S.a });
    expect(strip(r)).toMatchObject({ operation: "delete", effect: "confirmed", deleted_id: S.a, demand_id: D.aberta, deleted_count: 1, subtask: { id: S.a, title: "Item A", demand_id: D.aberta } });
    expect(items(D.aberta).map((s) => s.id)).toEqual([S.b]);
    expect(w.events).toEqual([`DELETE ${S.a}`]);
  });

  it("repetir não declara outra exclusão", async () => {
    mockDb(w);
    await run(deleteSubtaskTool, { subtask_id: S.a });
    const again = await run(deleteSubtaskTool, { subtask_id: S.a });
    expect(sc(again)).toMatchObject({ domain_code: "NOT_FOUND", effect: "none" });
    expect(sc(again).deleted_id).toBeUndefined();
    expect(w.events).toEqual([`DELETE ${S.a}`]);
  });

  it("subtarefa de outra equipe: recusa igual à inexistente e o item continua lá", async () => {
    mockDb(w);
    const a = await run(deleteSubtaskTool, { subtask_id: S.alheia });
    expect(strip(a)).toEqual(strip(await run(deleteSubtaskTool, { subtask_id: S.inexistente })));
    expect(w.demand_subtasks.some((s) => s.id === S.alheia)).toBe(true);
  });

  it("erro do banco não é confirmado nem repassa texto interno", async () => {
    mockDb(w, { fail: { table: "demand_subtasks", op: "delete", error: { code: "XX000", message: "relation \"demand_subtasks\" violates constraint" } } });
    const r = await run(deleteSubtaskTool, { subtask_id: S.a });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(sc(r))).not.toMatch(/demand_subtasks|constraint/);
    expect(w.demand_subtasks).toHaveLength(3);
  });
});

describe("ciclo completo", () => {
  it("criar (com repetição) → concluir duas vezes → renomear → excluir duas vezes: itens e eventos conferem", async () => {
    mockDb(w);
    const made = await run(createSubtaskTool, { demand_id: D.vazia, title: "Ciclo", idempotency_key: "chave-ciclo-1" });
    await run(createSubtaskTool, { demand_id: D.vazia, title: "Ciclo", idempotency_key: "chave-ciclo-1" });
    const id = sc(made).subtask.id;
    await run(toggleSubtaskTool, { subtask_id: id, completed: true });
    await run(toggleSubtaskTool, { subtask_id: id, completed: true });
    await run(updateSubtaskTool, { subtask_id: id, title: "Ciclo revisado" });
    await run(updateSubtaskTool, { subtask_id: id, title: "Ciclo revisado" });
    expect(items(D.vazia)).toHaveLength(1);
    await run(deleteSubtaskTool, { subtask_id: id });
    await run(deleteSubtaskTool, { subtask_id: id });
    expect(items(D.vazia)).toHaveLength(0);
    expect(w.events).toEqual([`INSERT ${id}`, `UPDATE ${id}`, `UPDATE ${id}`, `DELETE ${id}`]);
  });
});
