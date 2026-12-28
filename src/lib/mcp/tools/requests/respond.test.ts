import { afterEach, describe, expect, it, vi } from "vitest";
import { respondToRequestTool } from "./index";
import { sb } from "../../_shared/supabase";
import { RESTRICTED_TOOLS } from "../../_shared/restrictions";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-11 — respond_to_request pelo fluxo da aplicação.
 *
 * Banco em memória com as regras do produto: a aprovação é a função `approve_demand_request`
 * (tudo ou nada; repetida, devolve a mesma demanda sem criar outra); a reunião depende de
 * `get_request_meeting_readiness` e é registrada por `upsert_demand_meeting`; rejeitar e
 * devolver são uma atualização da solicitação, permitida só a aprovadores.
 */

const USER = "10000000-0000-4000-8000-000000000111";
const BOARD = "b0000011-0000-4000-8000-000000000001";
const TEAM = "70000011-0000-4000-8000-000000000001";
const ANA = "a0000011-0000-4000-8000-000000000001";
const BRUNO = "a0000011-0000-4000-8000-000000000002";
const OUTSIDER = "a0000011-0000-4000-8000-000000000009";
const REQUESTER = "a0000011-0000-4000-8000-000000000005";
const COMMON = "c0000011-0000-4000-8000-000000000001";
const MEETING = "c0000011-0000-4000-8000-000000000002";
const NO_BOARD = "c0000011-0000-4000-8000-000000000003";
const RETURNED = "c0000011-0000-4000-8000-000000000004";
const OWN = "c0000011-0000-4000-8000-000000000005";
const INVISIBLE = "c0000011-0000-4000-8000-000000000006";
const MISSING = "c0000011-0000-4000-8000-000000000404";

const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;
const run = (input: any) => (respondToRequestTool as any).handler(input, ctx);

type Req = {
  id: string; team_id: string; board_id: string | null; created_by: string; title: string; status: string;
  rejection_reason: string | null; responded_by: string | null; responded_at: string | null;
  approved_demand_id: string | null; subdemands_plan: any[]; meeting_plan: any; visible: boolean;
};

function seed(): Req[] {
  const base = { team_id: TEAM, board_id: BOARD, created_by: REQUESTER, status: "pending", rejection_reason: null, responded_by: null, responded_at: null, approved_demand_id: null, subdemands_plan: [], meeting_plan: null, visible: true };
  return [
    { ...base, id: COMMON, title: "Solicitação fictícia", subdemands_plan: [{ title: "Sub 1" }, { title: "Sub 2", dependsOnIndex: 0 }] },
    { ...base, id: MEETING, title: "Reunião fictícia", meeting_plan: { time: "14:00", duration: "60", customMinutes: 60, createGoogleMeet: true, timezone: "America/Recife" } },
    { ...base, id: NO_BOARD, title: "Sem quadro", board_id: null },
    { ...base, id: RETURNED, title: "Devolvida", status: "returned", rejection_reason: "Faltou detalhe", responded_by: USER, responded_at: "2026-12-20T12:00:00.000Z" },
    { ...base, id: OWN, title: "Minha solicitação", created_by: USER },
    { ...base, id: INVISIBLE, title: "Solicitação de outra equipe", visible: false },
  ];
}

type Opts = {
  failRpc?: Record<string, { code?: string; message: string }>;
  approveWithoutParent?: boolean;
  organizerConnected?: boolean;
  readinessNull?: boolean;
  denyWrites?: boolean;
  /** Papel da conta: aprovador do quadro por padrão. */
  boardRole?: string | null;
  teamRole?: string | null;
};

