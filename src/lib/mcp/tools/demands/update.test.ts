import { afterEach, describe, expect, it, vi } from "vitest";
import { rescheduleDemandTool, updateDemandTool } from "./index";
import { sb } from "../../_shared/supabase";
import { RESTRICTED_TOOLS } from "../../_shared/restrictions";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-10 — prazo original protegido e edição de demandas com efeito confirmado.
 *
 * Banco em memória com as regras do produto: a pessoa só enxerga demandas dos seus quadros;
 * toda gravação que muda `due_date` gera um evento em `history` (gatilho do banco), com a
 * justificativa só quando veio pela função `reschedule_demand`; `original_due_date` nunca
 * é reescrito; o prazo é guardado como o fim do dia em UTC.
 */

const USER = "10000000-0000-4000-8000-000000000101";
const VISIBLE = "d0000010-0000-4000-8000-000000000001";
const NO_DEADLINE = "d0000010-0000-4000-8000-000000000002";
const INVISIBLE = "d0000010-0000-4000-8000-000000000003";
const MISSING = "d0000010-0000-4000-8000-000000000404";
const SERVICE = "50000010-0000-4000-8000-000000000001";

const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;
const run = (tool: any, input: any) => tool.handler(input, ctx);
const endOfDay = (day: string) => `${day}T23:59:59+00:00`;

type Row = {
  id: string; title: string; description: string | null; priority: string; service_id: string | null;
  due_date: string | null; original_due_date: string | null; board_id: string; visible: boolean;
};
type Event = { demand_id: string; previous_due_date: string | null; new_due_date: string | null; reason: string | null };

function seed(): Row[] {
  const base = { description: "Texto fictício", priority: "média", service_id: null, board_id: "b0000010-0000-4000-8000-000000000001" };
  return [
    { ...base, id: VISIBLE, title: "Demanda fictícia A", due_date: endOfDay("2027-01-20"), original_due_date: endOfDay("2027-01-10"), visible: true },
    { ...base, id: NO_DEADLINE, title: "Demanda fictícia sem prazo", due_date: null, original_due_date: null, visible: true },
    { ...base, id: INVISIBLE, title: "Demanda de outra equipe", due_date: endOfDay("2027-01-20"), original_due_date: endOfDay("2027-01-20"), visible: false },
  ];
}

type Fail = { op: "select" | "update" | "rpc"; error: { code?: string; message: string } };

