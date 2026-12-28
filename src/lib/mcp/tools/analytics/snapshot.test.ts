import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getOperationalSnapshotTool } from "./index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-07 — panorama operacional agregado no banco.
 *
 * Massas sintéticas de 999, 1.000, 1.001 e 5.000 demandas. Nada aqui toca o banco:
 * `get_board_metrics` e `board_demand_facts` são simulados por um espelho da regra SQL
 * da MCP-06, e as leituras diretas de tabela respeitam o teto de 1.000 linhas por
 * resposta da API de dados — o corte que escondia demandas no panorama antigo.
 * A "consulta de referência" é uma contagem independente feita direto sobre a massa.
 */

const BOARD_A = "a0c00007-0000-4000-8000-0000000000b1";
const BOARD_B = "a0c00007-0000-4000-8000-0000000000b2";
const OTHER_BOARD = "a0c00007-0000-4000-8000-0000000000b9";
const TEAM = "a0c00007-0000-4000-8000-0000000000e1";
const OTHER_TEAM = "a0c00007-0000-4000-8000-0000000000e9";
const USER = "10000000-0000-4000-8000-000000000071";
const STATUS_OPEN = "a0c00007-0000-4000-8000-0000000000c1";
const STATUS_DOING = "a0c00007-0000-4000-8000-0000000000c2";
const STATUS_DONE = "a0c00007-0000-4000-8000-0000000000c3";
const STAGE_NAMES: Record<string, string> = { [STATUS_OPEN]: "A Iniciar", [STATUS_DOING]: "Fazendo", [STATUS_DONE]: "Entregue" };
const BASE_DAY = "2026-12-28";
const NOON = "2026-12-28T15:00:00.000Z"; // 12:00 em Fortaleza
const API_ROW_CAP = 1000;
const PEOPLE = 25;

