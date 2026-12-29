import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { demandDeadlineHistoryTool, getDemandTool, rescheduleDemandTool } from "./index";
import { assigneeState, historyView, ASSIGNEES_UNAVAILABLE, HISTORY_NOT_VISIBLE, HISTORY_UNAVAILABLE, NO_RESPONSIBLE } from "./detail";
import { isCalendarDay } from "../../_shared/zod-common";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-26 — detalhe e histórico de prazo verificáveis.
 *
 * Banco em memória com as regras do produto: prazo guardado como fim do dia em UTC; toda mudança de
 * `due_date` gera um evento (gatilho), com a justificativa quando veio pela função `reschedule_demand`;
 * gravar o mesmo dia não gera evento; a função protegida (`mcp_idempotent_write`, ramo da MCP-26) confere
 * o prazo atual, muda e registra a chave em uma transação. Só dados fictícios.
 */
const USER = "10000000-0000-4000-8000-000000000101";
const DEMAND = "d0000026-0000-4000-8000-000000000001";
const BOARD = "b0000026-0000-4000-8000-000000000001";
const TEAM = "a0000026-0000-4000-8000-000000000001";
const P1 = "10000000-0000-4000-8000-000000000201", P2 = "10000000-0000-4000-8000-000000000202";
const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;
const run = (tool: any, input: any) => tool.handler(input, ctx);
const sc = (r: any) => r.structuredContent;
const end = (day: string) => `${day}T23:59:59+00:00`;
const FAIL = { data: null, error: { code: "SIM", message: "falha simulada" } };

type Event = { id: string; demand_id: string; previous_due_date: string | null; new_due_date: string | null; reason: string | null; changed_by: string | null; created_at: string };
type Opts = {
  demand?: Record<string, unknown> | null; demandError?: boolean;
  assignees?: unknown; assigneesThrow?: boolean;
  events?: Event[]; eventsError?: boolean; eventsTotal?: number;
  member?: boolean | "error"; overdue?: boolean | "error" | "missing";
  /** ramo da MCP-26 instalado na função protegida */
  branch?: boolean;
};