function mockDb(rows: Row[], opts: { fail?: Fail; denyWrites?: boolean } = {}) {
  const history: Event[] = [{ demand_id: VISIBLE, previous_due_date: endOfDay("2027-01-10"), new_due_date: endOfDay("2027-01-20"), reason: "Mudança anterior" }];
  const writes: Array<{ via: "update" | "rpc"; id: string; patch: any }> = [];
  const calls: Array<{ target: string; steps: any[][]; args?: any }> = [];

  /** Gatilhos do banco: normaliza o prazo, congela o original e registra a mudança. */
  const write = (r: Row, patch: any, reason: string | null) => {
    const before = r.due_date;
    Object.assign(r, patch);
    if (r.due_date) r.due_date = endOfDay(r.due_date.substring(0, 10));
    if (!r.original_due_date) r.original_due_date = before;
    if (r.due_date !== before) history.push({ demand_id: r.id, previous_due_date: before, new_due_date: r.due_date, reason });
  };

  const table = (call: (typeof calls)[number]) => {
    if (call.target !== "demands") throw new Error(`Leitura não prevista: ${call.target}`);
    const op = call.steps.find(([k]) => k === "update" || k === "delete" || k === "insert")?.[0] ?? "select";
    if (opts.fail?.op === op) return { data: null, error: opts.fail.error };
    if (op !== "select" && op !== "update") throw new Error(`Gravação não prevista: ${op}`);
    const returning = op === "select" || call.steps.some(([k]) => k === "select");
    const single = call.steps.some(([k]) => k === "maybeSingle");
    let match = rows.filter((r) => r.visible);
    for (const [k, col, val] of call.steps) if (k === "eq") match = match.filter((r: any) => r[col] === val);
    if (op === "update") {
      if (opts.denyWrites) match = [];
      const patch = call.steps.find(([k]) => k === "update")![1];
      for (const r of match) { write(r, patch, null); writes.push({ via: "update", id: r.id, patch }); }
    }
    const out = match.map(({ visible: _v, ...r }) => ({ ...r }));
    if (!returning) return { data: null, error: null };
    return { data: single ? out[0] ?? null : out, error: null };
  };

  const rpc = (name: string, args: any) => {
    if (name !== "reschedule_demand") throw new Error(`Função não prevista: ${name}`);
    if (opts.fail?.op === "rpc") return { data: null, error: opts.fail.error };
    const r = rows.find((x) => x.id === args.p_demand_id);
    if (!r) return { data: null, error: { code: "P0001", message: "Demanda não encontrada" } };
    if (!r.visible) return { data: null, error: { code: "P0001", message: "Sem permissão para alterar o prazo desta demanda" } };
    if (!args.p_reason || args.p_reason.trim().length < 3) return { data: null, error: { code: "P0001", message: "Informe a justificativa da mudança de prazo" } };
    write(r, { due_date: args.p_new_due_date }, args.p_reason.trim());
    writes.push({ via: "rpc", id: r.id, patch: { due_date: args.p_new_due_date } });
    return {
      data: { demand_id: r.id, original_due_date: r.original_due_date, new_due_date: args.p_new_due_date, reschedule_count: history.filter((h) => h.demand_id === r.id).length },
      error: null,
    };
  };

  const make = (target: string, args?: any) => {
    const call = { target, steps: [] as any[][], args };
    calls.push(call);
    const chain: any = new Proxy({}, {
      get(_t, key) {
        if (key === "then") return (res: any, rej: any) =>
          Promise.resolve().then(() => (target.startsWith("rpc/") ? rpc(target.slice(4), args) : table(call))).then(res, rej);
        return (...a: any[]) => { call.steps.push([key, ...a]); return chain; };
      },
    });
    return chain;
  };
  vi.mocked(sb).mockReturnValue({ from: (t: string) => make(t), rpc: (n: string, a: any) => make(`rpc/${n}`, a) } as any);
  const row = (id: string) => rows.find((r) => r.id === id)!;
  const events = (id: string) => history.filter((h) => h.demand_id === id);
  return { writes, calls, rows, history, row, events };
}

const strip = (r: any) => {
  const { generated_at: _g, ...rest } = r.structuredContent ?? {};
  return { isError: r.isError === true, text: r.content?.[0]?.text, ...rest };
};
const snapshot = (db: ReturnType<typeof mockDb>) => JSON.stringify({ rows: db.rows, history: db.history });

afterEach(() => vi.clearAllMocks());

