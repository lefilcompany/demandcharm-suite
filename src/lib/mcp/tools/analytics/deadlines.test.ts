import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardSummaryStatsTool, dueSoonDemandsTool, overdueDemandsTool } from "./index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-06 — massa sintética fixa: 181 demandas, 93 entregues, 83 vencidas e 5 a vencer,
 * com 60 marcas is_overdue desatualizadas. Nada aqui toca o banco: `board_demand_facts`
 * e `get_board_metrics` são simulados por um espelho da regra SQL (prazo como data UTC,
 * "hoje" no fuso pedido), e a tabela demands guarda as marcas antigas.
 */

const BOARD_A = "a0c00006-0000-4000-8000-0000000000b1";
const BOARD_B = "a0c00006-0000-4000-8000-0000000000b2";
const TEAM = "a0c00006-0000-4000-8000-0000000000e1";
const USER = "10000000-0000-4000-8000-000000000061";
const STATUS_OPEN = "a0c00006-0000-4000-8000-0000000000c1";
const STATUS_DONE = "a0c00006-0000-4000-8000-0000000000c2";
const BASE_DAY = "2026-12-28"; // "hoje" em Fortaleza na massa fixa
const NOON = "2026-12-28T15:00:00.000Z"; // 12:00 em Fortaleza
const BEFORE_MIDNIGHT = "2026-12-29T02:30:00.000Z"; // 23:30 de 28/12 em Fortaleza, já 29/12 em UTC
const AFTER_MIDNIGHT = "2026-12-29T03:00:01.000Z"; // 00:00:01 de 29/12 em Fortaleza