function db(opts: Opts = {}) {
  const demand: any = opts.demand === null ? null : {
    id: DEMAND, title: "Demanda fictícia", board_id: BOARD, team_id: TEAM, board_sequence_number: 7, archived: false, delivered_at: null,
    assigned_to: null, is_overdue: false, due_date: end("2027-01-10"), original_due_date: end("2027-01-10"), ...opts.demand,
  };
  const events: Event[] = [...(opts.events ?? [])];
  const keys = new Map<string, { hash: string; result: any }>();
  const calls: Array<{ target: string; steps: any[][]; args?: any }> = [];
  let seq = events.length;

  /** Gatilhos: normaliza, e registra o evento só quando o dia muda. */
  const setDue = (day: string, reason: string | null) => {
    const before = demand.due_date; const after = end(day);
    demand.due_date = after;
    if (after !== before) {
      seq++;
      events.push({ id: `e0000026-0000-4000-8000-${String(seq).padStart(12, "0")}`, demand_id: DEMAND, previous_due_date: before, new_due_date: after, reason, changed_by: USER, created_at: `2027-01-01T10:00:${String(seq).padStart(2, "0")}+00:00` });
    }
  };
  const reschedule = (args: any) => {
    setDue(String(args.p_new_due_date).substring(0, 10), args.p_reason);
    return { demand_id: DEMAND, original_due_date: demand.original_due_date, new_due_date: args.p_new_due_date, reschedule_count: events.length };
  };

  const resolve = (call: (typeof calls)[number]) => {
    const t = call.target;
    if (t === "demands") {
      if (opts.demandError) return FAIL;
      const hit = demand && call.steps.some(([k, c, v]) => k === "eq" && c === "id" && v === demand.id);
      return { data: hit ? { ...demand } : null, error: null };
    }
    if (t === "demand_assignees") {
      if (opts.assigneesThrow) throw new Error("rede indisponível");
      return opts.assignees === "error" ? FAIL : { data: opts.assignees ?? [], error: null };
    }
    if (t === "demand_due_date_changes") {
      if (opts.eventsError) return FAIL;
      const rows = [...events];
      // critérios de ordem na sequência em que foram pedidos
      const orders = call.steps.filter(([k]) => k === "order").map(([, col, o]) => [col as keyof Event, o?.ascending === false ? -1 : 1] as const);
      rows.sort((a, b) => { for (const [c, d] of orders) { const x = String(a[c]), y = String(b[c]); if (x !== y) return x < y ? -d : d; } return 0; });
      const limit = call.steps.find(([k]) => k === "limit")?.[1] ?? rows.length;
      return { data: rows.slice(0, limit), error: null, count: opts.eventsTotal ?? rows.length };
    }
    if (t === "rpc/is_board_member") return opts.member === "error" ? FAIL : { data: opts.member ?? true, error: null };
    if (t === "rpc/board_demand_facts") {
      if (opts.overdue === "error") return FAIL;
      return { data: opts.overdue === "missing" ? [] : [{ id: DEMAND, is_overdue_now: opts.overdue ?? false }], error: null };
    }
    if (t === "rpc/reschedule_demand") return { data: reschedule(call.args), error: null };
    if (t === "rpc/mcp_idempotent_write") {
      const a = call.args;
      if (!opts.branch) return { data: null, error: { code: "22023", message: "VALIDATION: operação sem proteção de idempotência" } };
      const k = a.p_idempotency_key as string | undefined;
      const found = k ? keys.get(k) : undefined;
      if (found) {
        if (found.hash !== a.p_request_hash) return { data: null, error: { code: "P0001", message: "IDEMPOTENCY_CONFLICT: a chave já foi usada com outro conteúdo" } };
        return { data: { replayed: true, result: found.result, recorded_at: "2027-01-01T10:00:00Z", expires_at: "2027-01-08T10:00:00Z" }, error: null };
      }
      const before = demand.due_date; const day = a.p_args.new_due_date;
      const result = before?.substring(0, 10) === day
        ? { effect: "already_applied", demand_id: DEMAND, original_due_date: demand.original_due_date, previous_due_date: before, new_due_date: before }
        : { ...reschedule({ p_new_due_date: day, p_reason: a.p_args.reason }), effect: "confirmed", previous_due_date: before, new_due_date: end(day), change_id: events[events.length - 1].id };
      if (k) keys.set(k, { hash: a.p_request_hash, result });
      return { data: { replayed: false, result, recorded_at: "2027-01-01T10:00:00Z", expires_at: k ? "2027-01-08T10:00:00Z" : null }, error: null };
    }
    throw new Error(`Chamada não prevista: ${t}`);
  };
  const chain = (target: string, args?: any) => {
    const call = { target, steps: [] as any[][], args }; calls.push(call);
    const builder: any = new Proxy({}, { get: (_t, name: string) => name === "then"
      ? (ok: (v: any) => void, ko: (e: any) => void) => { try { ok(resolve(call)); } catch (e) { ko(e); } }
      : (...a: any[]) => { call.steps.push([name, ...a]); return builder; } });
    return builder;
  };
  vi.mocked(sb).mockReturnValue({ from: (t: string) => chain(t), rpc: (n: string, a: any) => chain(`rpc/${n}`, a) } as any);
  return { demand, events, calls, rpcs: (n: string) => calls.filter((c) => c.target === `rpc/${n}`) };
}
afterEach(() => vi.clearAllMocks());

const person = (id: string, primary: boolean) => ({ user_id: id, is_primary: primary, profiles: { id, full_name: "Pessoa fictícia", avatar_url: null } });