describe("MCP-10 — update_demand: edição isolada com efeito confirmado", () => {
  it("a rota saiu da trava P0 nesta issue", () => {
    expect(Object.keys(RESTRICTED_TOOLS)).not.toContain("update_demand");
  });

  it("editar só o título devolve o registro atualizado e não toca no prazo", async () => {
    const db = mockDb(seed());
    const r = await run(updateDemandTool, { demand_id: VISIBLE, title: "Novo título fictício" });
    expect(r.isError).not.toBe(true);
    expect(r.structuredContent).toMatchObject({ success: true, operation: "update", effect: "confirmed" });
    expect(r.structuredContent.demand).toMatchObject({ id: VISIBLE, title: "Novo título fictício", due_date: endOfDay("2027-01-20"), original_due_date: endOfDay("2027-01-10") });
    expect(db.writes).toEqual([{ via: "update", id: VISIBLE, patch: { title: "Novo título fictício" } }]);
    expect(db.events(VISIBLE)).toHaveLength(1);
  });

  it("editar só a descrição ou só a prioridade grava apenas esse campo, com a prioridade no valor do banco", async () => {
    const db = mockDb(seed());
    const d = await run(updateDemandTool, { demand_id: VISIBLE, description: "Outra descrição" });
    const p = await run(updateDemandTool, { demand_id: VISIBLE, priority: "high" });
    expect(d.structuredContent.demand.description).toBe("Outra descrição");
    expect(p.structuredContent.demand.priority).toBe("alta");
    expect(db.writes.map((w) => w.patch)).toEqual([{ description: "Outra descrição" }, { priority: "alta" }]);
    expect(db.events(VISIBLE)).toHaveLength(1);
  });

  it("sem linha alterada não anuncia sucesso (política recusa a gravação)", async () => {
    const db = mockDb(seed(), { denyWrites: true });
    const r = await run(updateDemandTool, { demand_id: VISIBLE, title: "Novo título fictício" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(db.row(VISIBLE).title).toBe("Demanda fictícia A");
  });

  it("alvo invisível e alvo inexistente recebem a mesma resposta, sem gravação e sem chamar a função de prazo", async () => {
    const db = mockDb(seed());
    const input = { title: "Tentativa", due_date: "2027-03-01", due_date_reason: "Pedido do cliente" };
    const hidden = await run(updateDemandTool, { demand_id: INVISIBLE, ...input });
    const absent = await run(updateDemandTool, { demand_id: MISSING, ...input });
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(JSON.stringify(hidden)).not.toContain("outra equipe");
    expect(db.writes).toEqual([]);
    expect(db.calls.some((c) => c.target.startsWith("rpc/"))).toBe(false);
  });

  it("repetir uma edição já aplicada não grava de novo e informa estado já aplicado", async () => {
    const db = mockDb(seed());
    const r = await run(updateDemandTool, { demand_id: VISIBLE, title: "Demanda fictícia A", priority: "medium", due_date: "2027-01-20" });
    expect(r.isError).not.toBe(true);
    expect(r.structuredContent).toMatchObject({ success: true, effect: "already_applied" });
    expect(r.structuredContent.demand.id).toBe(VISIBLE);
    expect(db.writes).toEqual([]);
  });

  it("falha do banco na gravação aparece como erro", async () => {
    const db = mockDb(seed(), { fail: { op: "update", error: { code: "XX000", message: "falha simulada" } } });
    const r = await run(updateDemandTool, { demand_id: VISIBLE, title: "Novo título fictício" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.success).toBe(false);
    expect(db.row(VISIBLE).title).toBe("Demanda fictícia A");
  });

  it("pedido sem campo para alterar é recusado sem consultar o banco", async () => {
    const db = mockDb(seed());
    const empty = await run(updateDemandTool, { demand_id: VISIBLE });
    const onlyReason = await run(updateDemandTool, { demand_id: VISIBLE, due_date_reason: "Pedido do cliente" });
    for (const r of [empty, onlyReason]) expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.calls).toEqual([]);
  });
});

describe("MCP-10 — update_demand: regra de prazo", () => {
  it("edição mista com prazo sem motivo é recusada inteira: título, prioridade e prazo ficam como estavam", async () => {
    const db = mockDb(seed());
    const before = snapshot(db);
    const r = await run(updateDemandTool, { demand_id: VISIBLE, title: "Novo título fictício", priority: "urgent", due_date: "2027-02-15" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/due_date_reason/);
    expect(r.structuredContent.detail).toMatch(/reschedule_demand/);
    expect(db.writes).toEqual([]);
    expect(snapshot(db)).toBe(before);
  });

  it("motivo curto demais conta como ausente", async () => {
    const db = mockDb(seed());
    const r = await run(updateDemandTool, { demand_id: VISIBLE, due_date: "2027-02-15", due_date_reason: " a " });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.writes).toEqual([]);
  });

  it("limpar o prazo obrigatório é recusado sem modificar os outros campos do pedido", async () => {
    const db = mockDb(seed());
    const before = snapshot(db);
    const r = await run(updateDemandTool, { demand_id: VISIBLE, description: "Outra descrição", due_date: null, due_date_reason: "Sem data" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.writes).toEqual([]);
    expect(snapshot(db)).toBe(before);
  });

  it("mudança justificada vai pela função de negócio e gera exatamente um evento de histórico", async () => {
    const db = mockDb(seed());
    const before = db.events(VISIBLE).length;
    const r = await run(updateDemandTool, { demand_id: VISIBLE, due_date: "2027-02-15", due_date_reason: "  Cliente pediu mais prazo  " });
    expect(r.isError).not.toBe(true);
    expect(r.structuredContent).toMatchObject({ success: true, operation: "update", effect: "confirmed" });
    expect(r.structuredContent.demand).toMatchObject({ id: VISIBLE, due_date: endOfDay("2027-02-15"), original_due_date: endOfDay("2027-01-10") });
    expect(r.structuredContent.deadline).toMatchObject({
      previous_due_date: endOfDay("2027-01-20"), new_due_date: endOfDay("2027-02-15"),
      original_due_date: endOfDay("2027-01-10"), reason: "Cliente pediu mais prazo", reschedule_count: 2,
    });
    expect(db.writes).toEqual([{ via: "rpc", id: VISIBLE, patch: { due_date: "2027-02-15" } }]);
    expect(db.events(VISIBLE).length).toBe(before + 1);
    expect(db.events(VISIBLE).at(-1)).toEqual({ demand_id: VISIBLE, previous_due_date: endOfDay("2027-01-20"), new_due_date: endOfDay("2027-02-15"), reason: "Cliente pediu mais prazo" });
  });

  it("o prazo inicial é preservado depois de várias mudanças", async () => {
    const db = mockDb(seed());
    await run(updateDemandTool, { demand_id: VISIBLE, due_date: "2027-02-15", due_date_reason: "Primeira renegociação" });
    await run(updateDemandTool, { demand_id: VISIBLE, due_date: "2027-03-01", due_date_reason: "Segunda renegociação" });
    expect(db.row(VISIBLE).original_due_date).toBe(endOfDay("2027-01-10"));
    expect(db.events(VISIBLE).map((e) => e.reason)).toEqual(["Mudança anterior", "Primeira renegociação", "Segunda renegociação"]);
  });

  it("prazo justificado junto com outros campos é recusado com instrução, sem gravação parcial", async () => {
    const db = mockDb(seed());
    const before = snapshot(db);
    const r = await run(updateDemandTool, { demand_id: VISIBLE, title: "Novo título fictício", due_date: "2027-02-15", due_date_reason: "Cliente pediu mais prazo" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/chamada/i);
    expect(db.writes).toEqual([]);
    expect(snapshot(db)).toBe(before);
  });

  it("a mesma data do prazo atual não é mudança: edita os outros campos sem evento e sem motivo", async () => {
    const db = mockDb(seed());
    const r = await run(updateDemandTool, { demand_id: VISIBLE, title: "Novo título fictício", due_date: "2027-01-20" });
    expect(r.structuredContent).toMatchObject({ success: true, effect: "confirmed" });
    expect(db.writes).toEqual([{ via: "update", id: VISIBLE, patch: { title: "Novo título fictício" } }]);
    expect(db.events(VISIBLE)).toHaveLength(1);
  });

  it("demanda sem prazo recebe o primeiro prazo sem justificativa, como no aplicativo", async () => {
    const db = mockDb(seed());
    const r = await run(updateDemandTool, { demand_id: NO_DEADLINE, due_date: "2027-02-01", title: "Com prazo" });
    expect(r.structuredContent).toMatchObject({ success: true, effect: "confirmed" });
    expect(r.structuredContent.demand).toMatchObject({ title: "Com prazo", due_date: endOfDay("2027-02-01") });
    expect(db.writes.map((w) => w.via)).toEqual(["update"]);
  });

  it("limpar o prazo de uma demanda que já não tem prazo não grava nada", async () => {
    const db = mockDb(seed());
    const r = await run(updateDemandTool, { demand_id: NO_DEADLINE, due_date: null });
    expect(r.structuredContent).toMatchObject({ success: true, effect: "already_applied" });
    expect(db.writes).toEqual([]);
  });

  it("falha da função de prazo aparece como erro e o prazo fica como estava", async () => {
    const db = mockDb(seed(), { fail: { op: "rpc", error: { code: "XX000", message: "falha simulada" } } });
    const before = snapshot(db);
    const r = await run(updateDemandTool, { demand_id: VISIBLE, due_date: "2027-02-15", due_date_reason: "Cliente pediu mais prazo" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.success).toBe(false);
    expect(snapshot(db)).toBe(before);
  });

  it("recusa de permissão da função de prazo vira a recusa genérica", async () => {
    mockDb(seed(), { fail: { op: "rpc", error: { code: "P0001", message: "Sem permissão para alterar o prazo desta demanda" } } });
    const r = await run(updateDemandTool, { demand_id: VISIBLE, due_date: "2027-02-15", due_date_reason: "Cliente pediu mais prazo" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
  });
});

describe("MCP-10 — reschedule_demand continua sendo a ferramenta dedicada", () => {
  const rpcs = (db: ReturnType<typeof mockDb>) => db.calls.filter((c) => c.target === "rpc/reschedule_demand");

  it("envia a justificativa à função de negócio e mantém o campo result", async () => {
    const db = mockDb(seed());
    const r = await run(rescheduleDemandTool, { demand_id: VISIBLE, new_due_date: "2027-02-15", reason: "Cliente pediu mais prazo" });
    expect(r.structuredContent).toMatchObject({ success: true, operation: "update", effect: "confirmed" });
    expect(r.structuredContent.result).toMatchObject({ demand_id: VISIBLE, reschedule_count: 2 });
    expect(rpcs(db)).toHaveLength(1);
    expect(rpcs(db)[0].args).toEqual({ p_demand_id: VISIBLE, p_new_due_date: "2027-02-15", p_reason: "Cliente pediu mais prazo" });
    expect(db.events(VISIBLE)).toHaveLength(2);
  });

  it("demanda que a conta não enxerga nunca chega à função de negócio; resposta igual à de inexistente", async () => {
    const db = mockDb(seed());
    const before = snapshot(db);
    const input = { new_due_date: "2027-02-15", reason: "Cliente pediu mais prazo" };
    const hidden = await run(rescheduleDemandTool, { demand_id: INVISIBLE, ...input });
    const absent = await run(rescheduleDemandTool, { demand_id: MISSING, ...input });
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(rpcs(db)).toHaveLength(0);
    expect(snapshot(db)).toBe(before);
  });

  it("a mesma data do prazo atual não gera evento nem confirma mudança", async () => {
    const db = mockDb(seed());
    const r = await run(rescheduleDemandTool, { demand_id: VISIBLE, new_due_date: "2027-01-20", reason: "Cliente pediu mais prazo" });
    expect(r.structuredContent).toMatchObject({ success: true, effect: "already_applied" });
    expect(rpcs(db)).toHaveLength(0);
    expect(db.events(VISIBLE)).toHaveLength(1);
  });

  it("recusa da função de negócio vira a recusa genérica", async () => {
    mockDb(seed(), { fail: { op: "rpc", error: { code: "P0001", message: "Sem permissão para alterar o prazo desta demanda" } } });
    const r = await run(rescheduleDemandTool, { demand_id: VISIBLE, new_due_date: "2027-02-15", reason: "Cliente pediu mais prazo" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
  });
});