const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;
const run = (tool: any, input: any) => tool.handler(input, ctx);

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
const todayIn = (tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const demandId = (n: number) => `d0000006-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Demand = {
  id: string; title: string; board_id: string; team_id: string; status_id: string; priority: string;
  due_date: string | null; original_due_date: string | null; delivered_at: string | null;
  archived: boolean; is_overdue: boolean;
};

function demand(n: number, board: string, dueOn: string | null, over: Partial<Demand> = {}): Demand {
  const due = dueOn ? `${dueOn}T23:59:59+00:00` : null;
  return {
    id: demandId(n), title: `Demanda fictícia ${n}`, board_id: board, team_id: TEAM, status_id: STATUS_OPEN,
    priority: "média", due_date: due, original_due_date: due, delivered_at: null, archived: false, is_overdue: false,
    ...over,
  };
}

/** 93 entregues + 83 vencidas (60 com a marca desatualizada) + 5 a vencer = 181. */
function fixedMass(board = BOARD_A, offset = 0): Demand[] {
  const rows: Demand[] = [];
  let n = offset;
  for (let i = 0; i < 93; i++) {
    rows.push(demand(++n, board, addDays(BASE_DAY, -(i % 30) - 1), {
      status_id: STATUS_DONE, delivered_at: "2026-12-20T12:00:00+00:00", is_overdue: i % 2 === 0,
    }));
  }
  // i = 0 vence ontem; as 60 primeiras ficaram com is_overdue = false (marca desatualizada).
  for (let i = 0; i < 83; i++) rows.push(demand(++n, board, addDays(BASE_DAY, -(i % 40) - 1), { is_overdue: i >= 60 }));
  for (const d of [0, 1, 3, 6, 7]) rows.push(demand(++n, board, addDays(BASE_DAY, d)));
  return rows;
}

function facts(rows: Demand[], tz: string) {
  const today = todayIn(tz);
  return rows.filter((d) => !d.archived).map((d) => {
    const delivered = d.delivered_at !== null || d.status_id === STATUS_DONE;
    const dueOn = d.due_date ? d.due_date.slice(0, 10) : null;
    const open = !delivered && dueOn !== null;
    return {
      id: d.id, code: "#0001", stage_name: delivered ? "Entregue" : "A Iniciar", is_delivered: delivered,
      due_on: dueOn, has_due: dueOn !== null,
      is_overdue_now: open && dueOn! < today,
      days_overdue: open && dueOn! < today ? diffDays(today, dueOn!) : 0,
      due_in_days: open ? diffDays(dueOn!, today) : null,
      is_due_soon: open && dueOn! >= today && dueOn! <= addDays(today, 7),
      reschedule_count: 0,
    };
  });
}

type Db = {
  demands: Demand[];
  boards?: Array<{ id: string; team_id: string; created_at: string }>;
  changes?: any[];
  fail?: Record<string, { code: string; message: string }>;
};

function mockClient(db: Db) {
  const calls: Array<{ target: string; args?: any; steps: any[][] }> = [];
  const resolve = (call: (typeof calls)[number]) => {
    const failure = db.fail?.[call.target] ?? db.fail?.[`${call.target}:${call.args?.p_board_id}`];
    if (failure) return { data: null, error: failure, count: null };
    let rows: any[];
    if (call.target === "rpc/board_demand_facts") {
      rows = facts(db.demands.filter((d) => d.board_id === call.args.p_board_id), call.args.p_tz);
    } else if (call.target === "rpc/get_board_metrics") {
      const f = facts(db.demands.filter((d) => d.board_id === call.args.p_board_id), call.args.p_tz);
      return {
        data: {
          timezone: call.args.p_tz, today: todayIn(call.args.p_tz),
          current: {
            active_total: f.length, open: f.filter((x) => !x.is_delivered).length,
            delivered_total: f.filter((x) => x.is_delivered).length,
            overdue: f.filter((x) => x.is_overdue_now).length, due_soon_7d: f.filter((x) => x.is_due_soon).length,
          },
        },
        error: null,
      };
    } else if (call.target === "demands") rows = db.demands;
    else if (call.target === "boards") rows = db.boards ?? [...new Set<string>(db.demands.map((d: any) => d.board_id))].map((id) => ({ id, created_at: "2026-01-01" }));
    else if (call.target === "demand_due_date_changes") rows = db.changes ?? [];
    else throw new Error(`Leitura não prevista: ${call.target}`);

    let limit: number | null = null;
    const orders: Array<[string, boolean]> = [];
    for (const [op, col, val] of call.steps) {
      if (op === "eq") rows = rows.filter((r) => r[col] === val);
      else if (op === "is") rows = rows.filter((r) => (r[col] ?? null) === val);
      else if (op === "in") rows = rows.filter((r) => val.includes(r[col]));
      else if (op === "gte") rows = rows.filter((r) => r[col] !== null && r[col] >= val);
      else if (op === "lte") rows = rows.filter((r) => r[col] !== null && r[col] <= val);
      else if (op === "order") orders.push([col, val?.ascending !== false]);
      else if (op === "limit") limit = col;
    }
    rows = [...rows].sort((a, b) => {
      for (const [col, asc] of orders) {
        if (a[col] === b[col]) continue;
        return (a[col] < b[col] ? -1 : 1) * (asc ? 1 : -1);
      }
      return 0;
    });
    const count = rows.length;
    return { data: limit === null ? rows : rows.slice(0, limit), error: null, count };
  };
  const make = (target: string, args?: any) => {
    const call = { target, args, steps: [] as any[][] };
    calls.push(call);
    const chain: any = new Proxy({}, {
      get(_t, key) {
        if (key === "then") return (res: any, rej: any) => Promise.resolve().then(() => resolve(call)).then(res, rej);
        return (...a: any[]) => { call.steps.push([key, ...a]); return chain; };
      },
    });
    return chain;
  };
  const client = { from: (t: string) => make(t), rpc: (name: string, args: any) => make(`rpc/${name}`, args) };
  vi.mocked(sb).mockReturnValue(client as any);
  return calls;
}

async function reconcile(db: Db, tz?: string) {
  mockClient(db);
  const extra = tz ? { timezone: tz } : {};
  const summary = await run(boardSummaryStatsTool, { board_id: BOARD_A, ...extra });
  const overdue = await run(overdueDemandsTool, { board_id: BOARD_A, limit: 200, ...extra });
  const soon = await run(dueSoonDemandsTool, { board_id: BOARD_A, limit: 200, ...extra });
  for (const r of [summary, overdue, soon]) expect(r.isError).not.toBe(true);
  return { summary: summary.structuredContent, overdue: overdue.structuredContent, soon: soon.structuredContent };
}

describe("MCP-06 — atrasos, entregas e vencimentos com uma regra só", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOON)); });
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it("a massa fixa tem 181 itens e 60 marcas desatualizadas", () => {
    const rows = fixedMass();
    expect(rows.length).toBe(181);
    const open = rows.filter((d) => d.status_id !== STATUS_DONE);
    expect(open.filter((d) => d.due_date!.slice(0, 10) < BASE_DAY && !d.is_overdue).length).toBe(60);
    expect(open.filter((d) => d.is_overdue).length).toBe(23);
  });

  it("181 itens produzem 93 entregues, 83 vencidos e 5 a vencer no resumo e nas listas", async () => {
    const r = await reconcile({ demands: fixedMass() });
    expect(r.summary.current).toMatchObject({ active_total: 181, delivered_total: 93, overdue: 83, due_soon_7d: 5 });
    expect(r.overdue.total_count).toBe(83);
    expect(r.overdue.overdue.length).toBe(83);
    expect(r.soon.total_count).toBe(5);
    expect(r.soon.due_soon.length).toBe(5);
  });

  it("as listas chamam a mesma regra SQL e não leem a marca is_overdue como filtro", async () => {
    const calls = mockClient({ demands: fixedMass() });
    await run(overdueDemandsTool, { board_id: BOARD_A, limit: 200 });
    await run(dueSoonDemandsTool, { board_id: BOARD_A });
    const rpcs = calls.filter((c) => c.target === "rpc/board_demand_facts");
    expect(rpcs.length).toBe(2);
    for (const c of rpcs) expect(c.args).toEqual({ p_board_id: BOARD_A, p_tz: "America/Fortaleza" });
    const filters = calls.flatMap((c) => c.steps).filter(([op]) => op !== "select" && op !== "order");
    expect(filters.some(([, col]) => col === "is_overdue")).toBe(false);
    expect(filters.some(([, col]) => col === "due_date")).toBe(false);
  });

  it("mantém os campos já documentados e marca como vencidas as 60 demandas com marca antiga", async () => {
    mockClient({ demands: fixedMass() });
    const r = await run(overdueDemandsTool, { board_id: BOARD_A, limit: 200 });
    const rows = r.structuredContent.overdue;
    for (const key of ["id", "title", "board_id", "team_id", "due_date", "original_due_date", "priority", "status_id",
      "is_overdue", "reschedule_count", "reschedule_reasons", "deadline_changes"]) expect(rows[0]).toHaveProperty(key);
    expect(rows.every((x: any) => x.is_overdue === true)).toBe(true);
    expect(rows[rows.length - 1].due_on).toBe(addDays(BASE_DAY, -1));
    expect(rows[rows.length - 1].days_overdue).toBe(1);
    expect(r.structuredContent.reference).toMatchObject({ today: BASE_DAY, timezone: "America/Fortaleza" });
  });

  it("ontem é vencida, hoje e o último dia da janela são a vencer, e a janela é configurável", async () => {
    const r = await reconcile({ demands: fixedMass() });
    const overdueDays = r.overdue.overdue.map((x: any) => x.due_on);
    const soonDays = r.soon.due_soon.map((x: any) => x.due_on);
    expect(overdueDays).toContain(addDays(BASE_DAY, -1));
    expect(overdueDays).not.toContain(BASE_DAY);
    expect(soonDays).toEqual([0, 1, 3, 6, 7].map((d) => addDays(BASE_DAY, d)));
    expect(r.soon.reference).toMatchObject({ today: BASE_DAY, window_days: 7, window_end: addDays(BASE_DAY, 7) });

    mockClient({ demands: fixedMass() });
    const six = await run(dueSoonDemandsTool, { board_id: BOARD_A, window_days: 6 });
    expect(six.structuredContent.total_count).toBe(4);
    const one = await run(dueSoonDemandsTool, { board_id: BOARD_A, window_days: 1 });
    expect(one.structuredContent.total_count).toBe(2);
  });

  it("às 23:30 de Fortaleza (já outro dia em UTC) os totais são os mesmos do meio-dia", async () => {
    vi.setSystemTime(new Date(BEFORE_MIDNIGHT));
    const r = await reconcile({ demands: fixedMass() });
    expect(r.summary.current).toMatchObject({ overdue: 83, due_soon_7d: 5 });
    expect([r.overdue.total_count, r.soon.total_count]).toEqual([83, 5]);
    expect(r.overdue.reference.today).toBe(BASE_DAY);
  });

  it("na virada de data em Fortaleza, resumo e listas mudam juntos", async () => {
    vi.setSystemTime(new Date(AFTER_MIDNIGHT));
    const r = await reconcile({ demands: fixedMass() });
    expect(r.summary.current).toMatchObject({ overdue: 84, due_soon_7d: 4 });
    expect([r.overdue.total_count, r.soon.total_count]).toEqual([84, 4]);
    expect(r.overdue.reference.today).toBe(addDays(BASE_DAY, 1));
    expect(r.summary.today).toBe(r.soon.reference.today);
  });

  it("um fuso informado vale igualmente para o resumo e para as listas", async () => {
    const r = await reconcile({ demands: fixedMass() }, "Pacific/Kiritimati"); // já 29/12 ao meio-dia de Fortaleza
    expect(r.summary.current).toMatchObject({ overdue: 84, due_soon_7d: 4 });
    expect([r.overdue.total_count, r.soon.total_count]).toEqual([84, 4]);
    expect(r.soon.reference.timezone).toBe("Pacific/Kiritimati");
  });

  it("fuso inválido é recusado antes de qualquer leitura", async () => {
    const calls = mockClient({ demands: fixedMass() });
    for (const tool of [boardSummaryStatsTool, overdueDemandsTool, dueSoonDemandsTool]) {
      const r = await run(tool, { board_id: BOARD_A, timezone: "Fuso/Inexistente" });
      expect(r.structuredContent.error_code).toBe("VALIDATION");
    }
    expect(calls.length).toBe(0);
  });

  it("arquivadas, entregues e sem prazo não entram em vencidas nem em a vencer", async () => {
    const extra = [
      demand(900, BOARD_A, addDays(BASE_DAY, -5), { archived: true, is_overdue: true }),
      demand(901, BOARD_A, null),
      demand(902, BOARD_A, addDays(BASE_DAY, -5), { status_id: STATUS_DONE, is_overdue: true }),
      demand(903, BOARD_A, addDays(BASE_DAY, 8)),
    ];
    const r = await reconcile({ demands: [...fixedMass(), ...extra] });
    expect([r.overdue.total_count, r.soon.total_count]).toEqual([83, 5]);
    expect(r.summary.current).toMatchObject({ overdue: 83, due_soon_7d: 5 });
  });

  it("limite menor que o total informa o total real e que a lista foi cortada", async () => {
    mockClient({ demands: fixedMass() });
    const r = await run(overdueDemandsTool, { board_id: BOARD_A });
    expect(r.structuredContent).toMatchObject({ count: 50, total_count: 83, truncated: true });
    expect(r.structuredContent.warnings.join(" ")).toContain("83");
  });

  it("E05: histórico indisponível é avisado e não vira zero reagendamentos", async () => {
    mockClient({ demands: fixedMass(), fail: { demand_due_date_changes: { code: "SIM", message: "falha simulada" } } });
    const r = await run(overdueDemandsTool, { board_id: BOARD_A, limit: 200 });
    expect(r.isError).not.toBe(true);
    expect(r.structuredContent.total_count).toBe(83);
    expect(r.structuredContent.deadline_history_available).toBe(false);
    expect(r.structuredContent.warnings.length).toBeGreaterThan(0);
    expect(r.structuredContent.overdue[0].reschedule_count).toBeNull();
    expect(r.structuredContent.overdue[0].reschedule_reasons).toBeNull();
  });

  it("histórico disponível conta e justifica os reagendamentos", async () => {
    const rows = fixedMass();
    const target = rows[93].id;
    mockClient({ demands: rows, changes: [
      { demand_id: target, previous_due_date: null, new_due_date: null, reason: "Cliente pediu", created_at: "2026-12-01T10:00:00Z" },
      { demand_id: target, previous_due_date: null, new_due_date: null, reason: null, created_at: "2026-12-02T10:00:00Z" },
    ] });
    const r = await run(overdueDemandsTool, { board_id: BOARD_A, limit: 200 });
    const row = r.structuredContent.overdue.find((x: any) => x.id === target);
    expect(row.reschedule_count).toBe(2);
    expect(row.reschedule_reasons).toEqual(["Cliente pediu", "Sem justificativa registrada"]);
    expect(r.structuredContent.deadline_history_available).toBe(true);
  });

  it("falha da regra SQL aparece como erro, nunca como lista vazia", async () => {
    mockClient({ demands: fixedMass(), fail: { "rpc/board_demand_facts": { code: "42501", message: "PERMISSION_DENIED: você não tem acesso a este quadro" } } });
    for (const tool of [overdueDemandsTool, dueSoonDemandsTool]) {
      const r = await run(tool, { board_id: BOARD_A });
      expect(r.isError).toBe(true);
      expect(r.structuredContent.error_code).toBe("PERMISSION_DENIED");
    }
  });

  it("por equipe soma os quadros permitidos e avisa quando um deles falha", async () => {
    const boards = [
      { id: BOARD_A, team_id: TEAM, created_at: "2026-01-01T00:00:00Z" },
      { id: BOARD_B, team_id: TEAM, created_at: "2026-01-02T00:00:00Z" },
    ];
    const demands = [...fixedMass(BOARD_A), ...fixedMass(BOARD_B, 1000)];
    mockClient({ demands, boards });
    const all = await run(overdueDemandsTool, { team_id: TEAM, limit: 200 });
    expect(all.structuredContent).toMatchObject({ total_count: 166, count: 166, partial: false });
    const days = all.structuredContent.overdue.map((x: any) => x.due_on);
    expect(days).toEqual([...days].sort());
    const soon = await run(dueSoonDemandsTool, { team_id: TEAM });
    expect(soon.structuredContent.total_count).toBe(10);

    mockClient({ demands, boards, fail: { [`rpc/board_demand_facts:${BOARD_B}`]: { code: "SIM", message: "falha simulada" } } });
    const part = await run(overdueDemandsTool, { team_id: TEAM, limit: 200 });
    expect(part.isError).not.toBe(true);
    expect(part.structuredContent).toMatchObject({ total_count: 83, partial: true });
    expect(part.structuredContent.warnings.length).toBeGreaterThan(0);
  });
});