describe("MCP-26 — get_demand separa ausência, erro parcial e demanda indisponível", () => {
  it("com responsável: ok, sem aviso, e a lista completa", async () => {
    db({ assignees: [person(P2, false), person(P1, true)] });
    const r = sc(await run(getDemandTool, { demand_id: DEMAND }));
    expect(r).toMatchObject({ assignees_status: "ok", partial: false, warnings: [], responsible: { user_id: P1 } });
    expect(r.assignees).toHaveLength(2);
  });

  it("ninguém vinculado (confirmado): lista vazia, situação none, sem parcial", async () => {
    db({ assignees: [] });
    expect(sc(await run(getDemandTool, { demand_id: DEMAND }))).toMatchObject({ assignees: [], responsible: null, assignees_status: "none", partial: false, warnings: [] });
  });

  it("participantes sem responsável marcado: no_responsible, com aviso e sem parcial", async () => {
    db({ assignees: [person(P2, false)] });
    const r = sc(await run(getDemandTool, { demand_id: DEMAND }));
    expect(r).toMatchObject({ assignees_status: "no_responsible", responsible: null, partial: false, warnings: [NO_RESPONSIBLE] });
    expect(r.assignees).toHaveLength(1);
  });

  for (const [label, opts] of [
    ["a leitura auxiliar falha", { assignees: "error" }],
    ["a leitura auxiliar lança exceção", { assigneesThrow: true }],
    ["a leitura volta vazia mas a demanda aponta um responsável", { assignees: [], demand: { assigned_to: P1 } }],
  ] as Array<[string, Opts]>) {
    it(`${label}: indisponível, nunca lista vazia — e o restante da demanda segue disponível`, async () => {
      db(opts);
      const res = await run(getDemandTool, { demand_id: DEMAND });
      const r = sc(res);
      expect(res.isError).toBeFalsy();
      expect(r).toMatchObject({ assignees: null, responsible: null, assignees_status: "unavailable", partial: true, demand: { id: DEMAND, title: "Demanda fictícia" } });
      expect(r.warnings).toEqual([ASSIGNEES_UNAVAILABLE]);
    });
  }

  it("demanda inexistente ou invisível: NOT_FOUND; falha na leitura principal: DB_ERROR — nenhuma devolve dados", async () => {
    db({ demand: null });
    const missing = await run(getDemandTool, { demand_id: DEMAND });
    expect(missing.isError).toBe(true);
    expect(sc(missing).error_code).toBe("NOT_FOUND");
    db({ demandError: true });
    const broken = await run(getDemandTool, { demand_id: DEMAND });
    expect(sc(broken).error_code).toBe("DB_ERROR");
    expect(broken.isError).toBe(true);
  });

  it("atraso pela regra do resumo, com a data de referência; sem resposta do resumo é null e parcial, nunca falso", async () => {
    db({ overdue: true, demand: { is_overdue: false } });
    const late = sc(await run(getDemandTool, { demand_id: DEMAND, timezone: "America/Fortaleza" }));
    expect(late.demand.is_overdue).toBe(true);
    expect(late.reference).toMatchObject({ timezone: "America/Fortaleza" });
    db({ overdue: "error", demand: { is_overdue: true } });
    const unknown = sc(await run(getDemandTool, { demand_id: DEMAND }));
    expect(unknown).toMatchObject({ partial: true, assignees_status: "none" });
    expect(unknown.demand.is_overdue).toBeNull();
    db({ overdue: "error", demand: { archived: true } });
    expect(sc(await run(getDemandTool, { demand_id: DEMAND })).demand.is_overdue).toBe(false);
  });

  it("fuso inválido é recusado antes de qualquer leitura", async () => {
    const d = db();
    expect(sc(await run(getDemandTool, { demand_id: DEMAND, timezone: "Lugar/Nenhum" })).error_code).toBe("VALIDATION");
    expect(d.calls).toHaveLength(0);
  });

  it("assigneeState: dado ausente sem erro também é indisponível", () => {
    expect(assigneeState({ data: null, error: null }, null).status).toBe("unavailable");
    expect(assigneeState({ data: [], error: null }, null).status).toBe("none");
  });
});