function mockDb(requests: Req[], opts: Opts = {}) {
  const demands: Array<{ id: string; parent_demand_id: string | null; request: string; created_at: string }> = [];
  const meetings: Array<{ id: string; demand_id: string; starts_at: string; ends_at: string; timezone: string; sync_status: string }> = [];
  const writes: Array<{ via: string; id: string }> = [];
  const calls: Array<{ target: string; steps: any[][]; args?: any }> = [];
  const members = [
    { board_id: BOARD, user_id: ANA, role: "executor" }, { board_id: BOARD, user_id: BRUNO, role: "executor" },
    ...(opts.boardRole === null ? [] : [{ board_id: BOARD, user_id: USER, role: opts.boardRole ?? "moderator" }]),
  ];
  const teamMembers = opts.teamRole ? [{ team_id: TEAM, user_id: USER, role: opts.teamRole }] : [];
  let seq = 0;
  const newId = (p: string) => `${p}000011-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

  const tables: Record<string, any[]> = {
    demand_requests: requests, demands, demand_meetings: meetings, board_members: members, team_members: teamMembers,
  };

  const table = (call: (typeof calls)[number]) => {
    const rows = tables[call.target];
    if (!rows) throw new Error(`Tabela não prevista: ${call.target}`);
    const op = call.steps.find(([k]) => ["update", "delete", "insert", "upsert"].includes(k))?.[0] ?? "select";
    if (op !== "select" && !(op === "update" && call.target === "demand_requests")) throw new Error(`Gravação não prevista: ${op} em ${call.target}`);
    const single = call.steps.some(([k]) => k === "maybeSingle");
    let match = rows.filter((r: any) => r.visible !== false);
    for (const [k, col, val] of call.steps) {
      if (k === "eq") match = match.filter((r: any) => r[col] === val);
      if (k === "in") match = match.filter((r: any) => (val as any[]).includes(r[col]));
    }
    if (op === "update") {
      if (opts.denyWrites) match = [];
      const patch = call.steps.find(([k]) => k === "update")![1];
      for (const r of match) { Object.assign(r, patch); writes.push({ via: "update", id: r.id }); }
    }
    const out = match.map(({ visible: _v, ...r }: any) => ({ ...r }));
    return { data: single ? out[0] ?? null : out, error: null };
  };

  const rpc = (name: string, args: any) => {
    if (opts.failRpc?.[name]) return { data: null, error: opts.failRpc[name] };
    const r = requests.find((x) => x.id === args.p_request_id);
    if (name === "get_request_meeting_readiness") {
      if (!r || opts.readinessNull) return { data: null, error: null };
      return { data: { is_meeting: r.meeting_plan !== null, organizer_connected: r.meeting_plan === null || opts.organizerConnected !== false }, error: null };
    }
    if (name === "approve_demand_request") {
      if (!r) return { data: null, error: { code: "P0001", message: "Solicitação não encontrada" } };
      if (r.status === "approved") {
        if (r.approved_demand_id) return { data: { parent_id: r.approved_demand_id, subdemand_ids: [], already_approved: true }, error: null };
        return { data: null, error: { code: "P0001", message: "Solicitação já aprovada" } };
      }
      if (r.status !== "pending") return { data: null, error: { code: "P0001", message: "Apenas solicitações pendentes podem ser aprovadas" } };
      if (opts.approveWithoutParent) return { data: { subdemand_ids: [] }, error: null };
      const parent = newId("d");
      demands.push({ id: parent, parent_demand_id: null, request: r.id, created_at: `2026-12-28T15:00:0${seq}.000Z` });
      const subs = r.subdemands_plan.map(() => {
        const id = newId("d");
        demands.push({ id, parent_demand_id: parent, request: r.id, created_at: `2026-12-28T15:00:0${seq}.000Z` });
        return id;
      });
      Object.assign(r, { status: "approved", approved_demand_id: parent, responded_by: USER, rejection_reason: null });
      writes.push({ via: "rpc/approve", id: r.id });
      return { data: { parent_id: parent, subdemand_ids: subs, already_approved: false }, error: null };
    }
    if (name === "upsert_demand_meeting") {
      const id = newId("e");
      meetings.push({ id, demand_id: args.p_demand_id, starts_at: args.p_starts_at, ends_at: args.p_ends_at, timezone: args.p_timezone, sync_status: "pending" });
      writes.push({ via: "rpc/meeting", id });
      return { data: id, error: null };
    }
    throw new Error(`Função não prevista: ${name}`);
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
  const req = (id: string) => requests.find((r) => r.id === id)!;
  const rpcs = (name: string) => calls.filter((c) => c.target === `rpc/${name}`);
  return { requests, demands, meetings, writes, calls, req, rpcs, opts };
}

const strip = (r: any) => {
  const { generated_at: _g, ...rest } = r.structuredContent ?? {};
  return { isError: r.isError === true, text: r.content?.[0]?.text, ...rest };
};
const approve = (id: string, extra: any = {}) => run({ request_id: id, action: "approve", responsible_user_id: ANA, due_date: "2027-02-10", ...extra });

afterEach(() => vi.clearAllMocks());

describe("MCP-11 — aprovação pelo fluxo da aplicação", () => {
  it("a rota saiu da trava P0 nesta issue", () => {
    expect(Object.keys(RESTRICTED_TOOLS)).not.toContain("respond_to_request");
  });

  it("aprovação comum cria a demanda pela função de negócio e só confirma com o ID criado", async () => {
    const db = mockDb(seed());
    const r = await approve(COMMON, { follower_user_ids: [BRUNO, ANA, BRUNO] });
    expect(r.isError).not.toBe(true);
    const parent = db.req(COMMON).approved_demand_id;
    expect(parent).toBeTruthy();
    expect(r.structuredContent).toMatchObject({ success: true, operation: "update", effect: "confirmed", status: "approved", request_id: COMMON, parent_id: parent, meeting: null });
    expect(r.structuredContent.subdemand_ids).toHaveLength(2);
    expect(r.structuredContent.request).toMatchObject({ id: COMMON, status: "approved", approved_demand_id: parent });
    expect(db.rpcs("approve_demand_request")[0].args).toEqual({ p_request_id: COMMON, p_assignee_ids: [ANA, BRUNO], p_due_date: "2027-02-10" });
    expect(db.calls.some((c) => c.target === "demand_requests" && c.steps.some(([k]) => k === "update"))).toBe(false);
  });

  it("aprovar duas vezes devolve o mesmo parent_id e um único conjunto de subdemandas", async () => {
    const db = mockDb(seed());
    const first = await approve(COMMON);
    const second = await approve(COMMON);
    const third = await run({ request_id: COMMON, action: "approve" });
    expect(first.structuredContent.effect).toBe("confirmed");
    for (const r of [second, third]) {
      expect(r.isError).not.toBe(true);
      expect(r.structuredContent).toMatchObject({ success: true, effect: "already_applied", parent_id: first.structuredContent.parent_id });
      expect(r.structuredContent.subdemand_ids).toEqual(first.structuredContent.subdemand_ids);
    }
    expect(db.demands).toHaveLength(3);
    expect(db.writes).toEqual([{ via: "rpc/approve", id: COMMON }]);
  });

  it("falha na criação mantém a solicitação pendente e não anuncia sucesso", async () => {
    const db = mockDb(seed(), { failRpc: { approve_demand_request: { code: "23503", message: "falha simulada na criação" } } });
    const r = await approve(COMMON);
    expect(r.isError).toBe(true);
    expect(r.structuredContent.success).toBe(false);
    expect(r.structuredContent.detail).toMatch(/nenhuma demanda foi criada/i);
    expect(db.req(COMMON)).toMatchObject({ status: "pending", approved_demand_id: null });
    expect(db.demands).toHaveLength(0);
  });

  it("função que não devolve a demanda criada não vira aprovação confirmada", async () => {
    mockDb(seed(), { approveWithoutParent: true });
    const r = await approve(COMMON);
    expect(r.isError).toBe(true);
    expect(r.structuredContent.success).toBe(false);
  });

  it("aprovar exige responsável, e ele precisa ser do quadro; nada é criado", async () => {
    const db = mockDb(seed());
    const none = await run({ request_id: COMMON, action: "approve", due_date: "2027-02-10" });
    const outsider = await approve(COMMON, { responsible_user_id: OUTSIDER });
    const followerOut = await approve(COMMON, { follower_user_ids: [OUTSIDER] });
    for (const r of [none, outsider, followerOut]) expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(none.structuredContent.detail).toMatch(/responsible_user_id/);
    expect(db.rpcs("approve_demand_request")).toHaveLength(0);
    expect(db.req(COMMON).status).toBe("pending");
  });

  it("solicitação sem quadro ou que não está pendente é recusada antes da função", async () => {
    const db = mockDb(seed());
    const noBoard = await approve(NO_BOARD);
    const returned = await approve(RETURNED);
    for (const r of [noBoard, returned]) expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.rpcs("approve_demand_request")).toHaveLength(0);
    expect(db.req(RETURNED).status).toBe("returned");
  });

  it("solicitação invisível e inexistente recebem a mesma resposta, sem chamar função alguma", async () => {
    const db = mockDb(seed());
    const hidden = await approve(INVISIBLE);
    const absent = await approve(MISSING);
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(JSON.stringify(hidden)).not.toContain("outra equipe");
    expect(db.calls.filter((c) => c.target.startsWith("rpc/"))).toHaveLength(0);
  });

  it("recusa de permissão da função mantém a solicitação pendente", async () => {
    const db = mockDb(seed(), { failRpc: { approve_demand_request: { code: "P0001", message: "Você não tem permissão de aprovador neste quadro" } } });
    const r = await approve(COMMON);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "PERMISSION_DENIED" });
    expect(db.req(COMMON).status).toBe("pending");
  });
});

describe("MCP-11 — solicitação de reunião", () => {
  it("organizador sem agenda conectada recebe orientação clara e nada é aprovado", async () => {
    const db = mockDb(seed(), { organizerConnected: false });
    const r = await approve(MEETING);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/Google Calendar/);
    expect(r.structuredContent.detail).toMatch(/solicitante/i);
    expect(db.rpcs("approve_demand_request")).toHaveLength(0);
    expect(db.req(MEETING).status).toBe("pending");
  });

  it("reunião sem data recebe orientação e nada é aprovado", async () => {
    const db = mockDb(seed());
    const r = await run({ request_id: MEETING, action: "approve", responsible_user_id: ANA });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/due_date/);
    expect(db.rpcs("approve_demand_request")).toHaveLength(0);
  });

  it("requisitos que não puderam ser conferidos não viram aprovação", async () => {
    const db = mockDb(seed(), { readinessNull: true });
    const r = await approve(MEETING);
    expect(r.isError).toBe(true);
    expect(db.rpcs("approve_demand_request")).toHaveLength(0);
    const failed = mockDb(seed(), { failRpc: { get_request_meeting_readiness: { message: "falha simulada" } } });
    const r2 = await approve(MEETING);
    expect(r2.isError).toBe(true);
    expect(failed.rpcs("approve_demand_request")).toHaveLength(0);
  });

  it("reunião com requisitos atendidos aprova e registra a reunião no horário do plano", async () => {
    const db = mockDb(seed());
    const r = await approve(MEETING);
    expect(r.structuredContent).toMatchObject({ success: true, effect: "confirmed", parent_id: db.req(MEETING).approved_demand_id });
    expect(r.structuredContent.meeting).toMatchObject({ scheduled: true, starts_at: "2027-02-10T17:00:00.000Z", ends_at: "2027-02-10T18:00:00.000Z", timezone: "America/Recife", calendar_sync: "pending" });
    expect(db.rpcs("upsert_demand_meeting")[0].args).toEqual({
      p_demand_id: db.req(MEETING).approved_demand_id, p_starts_at: "2027-02-10T17:00:00.000Z", p_ends_at: "2027-02-10T18:00:00.000Z",
      p_timezone: "America/Recife", p_create_google_meet: true,
    });
    expect(r.structuredContent.warnings.join(" ")).toMatch(/Google Calendar/);
  });

  it("repetir a aprovação da reunião não cria outra demanda nem outra reunião", async () => {
    const db = mockDb(seed());
    const first = await approve(MEETING);
    const second = await approve(MEETING);
    expect(second.structuredContent).toMatchObject({ success: true, effect: "already_applied", parent_id: first.structuredContent.parent_id });
    expect(second.structuredContent.meeting).toMatchObject({ scheduled: true, meeting_id: first.structuredContent.meeting.meeting_id });
    expect(db.demands).toHaveLength(1);
    expect(db.meetings).toHaveLength(1);
    expect(db.rpcs("upsert_demand_meeting")).toHaveLength(1);
  });

  it("falha ao registrar a reunião depois da aprovação é avisada, e a repetição completa o que faltou", async () => {
    const db = mockDb(seed(), { failRpc: { upsert_demand_meeting: { message: "falha simulada" } } });
    const first = await approve(MEETING);
    expect(first.structuredContent).toMatchObject({ success: true, effect: "confirmed" });
    expect(first.structuredContent.meeting).toMatchObject({ scheduled: false });
    expect(first.structuredContent.warnings.join(" ")).toMatch(/reunião/i);
    delete db.opts.failRpc;
    const second = await approve(MEETING);
    expect(second.structuredContent).toMatchObject({ success: true, effect: "already_applied", parent_id: first.structuredContent.parent_id });
    expect(second.structuredContent.meeting).toMatchObject({ scheduled: true });
    expect(db.demands).toHaveLength(1);
    expect(db.meetings).toHaveLength(1);
  });
});

describe("MCP-11 — rejeitar e devolver", () => {
  it("exigem justificativa e não consultam o banco sem ela", async () => {
    const db = mockDb(seed());
    const a = await run({ request_id: COMMON, action: "reject" });
    const b = await run({ request_id: COMMON, action: "return", reason: "  a " });
    for (const r of [a, b]) expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.calls).toEqual([]);
  });

  it("rejeitar grava o motivo, devolve a solicitação e não cria demanda", async () => {
    const db = mockDb(seed());
    const r = await run({ request_id: COMMON, action: "reject", reason: "  Fora do escopo  " });
    expect(r.structuredContent).toMatchObject({ success: true, effect: "confirmed", status: "rejected", demand_created: false });
    expect(r.structuredContent.request).toMatchObject({ id: COMMON, status: "rejected", rejection_reason: "Fora do escopo", responded_by: USER });
    expect(db.demands).toHaveLength(0);
    expect(db.calls.filter((c) => c.target.startsWith("rpc/"))).toHaveLength(0);
  });

  it("devolver grava o motivo; repetir não grava de novo", async () => {
    const db = mockDb(seed());
    const first = await run({ request_id: COMMON, action: "return", reason: "Faltou o briefing" });
    const second = await run({ request_id: COMMON, action: "return", reason: "Faltou o briefing" });
    expect(first.structuredContent).toMatchObject({ success: true, effect: "confirmed", status: "returned", demand_created: false });
    expect(second.structuredContent).toMatchObject({ success: true, effect: "already_applied", status: "returned" });
    expect(db.writes).toEqual([{ via: "update", id: COMMON }]);
    expect(db.demands).toHaveLength(0);
  });

  it("solicitação já aprovada não pode ser rejeitada nem devolvida", async () => {
    const db = mockDb(seed());
    await approve(COMMON);
    const r = await run({ request_id: COMMON, action: "reject", reason: "Mudou de ideia" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.req(COMMON).status).toBe("approved");
  });

  it("sem linha alterada não anuncia sucesso", async () => {
    const db = mockDb(seed(), { denyWrites: true });
    const r = await run({ request_id: COMMON, action: "return", reason: "Faltou o briefing" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(db.req(COMMON).status).toBe("pending");
  });

  it("quem pediu e não é aprovador não devolve nem rejeita a própria solicitação", async () => {
    const db = mockDb(seed(), { boardRole: "requester" });
    const r = await run({ request_id: OWN, action: "return", reason: "Quero refazer" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "PERMISSION_DENIED" });
    expect(db.writes).toEqual([]);
    const admin = mockDb(seed(), { boardRole: null, teamRole: "admin" });
    const ok = await run({ request_id: OWN, action: "return", reason: "Quero refazer" });
    expect(ok.structuredContent).toMatchObject({ success: true, status: "returned" });
    expect(admin.writes).toHaveLength(1);
  });

  it("solicitação invisível e inexistente recebem a mesma resposta", async () => {
    const db = mockDb(seed());
    const hidden = await run({ request_id: INVISIBLE, action: "reject", reason: "Motivo qualquer" });
    const absent = await run({ request_id: MISSING, action: "reject", reason: "Motivo qualquer" });
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(db.writes).toEqual([]);
  });
});