const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;
const run = (input: any) => (getOperationalSnapshotTool as any).handler(input, ctx);

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const todayIn = (tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const demandId = (n: number) => `d0000007-0000-4000-8000-${String(n).padStart(12, "0")}`;
const personId = (n: number) => `50000007-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Demand = {
  id: string; board_id: string; team_id: string; status_id: string; priority: string;
  due_date: string | null; delivered_at: string | null; archived: boolean; is_overdue: boolean;
  responsible_id: string | null;
};

/**
 * Por dezena: 4 entregues, 3 vencidas (marca is_overdue desatualizada), 1 vence hoje,
 * 1 vence em +7 e 1 sem prazo. A pessoa 1 concentra as vencidas de índice múltiplo de 3,
 * as demais giram entre 25 pessoas e a cada 50 demandas uma fica sem responsável.
 */
function mass(n: number, boards: string[] = [BOARD_A]): Demand[] {
  const rows: Demand[] = [];
  for (let i = 0; i < n; i++) {
    const slot = i % 10;
    const delivered = slot < 4;
    const dueOn = delivered ? addDays(BASE_DAY, -(i % 20) - 1)
      : slot < 7 ? addDays(BASE_DAY, -(i % 45) - 1)
      : slot === 7 ? BASE_DAY
      : slot === 8 ? addDays(BASE_DAY, 7)
      : null;
    rows.push({
      id: demandId(i + 1),
      board_id: boards[i % boards.length],
      team_id: TEAM,
      status_id: delivered ? STATUS_DONE : slot % 2 === 0 ? STATUS_OPEN : STATUS_DOING,
      priority: ["low", "medium", "high", "urgent"][i % 4],
      due_date: dueOn ? `${dueOn}T23:59:59+00:00` : null,
      // Metade das entregues só está na etapa Entregue, sem data de entrega registrada.
      delivered_at: delivered && i % 20 < 10 ? "2026-12-20T12:00:00+00:00" : null,
      archived: false,
      is_overdue: false,
      responsible_id: i % 50 === 49 ? null : personId(i % 3 === 0 ? 1 : (i % PEOPLE) + 1),
    });
  }
  return rows;
}

const isDelivered = (d: Demand) => d.delivered_at !== null || d.status_id === STATUS_DONE;

/** Consulta de referência: contagem independente, direto sobre a massa. */
function reference(rows: Demand[], today = BASE_DAY, windowDays = 7) {
  const live = rows.filter((d) => !d.archived);
  const open = live.filter((d) => !isDelivered(d));
  const due = (d: Demand) => d.due_date?.slice(0, 10) ?? null;
  return {
    total: live.length,
    active: open.length,
    delivered: live.length - open.length,
    overdue: open.filter((d) => due(d) !== null && due(d)! < today).length,
    due_soon: open.filter((d) => due(d) !== null && due(d)! >= today && due(d)! <= addDays(today, windowDays)).length,
  };
}

function facts(rows: Demand[], tz: string) {
  const today = todayIn(tz);
  const diff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
  const priority: Record<string, string> = { low: "baixa", medium: "média", high: "alta", urgent: "urgente" };
  return rows.filter((d) => !d.archived).map((d) => {
    const delivered = isDelivered(d);
    const dueOn = d.due_date ? d.due_date.slice(0, 10) : null;
    const open = !delivered && dueOn !== null;
    return {
      id: d.id, stage_name: STAGE_NAMES[d.status_id], priority: priority[d.priority], is_delivered: delivered,
      due_on: dueOn,
      is_overdue_now: open && dueOn! < today,
      due_in_days: open ? diff(dueOn!, today) : null,
      is_due_soon: open && dueOn! >= today && dueOn! <= addDays(today, 7),
      responsible_id: d.responsible_id,
      responsible_name: d.responsible_id ? `Pessoa fictícia ${Number(d.responsible_id.slice(-4))}` : null,
    };
  });
}

function metrics(rows: Demand[], tz: string, omit: string[] = []) {
  const f = facts(rows, tz);
  const group = <K extends string>(key: (x: (typeof f)[number]) => K) => {
    const m = new Map<K, typeof f>();
    for (const x of f) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
    return [...m.entries()];
  };
  const current: Record<string, unknown> = {
    active_total: f.length,
    open: f.filter((x) => !x.is_delivered).length,
    delivered_total: f.filter((x) => x.is_delivered).length,
    overdue: f.filter((x) => x.is_overdue_now).length,
    due_soon_7d: f.filter((x) => x.is_due_soon).length,
    by_stage: Object.values(STAGE_NAMES).map((name, position) => {
      const g = f.filter((x) => x.stage_name === name);
      return { name, position, color: "#000000", count: g.length, overdue: g.filter((x) => x.is_overdue_now).length };
    }),
    by_priority: group((x) => x.priority).map(([priority, g]) => ({
      priority, total: g.length, open: g.filter((x) => !x.is_delivered).length, overdue: g.filter((x) => x.is_overdue_now).length,
    })),
    by_responsible: group((x) => String(x.responsible_id)).map(([, g]) => ({
      user_id: g[0].responsible_id, name: g[0].responsible_name ?? "Sem responsável", total: g.length,
      open: g.filter((x) => !x.is_delivered).length, overdue: g.filter((x) => x.is_overdue_now).length,
      due_soon: g.filter((x) => x.is_due_soon).length,
    })),
  };
  for (const key of omit) delete current[key];
  return { timezone: tz, today: todayIn(tz), current };
}

type Db = {
  demands: Demand[];
  boards?: Array<{ id: string; team_id: string; created_at: string }>;
  fail?: Record<string, { code: string; message: string }>;
  omit?: string[];
};
const TEAM_BOARDS = [
  { id: BOARD_A, team_id: TEAM, created_at: "2026-01-01T00:00:00Z" },
  { id: BOARD_B, team_id: TEAM, created_at: "2026-01-02T00:00:00Z" },
];

function mockClient(db: Db) {
  const calls: Array<{ target: string; args?: any; steps: any[][] }> = [];
  const resolve = (call: (typeof calls)[number]) => {
    const failure = db.fail?.[`${call.target}:${call.args?.p_board_id}`] ?? db.fail?.[call.target];
    if (failure) return { data: null, error: failure, count: null };
    const ofBoard = () => db.demands.filter((d) => d.board_id === call.args.p_board_id);
    let rows: any[];
    let capped = false;
    if (call.target === "rpc/get_board_metrics") return { data: metrics(ofBoard(), call.args.p_tz, db.omit), error: null };
    if (call.target === "rpc/board_demand_facts") rows = facts(ofBoard(), call.args.p_tz);
    else if (call.target === "demands") { rows = db.demands; capped = true; }
    else if (call.target === "demand_assignees") {
      rows = db.demands.filter((d) => d.responsible_id).map((d) => ({ demand_id: d.id, user_id: d.responsible_id, is_primary: true }));
      capped = true;
    } else if (call.target === "boards") rows = db.boards ?? TEAM_BOARDS;
    else if (call.target === "board_statuses") {
      rows = (db.boards ?? TEAM_BOARDS).flatMap((b) => Object.entries(STAGE_NAMES).map(([status_id, name]) => ({
        board_id: b.id, status_id, is_active: true, status: { name },
      })));
    } else throw new Error(`Leitura não prevista: ${call.target}`);

    let limit: number | null = null;
    for (const [op, col, val] of call.steps) {
      if (op === "eq") rows = rows.filter((r) => r[col] === val);
      else if (op === "in") rows = rows.filter((r) => val.includes(r[col]));
      else if (op === "gte") rows = rows.filter((r) => r[col] !== null && r[col] >= val);
      else if (op === "lte") rows = rows.filter((r) => r[col] !== null && r[col] <= val);
      else if (op === "limit") limit = col;
    }
    const count = rows.length;
    if (capped) rows = rows.slice(0, API_ROW_CAP);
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
  vi.mocked(sb).mockReturnValue({ from: (t: string) => make(t), rpc: (name: string, args: any) => make(`rpc/${name}`, args) } as any);
  return calls;
}

describe("MCP-07 — panorama operacional completo, agregado no banco", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOON)); });
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  describe.each([999, 1000, 1001, 5000])("massa de %i demandas", (n) => {
    it("confere com a consulta de referência em um quadro", async () => {
      const rows = mass(n);
      mockClient({ demands: rows });
      const r = await run({ board_id: BOARD_A });
      expect(r.isError).not.toBe(true);
      expect(r.structuredContent.counts).toEqual(reference(rows));
      expect(r.structuredContent.counts.total).toBe(n);
      expect(r.structuredContent.partial).toBe(false);
      expect(r.structuredContent.coverage).toEqual({ boards_total: 1, boards_read: 1, boards_failed: 0, complete: true });
    });

    it("confere com a consulta de referência na equipe, somando dois quadros", async () => {
      const rows = mass(n, [BOARD_A, BOARD_B]);
      mockClient({ demands: rows });
      const r = await run({ team_id: TEAM });
      expect(r.isError).not.toBe(true);
      expect(r.structuredContent.counts).toEqual(reference(rows));
      expect(r.structuredContent.coverage).toEqual({ boards_total: 2, boards_read: 2, boards_failed: 0, complete: true });
      const stages = r.structuredContent.by_stage.reduce((s: number, x: any) => s + x.count, 0);
      expect(stages).toBe(n);
      const byStatus = Object.values(r.structuredContent.by_status as Record<string, number>).reduce((s, x) => s + x, 0);
      expect(byStatus).toBe(n);
    });
  });

  it("agrega no banco: não lê linhas de demands nem de demand_assignees", async () => {
    const calls = mockClient({ demands: mass(1001, [BOARD_A, BOARD_B]) });
    await run({ team_id: TEAM });
    const targets = calls.map((c) => c.target);
    expect(targets).not.toContain("demands");
    expect(targets).not.toContain("demand_assignees");
    const rpcs = calls.filter((c) => c.target === "rpc/get_board_metrics");
    expect(rpcs.map((c) => c.args.p_board_id).sort()).toEqual([BOARD_A, BOARD_B]);
    for (const c of rpcs) expect(c.args.p_tz).toBe("America/Fortaleza");
  });

  it("ignora a marca is_overdue desatualizada e informa data, fuso e janela de referência", async () => {
    const rows = mass(1000);
    expect(rows.some((d) => d.is_overdue)).toBe(false);
    mockClient({ demands: rows });
    const s = (await run({ board_id: BOARD_A })).structuredContent;
    expect(s.counts.overdue).toBe(300);
    expect(s.reference).toMatchObject({ today: BASE_DAY, timezone: "America/Fortaleza", window_days: 7, window_end: "2027-01-04" });
    expect(s.period).toEqual({ window_days: 7, from: BASE_DAY, to: "2027-01-04" });
  });

  it("janela diferente de 7 dias usa a mesma regra e a mesma data de referência", async () => {
    const rows = mass(1001);
    mockClient({ demands: rows });
    const short = (await run({ board_id: BOARD_A, window_days: 3 })).structuredContent;
    expect(short.counts).toEqual(reference(rows, BASE_DAY, 3));
    expect(short.counts.due_soon).toBe(100); // só as que vencem hoje
    mockClient({ demands: rows });
    const wide = (await run({ board_id: BOARD_A, window_days: 30 })).structuredContent;
    expect(wide.counts).toEqual(reference(rows, BASE_DAY, 30));
    expect(wide.reference.window_end).toBe("2027-01-27");
  });

  it("fuso em que já é o dia seguinte desloca vencidas e a vencer igual à referência", async () => {
    const rows = mass(1000);
    mockClient({ demands: rows });
    const s = (await run({ board_id: BOARD_A, timezone: "Pacific/Kiritimati" })).structuredContent;
    expect(s.reference.today).toBe("2026-12-29");
    expect(s.counts).toEqual(reference(rows, "2026-12-29"));
    expect(s.counts.overdue).toBe(400);
  });

  it("escopo ausente devolve erro estruturado de validação, sem nenhuma leitura", async () => {
    const calls = mockClient({ demands: mass(10) });
    const r = await run({});
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/team_id|board_id/);
    expect(calls.length).toBe(0);
  });

  it("fuso desconhecido é erro de validação, sem nenhuma leitura", async () => {
    const calls = mockClient({ demands: mass(10) });
    const r = await run({ board_id: BOARD_A, timezone: "Marte/Olimpo" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(calls.length).toBe(0);
  });

  it("quadro que não pertence à equipe informada é erro de validação", async () => {
    const calls = mockClient({ demands: mass(10) });
    const r = await run({ board_id: OTHER_BOARD, team_id: TEAM });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(calls.some((c) => c.target.startsWith("rpc/"))).toBe(false);

    mockClient({ demands: mass(10) });
    const wrongTeam = await run({ board_id: BOARD_A, team_id: OTHER_TEAM });
    expect(wrongTeam.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });

    const rows = mass(40, [BOARD_A, BOARD_B]);
    mockClient({ demands: rows });
    const match = (await run({ board_id: BOARD_A, team_id: TEAM })).structuredContent;
    expect(match.counts).toEqual(reference(rows.filter((d) => d.board_id === BOARD_A)));
  });

  it("capacidade: informa o corte dos 20 responsáveis e quem ficou sem responsável", async () => {
    const rows = mass(5000, [BOARD_A, BOARD_B]);
    mockClient({ demands: rows });
    const s = (await run({ team_id: TEAM })).structuredContent;
    const open = rows.filter((d) => !isDelivered(d));
    const people = new Set(open.filter((d) => d.responsible_id).map((d) => d.responsible_id));
    expect(people.size).toBe(PEOPLE);
    expect(s.capacity_by_user.length).toBe(20);
    expect(s.capacity).toEqual({
      available: true, limit: 20, total_users: PEOPLE, returned: 20, truncated: true,
      unassigned_active: open.filter((d) => !d.responsible_id).length,
    });
    expect(s.warnings.some((w: string) => /20 de 25/.test(w))).toBe(true);
    const top = s.capacity_by_user[0];
    expect(top.user_id).toBe(personId(1));
    expect(top.active_count).toBe(open.filter((d) => d.responsible_id === personId(1)).length);
    expect(top.overdue_count).toBe(
      open.filter((d) => d.responsible_id === personId(1) && d.due_date && d.due_date.slice(0, 10) < BASE_DAY).length,
    );
    for (let i = 1; i < 20; i++) {
      expect(s.capacity_by_user[i - 1].active_count).toBeGreaterThanOrEqual(s.capacity_by_user[i].active_count);
    }
  });

  it("sem corte quando há até 20 responsáveis", async () => {
    mockClient({ demands: mass(15) });
    const s = (await run({ board_id: BOARD_A })).structuredContent;
    expect(s.capacity.truncated).toBe(false);
    expect(s.capacity.returned).toBe(s.capacity.total_users);
    expect(s.warnings.some((w: string) => /responsáveis/.test(w))).toBe(false);
  });

  it("falha de capacidade não vira lista vazia", async () => {
    const rows = mass(1001);
    mockClient({ demands: rows, omit: ["by_responsible"] });
    const r = await run({ board_id: BOARD_A });
    const s = r.structuredContent;
    expect(s.capacity_by_user).toBeNull();
    expect(s.capacity.available).toBe(false);
    expect(s.warnings.some((w: string) => /capacidade/i.test(w))).toBe(true);
    expect(s.counts).toEqual(reference(rows));
  });

  it("falha do cálculo no banco é erro, nunca totais zerados", async () => {
    mockClient({ demands: mass(1001), fail: { "rpc/get_board_metrics": { code: "57014", message: "statement timeout" } } });
    const board = await run({ board_id: BOARD_A });
    expect(board.isError).toBe(true);
    expect(board.structuredContent.counts).toBeUndefined();

    mockClient({ demands: mass(1001, [BOARD_A, BOARD_B]), fail: { "rpc/get_board_metrics": { code: "57014", message: "statement timeout" } } });
    const team = await run({ team_id: TEAM });
    expect(team.isError).toBe(true);

    mockClient({ demands: mass(10), fail: { boards: { code: "XX000", message: "falha simulada" } } });
    expect((await run({ team_id: TEAM })).isError).toBe(true);
  });

  it("resposta incompleta do banco é erro, não zero", async () => {
    mockClient({ demands: mass(1001), omit: ["overdue"] });
    const r = await run({ board_id: BOARD_A });
    expect(r.isError).toBe(true);
  });

  it("quadro sem leitura na equipe: resultado parcial, nunca total final", async () => {
    const rows = mass(1001, [BOARD_A, BOARD_B]);
    mockClient({ demands: rows, fail: { [`rpc/get_board_metrics:${BOARD_B}`]: { code: "42501", message: "PERMISSION_DENIED" } } });
    const s = (await run({ team_id: TEAM })).structuredContent;
    expect(s.partial).toBe(true);
    expect(s.coverage).toEqual({ boards_total: 2, boards_read: 1, boards_failed: 1, complete: false });
    expect(s.counts).toEqual(reference(rows.filter((d) => d.board_id === BOARD_A)));
    expect(s.warnings.some((w: string) => /parcia/i.test(w))).toBe(true);
    expect(s.alerts[0]).toMatch(/parcial/i);
  });

  it("leitura parcial sem atrasos não é apresentada como situação ok", async () => {
    const calm = mass(20, [BOARD_A, BOARD_B]).map((d) => ({ ...d, due_date: null }));
    mockClient({ demands: calm, fail: { [`rpc/get_board_metrics:${BOARD_B}`]: { code: "57014", message: "statement timeout" } } });
    const s = (await run({ team_id: TEAM })).structuredContent;
    expect(s.counts.overdue).toBe(0);
    expect(s.status).toBe("indeterminado");
  });

  it("janela fora do padrão que não pôde ser contada marca o quadro como não lido", async () => {
    mockClient({ demands: mass(100), fail: { "rpc/board_demand_facts": { code: "57014", message: "statement timeout" } } });
    const r = await run({ board_id: BOARD_A, window_days: 3 });
    expect(r.isError).toBe(true);
  });

  it("equipe sem quadros visíveis é identificável", async () => {
    mockClient({ demands: [], boards: [] });
    const s = (await run({ team_id: TEAM })).structuredContent;
    expect(s.counts).toEqual({ total: 0, active: 0, delivered: 0, overdue: 0, due_soon: 0 });
    expect(s.coverage.boards_total).toBe(0);
    expect(s.warnings.some((w: string) => /Nenhum quadro/.test(w))).toBe(true);
  });

  it("preserva o contrato anterior e avisa quando os identificadores de etapa não puderam ser lidos", async () => {
    const rows = mass(1000);
    mockClient({ demands: rows });
    const s = (await run({ board_id: BOARD_A })).structuredContent;
    for (const key of ["status", "scope", "period", "counts", "by_status", "by_priority", "capacity_by_user", "alerts"]) {
      expect(s).toHaveProperty(key);
    }
    expect(s.scope).toEqual({ board_id: BOARD_A, team_id: null });
    expect(Object.keys(s.counts)).toEqual(["total", "active", "delivered", "overdue", "due_soon"]);
    expect(s.by_priority).toEqual({ low: 250, medium: 250, high: 250, urgent: 250 });
    expect(s.by_status).toEqual({ [STATUS_OPEN]: 300, [STATUS_DOING]: 300, [STATUS_DONE]: 400 });
    expect(Object.keys(s.capacity_by_user[0])).toEqual(expect.arrayContaining(["user_id", "active_count", "overdue_count"]));
    expect(s.status).toBe("risco");

    mockClient({ demands: rows, fail: { board_statuses: { code: "XX000", message: "falha simulada" } } });
    const noIds = (await run({ board_id: BOARD_A })).structuredContent;
    expect(noIds.by_status).toBeNull();
    expect(noIds.by_stage.length).toBe(3);
    expect(noIds.warnings.some((w: string) => /by_status/.test(w))).toBe(true);
    expect(noIds.counts).toEqual(reference(rows));
  });
});