describe("MCP-26 — reschedule_demand: data de calendário, motivo e intenção sem repetição", () => {
  const schema = z.object(rescheduleDemandTool.inputSchema as any);
  const input = (over: Record<string, unknown> = {}) => ({ demand_id: DEMAND, new_due_date: "2027-02-15", reason: "Cliente pediu mais prazo", ...over });

  it("só aceita dia que existe no calendário, entre 2000 e 2100", () => {
    for (const bad of ["2027-02-30", "2027-13-01", "2027-00-10", "2027-04-31", "2027-02-29", "1999-12-31", "2101-01-01", "27-02-15", "2027-2-5", "2027-02-15T00:00:00Z"]) {
      expect(isCalendarDay(bad), bad).toBe(false);
      expect(schema.safeParse(input({ new_due_date: bad })).success, bad).toBe(false);
    }
    for (const good of ["2028-02-29", "2027-12-31", "2000-01-01"]) expect(schema.safeParse(input({ new_due_date: good })).success, good).toBe(true);
  });

  it("o motivo precisa de 3 caracteres depois de aparado e de alguma palavra", () => {
    for (const bad of ["", "  ", "ab", " a ", "...", "!!! ???", "x".repeat(2001)]) expect(schema.safeParse(input({ reason: bad })).success, JSON.stringify(bad)).toBe(false);
    for (const good of ["Cliente pediu mais prazo", "  ok já  ", "Ação nº 2"]) expect(schema.safeParse(input({ reason: good })).success, good).toBe(true);
    expect((schema.parse(input({ reason: "  aparado  " })) as any).reason).toBe("aparado");
  });

  it("sem chave: duas mudanças distintas e uma repetição imediata geram dois eventos", async () => {
    const d = db();
    const first = sc(await run(rescheduleDemandTool, input({ new_due_date: "2027-01-20", reason: "Primeira mudança" })));
    const again = sc(await run(rescheduleDemandTool, input({ new_due_date: "2027-01-20", reason: "Primeira mudança" })));
    const second = sc(await run(rescheduleDemandTool, input({ new_due_date: "2027-02-05", reason: "Segunda mudança" })));
    expect([first.effect, again.effect, second.effect]).toEqual(["confirmed", "already_applied", "confirmed"]);
    expect(d.events.map((e) => [e.previous_due_date, e.new_due_date, e.reason])).toEqual([
      [end("2027-01-10"), end("2027-01-20"), "Primeira mudança"],
      [end("2027-01-20"), end("2027-02-05"), "Segunda mudança"],
    ]);
    expect(d.rpcs("reschedule_demand")).toHaveLength(2);
    expect(first.result.previous_due_date).toBe(end("2027-01-10"));
    expect(first.idempotency).toMatchObject({ protected: false });
    expect(first.warnings.join(" ")).toMatch(/Sem idempotency_key/);
    expect(again.warnings).toEqual([]);
    expect(d.demand.original_due_date).toBe(end("2027-01-10"));
  });

  it("com chave: a repetição tardia da primeira mudança, depois da segunda, não gera terceiro evento nem desfaz o prazo", async () => {
    const d = db({ branch: true });
    const a = input({ new_due_date: "2027-01-20", reason: "Primeira mudança", idempotency_key: "chave-ficticia-0001" });
    const b = input({ new_due_date: "2027-02-05", reason: "Segunda mudança", idempotency_key: "chave-ficticia-0002" });
    const first = sc(await run(rescheduleDemandTool, a));
    const second = sc(await run(rescheduleDemandTool, b));
    const late = sc(await run(rescheduleDemandTool, a));
    expect([first.effect, second.effect, late.effect]).toEqual(["confirmed", "confirmed", "already_applied"]);
    expect(late.idempotency).toMatchObject({ key: "chave-ficticia-0001", protected: true, replayed: true });
    expect(late.result).toEqual(first.result);
    expect(d.events).toHaveLength(2);
    expect(d.demand.due_date).toBe(end("2027-02-05"));
    expect(first.result.change_id).toBe(d.events[0].id);
    // com chave, a única gravação é a função protegida
    expect(d.rpcs("reschedule_demand")).toHaveLength(0);
    expect(d.rpcs("mcp_idempotent_write")).toHaveLength(3);
    expect(d.rpcs("mcp_idempotent_write")[0].args).toMatchObject({ p_team_id: TEAM, p_operation: "reschedule_demand", p_args: { demand_id: DEMAND, new_due_date: "2027-01-20", reason: "Primeira mudança" } });
  });

  it("sem chave, a mesma repetição tardia é uma mudança nova — por isso a resposta sem chave avisa", async () => {
    const d = db();
    await run(rescheduleDemandTool, input({ new_due_date: "2027-01-20", reason: "Primeira mudança" }));
    await run(rescheduleDemandTool, input({ new_due_date: "2027-02-05", reason: "Segunda mudança" }));
    const late = sc(await run(rescheduleDemandTool, input({ new_due_date: "2027-01-20", reason: "Primeira mudança" })));
    expect(late.effect).toBe("confirmed");
    expect(d.events).toHaveLength(3);
    expect(late.warnings.join(" ")).toMatch(/Sem idempotency_key/);
  });

  it("mesma chave com outro conteúdo: CONFLICT e nada muda", async () => {
    const d = db({ branch: true });
    await run(rescheduleDemandTool, input({ idempotency_key: "chave-ficticia-0001" }));
    const r = await run(rescheduleDemandTool, input({ new_due_date: "2027-03-01", idempotency_key: "chave-ficticia-0001" }));
    expect(sc(r)).toMatchObject({ error_code: "CONFLICT", retryable: false });
    expect(d.events).toHaveLength(1);
  });

  it("com chave e o ramo ainda não instalado no banco: UNSUPPORTED, sem gravar pelo caminho sem proteção", async () => {
    const d = db({ branch: false });
    const r = await run(rescheduleDemandTool, input({ idempotency_key: "chave-ficticia-0001" }));
    expect(sc(r).error_code).toBe("UNSUPPORTED");
    expect(d.rpcs("reschedule_demand")).toHaveLength(0);
    expect(d.events).toHaveLength(0);
  });

  it("demanda invisível: a mesma recusa com e sem chave, sem chamar nenhuma função", async () => {
    for (const key of [undefined, "chave-ficticia-0001"]) {
      const d = db({ demand: null, branch: true });
      const r = await run(rescheduleDemandTool, input({ idempotency_key: key }));
      expect(r.isError).toBe(true);
      expect(d.calls.filter((c) => c.target.startsWith("rpc/"))).toHaveLength(0);
    }
  });
});

describe("MCP-26 — demand_deadline_history: ordem, situações e conferências", () => {
  const ev = (n: number, prev: string | null, next: string, reason: string | null, at = `2027-01-0${n}T10:00:00+00:00`): Event =>
    ({ id: `e0000026-0000-4000-8000-00000000000${n}`, demand_id: DEMAND, previous_due_date: prev && end(prev), new_due_date: end(next), reason, changed_by: USER, created_at: at });

  it("pede a ordem por data e ID e devolve empates de horário sempre na mesma ordem", async () => {
    const same = "2027-01-05T10:00:00+00:00";
    const d = db({
      demand: { due_date: end("2027-02-05") },
      events: [ev(3, "2027-01-20", "2027-01-25", "B", same), ev(1, "2027-01-10", "2027-01-20", "A", "2027-01-02T10:00:00+00:00"), ev(2, "2027-01-25", "2027-02-05", "C", same)],
    });
    const r = sc(await run(demandDeadlineHistoryTool, { demand_id: DEMAND }));
    const q = d.calls.find((c) => c.target === "demand_due_date_changes")!;
    expect(q.steps.filter(([k]) => k === "order").map(([, col, o]) => [col, o.ascending])).toEqual([["created_at", true], ["id", true]]);
    expect(r.changes.map((c: any) => c.id.slice(-1))).toEqual(["1", "2", "3"]);
  });

  it("histórico de três chamadas: dois eventos, prazos, justificativas e atraso conferem", async () => {
    const d = db({ branch: true, overdue: true });
    const a = { demand_id: DEMAND, new_due_date: "2027-01-20", reason: "Primeira mudança", idempotency_key: "chave-ficticia-0001" };
    await run(rescheduleDemandTool, a);
    await run(rescheduleDemandTool, { demand_id: DEMAND, new_due_date: "2027-02-05", reason: "Segunda mudança", idempotency_key: "chave-ficticia-0002" });
    await run(rescheduleDemandTool, a);
    const r = sc(await run(demandDeadlineHistoryTool, { demand_id: DEMAND }));
    expect(r).toMatchObject({
      history_status: "ok", reschedule_count: 2, event_count: 2, unjustified_count: 0, partial: false, warnings: [],
      original_due_date: end("2027-01-10"), current_due_date: end("2027-02-05"), is_overdue: true,
      checks: { events_chain_consistent: true, original_matches_first_event: true, current_matches_last_event: true },
    });
    expect(r.changes.map((c: any) => [c.reason, c.kind, c.justified])).toEqual([["Primeira mudança", "reschedule", true], ["Segunda mudança", "reschedule", true]]);
    expect(r.demand.is_overdue).toBe(true);
    expect(d.events).toHaveLength(2);
  });

  it("sem evento, para quem participa do quadro: none confirmado, zero reagendamentos", async () => {
    db({ member: true });
    expect(sc(await run(demandDeadlineHistoryTool, { demand_id: DEMAND }))).toMatchObject({
      history_status: "none", changes: [], reschedule_count: 0, event_count: 0, partial: false, warnings: [],
    });
  });

  it("sem evento, para quem não participa do quadro: não visível — nunca zero reagendamentos", async () => {
    db({ member: false });
    const r = sc(await run(demandDeadlineHistoryTool, { demand_id: DEMAND }));
    expect(r).toMatchObject({ history_status: "not_visible", changes: null, reschedule_count: null, event_count: null, unjustified_count: null, partial: true });
    expect(r.warnings).toEqual([HISTORY_NOT_VISIBLE]);
    expect(r.original_due_date).toBe(end("2027-01-10"));
  });

  it("conferência de participação falha: indisponível; leitura dos eventos falha: erro, nunca histórico vazio", async () => {
    db({ member: "error" });
    const r = sc(await run(demandDeadlineHistoryTool, { demand_id: DEMAND }));
    expect(r).toMatchObject({ history_status: "unavailable", changes: null, reschedule_count: null, partial: true, warnings: [HISTORY_UNAVAILABLE] });
    db({ eventsError: true });
    const broken = await run(demandDeadlineHistoryTool, { demand_id: DEMAND });
    expect(broken.isError).toBe(true);
    expect(sc(broken).error_code).toBe("DB_ERROR");
  });

  it("primeiro prazo não é reagendamento; mudança sem justificativa é contada à parte", async () => {
    db({
      demand: { due_date: end("2027-02-05"), original_due_date: end("2027-01-10") },
      events: [ev(1, null, "2027-01-10", null), ev(2, "2027-01-10", "2027-01-20", null), ev(3, "2027-01-20", "2027-02-05", "Motivo")],
    });
    const r = sc(await run(demandDeadlineHistoryTool, { demand_id: DEMAND }));
    expect(r).toMatchObject({ event_count: 3, reschedule_count: 2, unjustified_count: 1, checks: { original_matches_first_event: true, current_matches_last_event: true } });
    expect(r.changes.map((c: any) => c.kind)).toEqual(["first_deadline", "reschedule", "reschedule"]);
  });

  it("prazo atual que não confere com o último evento vira aviso, não silêncio", async () => {
    db({ demand: { due_date: end("2027-03-01") }, events: [ev(1, "2027-01-10", "2027-01-20", "Motivo")] });
    const r = sc(await run(demandDeadlineHistoryTool, { demand_id: DEMAND }));
    expect(r.checks).toEqual({ events_chain_consistent: true, original_matches_first_event: true, current_matches_last_event: false });
    expect(r.warnings.join(" ")).toMatch(/não confere com o último evento/);
    expect(r.partial).toBe(false);
  });

  it("eventos registrados fora da ordem real (mudanças simultâneas): a conferência de encadeamento acusa, mesmo quando o último confere", async () => {
    db({
      demand: { due_date: end("2027-02-05") },
      // ordem de registro: 20→25 antes de 10→20; o último (25→05/02) confere com o prazo atual
      events: [ev(1, "2027-01-20", "2027-01-25", "B"), ev(2, "2027-01-10", "2027-01-20", "A"), ev(3, "2027-01-25", "2027-02-05", "C")],
    });
    const r = sc(await run(demandDeadlineHistoryTool, { demand_id: DEMAND }));
    expect(r.checks).toMatchObject({ events_chain_consistent: false, current_matches_last_event: true });
    expect(r.warnings.join(" ")).toMatch(/não se encadeiam/);
    expect(r.reschedule_count).toBe(3);
  });

  it("historyView: leitura cortada pelo teto não afirma contagem", () => {
    const v = historyView({ due_date: end("2027-01-20"), original_due_date: end("2027-01-10") }, [ev(1, "2027-01-10", "2027-01-20", "Motivo")], 3, "member");
    expect(v).toMatchObject({ partial: true, reschedule_count: null, unjustified_count: null, event_count: 3, checks: { current_matches_last_event: null } });
  });

  it("demanda inexistente ou invisível: NOT_FOUND, sem ler eventos", async () => {
    const d = db({ demand: null });
    const r = await run(demandDeadlineHistoryTool, { demand_id: DEMAND });
    expect(sc(r).error_code).toBe("NOT_FOUND");
    expect(d.calls.map((c) => c.target)).toEqual(["demands"]);
  });
});
