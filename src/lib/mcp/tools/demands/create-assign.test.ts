import { afterEach, describe, expect, it, vi } from "vitest";
import { assignDemandTool, createDemandTool } from "./index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-09 — criação com responsáveis e troca de responsável, cada uma em uma transação.
 *
 * Banco em memória com as regras conferidas no banco real (ver docs/mcp/MCP-09-*.md):
 * etapa = status_id de um vínculo ativo do quadro; um único principal por demanda (índice
 * único); pessoa de férias no prazo não pode ser incluída (gatilho); as duas funções novas
 * são tudo ou nada. As gravações diretas em tabela do fluxo antigo também são simuladas,
 * para que a linha de base mostre o defeito.
 */

const id = (p: string, n: number) => `${p}0000009-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ANA = id("5", 1), BRUNO = id("5", 2), CARLA = id("5", 3), DANI = id("5", 4), EVA = id("5", 5);
const BOARD_A = id("b", 1), BOARD_B = id("b", 2), HIDDEN_BOARD = id("b", 9);
const TEAM = id("e", 1);
// IDs de etapa (status_id) e de vínculo (board_statuses.id) são sempre diferentes.
const ST_REQ = id("c", 1), ST_START = id("c", 2), ST_DOING = id("c", 3), ST_DONE = id("c", 4), ST_OFF = id("c", 5), ST_ADMIN = id("c", 6), ST_B = id("c", 7);
const LK_REQ = id("a", 1), LK_START = id("a", 2), LK_DOING = id("a", 3), LK_DONE = id("a", 4), LK_OFF = id("a", 5), LK_ADMIN = id("a", 6), LK_B = id("a", 7);
const EXISTING = id("d", 1);

const ctxOf = (user: string) => ({ isAuthenticated: () => true, getUserId: () => user, getToken: () => "token-sintetico" }) as any;
const tick = () => new Promise((r) => setTimeout(r, 0));

type State = {
  boards: Array<{ id: string; team_id: string }>;
  stages: Array<{ id: string; board_id: string; status_id: string; position: number; is_active: boolean; visible_to_roles: string[] | null; name: string }>;
  members: Array<{ board_id: string; user_id: string; role: string }>;
  demands: any[];
  assignees: Array<{ id: string; demand_id: string; user_id: string; is_primary: boolean }>;
  unavailable: Set<string>;
};

function seed(): State {
  return {
    boards: [{ id: BOARD_A, team_id: TEAM }, { id: BOARD_B, team_id: TEAM }],
    stages: [
      { id: LK_REQ, board_id: BOARD_A, status_id: ST_REQ, position: 0, is_active: true, visible_to_roles: null, name: "Solicitações" },
      { id: LK_START, board_id: BOARD_A, status_id: ST_START, position: 1, is_active: true, visible_to_roles: null, name: "A Iniciar" },
      { id: LK_DOING, board_id: BOARD_A, status_id: ST_DOING, position: 2, is_active: true, visible_to_roles: null, name: "Fazendo" },
      { id: LK_DONE, board_id: BOARD_A, status_id: ST_DONE, position: 3, is_active: true, visible_to_roles: null, name: "Entregue" },
      { id: LK_OFF, board_id: BOARD_A, status_id: ST_OFF, position: 4, is_active: false, visible_to_roles: null, name: "Etapa desligada" },
      { id: LK_ADMIN, board_id: BOARD_A, status_id: ST_ADMIN, position: 5, is_active: true, visible_to_roles: ["admin"], name: "Só administração" },
      { id: LK_B, board_id: BOARD_B, status_id: ST_B, position: 0, is_active: true, visible_to_roles: null, name: "A Iniciar" },
    ],
    members: [ANA, BRUNO, CARLA, DANI].map((user_id) => ({ board_id: BOARD_A, user_id, role: "executor" })),
    demands: [{ id: EXISTING, board_id: BOARD_A, team_id: TEAM, title: "Demanda fictícia existente", status_id: ST_START, created_by: ANA }],
    assignees: [
      { id: id("f", 1), demand_id: EXISTING, user_id: BRUNO, is_primary: true },
      { id: id("f", 2), demand_id: EXISTING, user_id: CARLA, is_primary: false },
    ],
    unavailable: new Set([DANI]), // de férias no prazo
  };
}

const pg = (code: string, message: string) => ({ code, message });
class Raise extends Error { constructor(public pgError: { code: string; message: string }) { super(pgError.message); } }

function mockDb(state: State, opts: { user?: string; missingFunctions?: boolean; nullRpc?: boolean } = {}) {
  const user = opts.user ?? ANA;
  const calls: Array<{ target: string; args?: any; steps: any[][] }> = [];
  const locks = new Map<string, Promise<unknown>>();
  let seq = 100;
  const visibleBoards = () => state.members.filter((m) => m.user_id === user).map((m) => m.board_id);
  const primaries = (demandId: string) => state.assignees.filter((a) => a.demand_id === demandId && a.is_primary);
  const addAssignee = (row: { demand_id: string; user_id: string; is_primary: boolean }) => {
    if (state.unavailable.has(row.user_id)) throw new Raise(pg("23514", "ASSIGNEE_UNAVAILABLE: Pessoa fictícia não pode receber essa demanda porque estará de férias."));
    if (state.assignees.some((a) => a.demand_id === row.demand_id && a.user_id === row.user_id)) throw new Raise(pg("23505", "duplicate key value violates unique constraint"));
    if (row.is_primary && primaries(row.demand_id).length) throw new Raise(pg("23505", 'duplicate key value violates unique constraint "da_one_primary_per_demand"'));
    const created = { id: id("f", ++seq), ...row };
    state.assignees.push(created);
    return created;
  };
  const atomic = async <T>(fn: () => Promise<T> | T) => {
    const snapshot = { demands: structuredClone(state.demands), assignees: structuredClone(state.assignees) };
    try { return { data: await fn(), error: null }; }
    catch (e) {
      state.demands = snapshot.demands; state.assignees = snapshot.assignees;
      if (e instanceof Raise) return { data: null, error: e.pgError };
      throw e;
    }
  };

  const rpc = async (name: string, args: any) => {
    if (opts.missingFunctions) return { data: null, error: pg("PGRST202", `Could not find the function public.${name} in the schema cache`) };
    if (opts.nullRpc) return { data: null, error: null };
    if (name === "create_demand_with_assignees") {
      return atomic(() => {
        const d = args.p_demand;
        if (!visibleBoards().includes(d.board_id)) throw new Raise(pg("P0002", "NOT_FOUND: quadro não encontrado"));
        if (!state.stages.some((s) => s.board_id === d.board_id && s.status_id === d.status_id && s.is_active)) {
          throw new Raise(pg("22023", "VALIDATION: a etapa informada não é uma etapa ativa deste quadro"));
        }
        const people = [...new Set([args.p_responsible_user_id, ...(args.p_follower_user_ids ?? [])])];
        const outside = people.filter((u) => !state.members.some((m) => m.board_id === d.board_id && m.user_id === u));
        if (outside.length) throw new Raise(pg("22023", `VALIDATION: ${outside.length} pessoa(s) indicada(s) não participa(m) deste quadro`));
        const demand = { id: id("d", ++seq), team_id: TEAM, created_by: user, ...d };
        state.demands.push(demand);
        for (const u of people) addAssignee({ demand_id: demand.id, user_id: u, is_primary: u === args.p_responsible_user_id });
        return {
          demand,
          assignees: state.assignees.filter((a) => a.demand_id === demand.id).map(({ user_id, is_primary }) => ({ user_id, is_primary })),
        };
      });
    }
    if (name === "set_demand_responsible") {
      const key = args.p_demand_id;
      const run = (locks.get(key) ?? Promise.resolve()).then(() => atomic(async () => {
        const demand = state.demands.find((x) => x.id === key && visibleBoards().includes(x.board_id));
        if (!demand) throw new Raise(pg("P0002", "NOT_FOUND: demanda não encontrada"));
        if (!state.members.some((m) => m.board_id === demand.board_id && m.user_id === args.p_user_id)) {
          throw new Raise(pg("22023", "VALIDATION: a pessoa indicada não participa do quadro desta demanda"));
        }
        const previous = primaries(key)[0]?.user_id ?? null;
        let effect = "confirmed";
        if (previous === args.p_user_id) effect = "already_applied";
        else {
          for (const a of primaries(key)) a.is_primary = false;
          await tick(); // outra chamada tentaria entrar aqui; a trava do banco não deixa
          const existing = state.assignees.find((a) => a.demand_id === key && a.user_id === args.p_user_id);
          if (existing) existing.is_primary = true;
          else addAssignee({ demand_id: key, user_id: args.p_user_id, is_primary: true });
        }
        return {
          effect, demand_id: key, previous_responsible_user_id: previous,
          assignee: { ...state.assignees.find((a) => a.demand_id === key && a.user_id === args.p_user_id) },
          assignees: state.assignees.filter((a) => a.demand_id === key).map(({ user_id, is_primary }) => ({ user_id, is_primary })),
        };
      }));
      locks.set(key, run.catch(() => undefined));
      return run;
    }
    throw new Error(`Função não prevista: ${name}`);
  };

  const table = async (call: (typeof calls)[number]) => {
    await tick();
    const steps = call.steps;
    const has = (k: string) => steps.some(([x]) => x === k);
    const eq = (rows: any[]) => steps.filter(([k]) => k === "eq").reduce((r, [, col, val]) => r.filter((x: any) => x[col] === val), rows);
    const single = has("maybeSingle");
    const out = (rows: any[]) => ({ data: single ? rows[0] ?? null : rows, error: null });
    try {
      if (call.target === "boards") return out(eq(state.boards.filter((b) => visibleBoards().includes(b.id))));
      if (call.target === "board_members") return out(eq(state.members));
      if (call.target === "board_statuses") {
        const rows = eq(state.stages.filter((s) => visibleBoards().includes(s.board_id)))
          .sort((a: any, b: any) => a.position - b.position)
          .map((s: any) => ({ ...s, status: { id: s.status_id, name: s.name } }));
        return out(has("limit") ? rows.slice(0, 1) : rows);
      }
      if (call.target === "demands") { // só o fluxo antigo grava aqui
        const patch = steps.find(([k]) => k === "insert")?.[1];
        if (!patch) return out(eq(state.demands));
        const demand = { id: id("d", ++seq), ...patch };
        state.demands.push(demand);
        return out([demand]);
      }
      if (call.target === "demand_assignees") { // só o fluxo antigo grava aqui
        const insert = steps.find(([k]) => k === "insert")?.[1];
        const upsert = steps.find(([k]) => k === "upsert")?.[1];
        const update = steps.find(([k]) => k === "update")?.[1];
        if (insert) return out((Array.isArray(insert) ? insert : [insert]).map(addAssignee));
        if (update) { const rows = eq(state.assignees); rows.forEach((r: any) => Object.assign(r, update)); return out(rows); }
        if (upsert) {
          const existing = state.assignees.find((a) => a.demand_id === upsert.demand_id && a.user_id === upsert.user_id);
          if (!existing) return out([addAssignee(upsert)]);
          if (upsert.is_primary && primaries(upsert.demand_id).some((p) => p !== existing)) throw new Raise(pg("23505", "da_one_primary_per_demand"));
          Object.assign(existing, upsert);
          return out([existing]);
        }
        return out(eq(state.assignees));
      }
    } catch (e) {
      if (e instanceof Raise) return { data: null, error: e.pgError };
      throw e;
    }
    throw new Error(`Leitura não prevista: ${call.target}`);
  };

  const make = (target: string, args?: any) => {
    const call = { target, args, steps: [] as any[][] };
    calls.push(call);
    const chain: any = new Proxy({}, {
      get(_t, key) {
        if (key === "then") {
          return (res: any, rej: any) =>
            (target.startsWith("rpc/") ? rpc(target.slice(4), args) : table(call)).then(res, rej);
        }
        return (...a: any[]) => { call.steps.push([key, ...a]); return chain; };
      },
    });
    return chain;
  };
  vi.mocked(sb).mockReturnValue({ from: (t: string) => make(t), rpc: (n: string, a: any) => make(`rpc/${n}`, a) } as any);
  return { calls, state };
}

const create = (input: any, user = ANA) => (createDemandTool as any).handler(input, ctxOf(user));
const assign = (input: any, user = ANA) => (assignDemandTool as any).handler(input, ctxOf(user));
const rpcCalls = (calls: any[], name: string) => calls.filter((c) => c.target === `rpc/${name}`);
const directWrites = (calls: any[]) =>
  calls.filter((c) => !c.target.startsWith("rpc/") && c.steps.some(([k]: any[]) => ["insert", "update", "upsert", "delete"].includes(k)));
const people = (state: State, demandId: string) =>
  state.assignees.filter((a) => a.demand_id === demandId).map((a) => `${a.user_id.slice(-1)}${a.is_primary ? "*" : ""}`).sort().join(",");

afterEach(() => vi.clearAllMocks());

describe("MCP-09 — create_demand em uma transação", () => {
  it("sem etapa informada, usa o status_id da etapa de entrada ativa, nunca o ID do vínculo", async () => {
    const { calls, state } = mockDb(seed());
    const r = await create({ board_id: BOARD_A, title: "Demanda fictícia nova", responsible_user_id: BRUNO });
    expect(r.isError).not.toBe(true);
    const [rpc] = rpcCalls(calls, "create_demand_with_assignees");
    expect(rpc.args.p_demand.status_id).toBe(ST_START); // "A Iniciar", não "Solicitações" nem "Fazendo"
    expect([LK_REQ, LK_START, LK_DOING]).not.toContain(rpc.args.p_demand.status_id);
    const stages = calls.find((c) => c.target === "board_statuses")!;
    expect(stages.steps.some(([k, col, val]) => k === "eq" && col === "is_active" && val === true)).toBe(true);
    expect(r.structuredContent.demand.status_id).toBe(ST_START);
    expect(state.demands.length).toBe(2);
  });

  it("cria demanda e vínculos em uma única chamada ao banco, sem gravação direta em tabela", async () => {
    const { calls, state } = mockDb(seed());
    const r = await create({
      board_id: BOARD_A, title: "Demanda fictícia nova", status_id: ST_DOING,
      responsible_user_id: BRUNO, follower_user_ids: [CARLA, BRUNO, CARLA],
    });
    expect(r.structuredContent).toMatchObject({ success: true, operation: "create", effect: "confirmed", responsible_user_id: BRUNO });
    expect(rpcCalls(calls, "create_demand_with_assignees").length).toBe(1);
    expect(directWrites(calls)).toEqual([]);
    const created = r.structuredContent.demand;
    expect(people(state, created.id)).toBe("2*,3");
    expect(r.structuredContent.assignees).toEqual(expect.arrayContaining([
      { user_id: BRUNO, is_primary: true }, { user_id: CARLA, is_primary: false },
    ]));
    expect(rpcCalls(calls, "create_demand_with_assignees")[0].args.p_follower_user_ids).toEqual([CARLA]);
  });

  it("etapa explícita de outro quadro é recusada, sem criar nada", async () => {
    const { calls, state } = mockDb(seed());
    const r = await create({ board_id: BOARD_A, title: "Etapa errada", status_id: ST_B, responsible_user_id: BRUNO });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(rpcCalls(calls, "create_demand_with_assignees").length).toBe(0);
    expect(directWrites(calls)).toEqual([]);
    expect(state.demands.length).toBe(1);
  });

  it("ID do vínculo no lugar do status_id é recusado, com a orientação certa", async () => {
    const { state } = mockDb(seed());
    const r = await create({ board_id: BOARD_A, title: "ID trocado", status_id: LK_START, responsible_user_id: BRUNO });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/status_id/);
    expect(state.demands.length).toBe(1);
  });

  it("etapa desligada ou não visível para o papel é recusada", async () => {
    const { state } = mockDb(seed());
    for (const status_id of [ST_OFF, ST_ADMIN]) {
      const r = await create({ board_id: BOARD_A, title: "Etapa não permitida", status_id, responsible_user_id: BRUNO });
      expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    }
    expect(state.demands.length).toBe(1);
  });

  it("falha de vínculo obrigatório desfaz toda a criação", async () => {
    const { state } = mockDb(seed());
    const before = { demands: state.demands.length, assignees: state.assignees.length };
    const r = await create({ board_id: BOARD_A, title: "Vínculo que falha", responsible_user_id: BRUNO, follower_user_ids: [DANI] });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(r.structuredContent.detail).toMatch(/férias/);
    expect(r.structuredContent.demand).toBeUndefined();
    expect({ demands: state.demands.length, assignees: state.assignees.length }).toEqual(before);
  });

  it("pessoa que não participa do quadro impede a criação inteira", async () => {
    const { state } = mockDb(seed());
    const r = await create({ board_id: BOARD_A, title: "Pessoa de fora", responsible_user_id: EVA });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(state.demands.length).toBe(1);
  });

  it("preserva aeiou_origin, converte a prioridade e não envia o autor pelo cliente", async () => {
    const { calls } = mockDb(seed());
    const origin = { pillar: "A", source_tool: "ferramenta-ficticia", recommendation_id: "rec-1" };
    const r = await create({
      board_id: BOARD_A, title: "Com origem", responsible_user_id: BRUNO, priority: "high",
      due_date: "2027-01-15", description: "Texto", aeiou_origin: origin,
    });
    const args = rpcCalls(calls, "create_demand_with_assignees")[0].args;
    expect(args.p_demand).toMatchObject({ aeiou_origin: origin, priority: "alta", due_date: "2027-01-15", description: "Texto" });
    expect(args.p_demand).not.toHaveProperty("created_by");
    expect(args.p_demand).not.toHaveProperty("team_id");
    expect(r.structuredContent.demand.aeiou_origin).toEqual(origin);
  });

  it("sem responsável informado, quem cria fica como responsável e isso é avisado", async () => {
    const { state } = mockDb(seed());
    const r = await create({ board_id: BOARD_A, title: "Sem responsável informado", follower_user_ids: [CARLA] });
    expect(r.structuredContent.responsible_user_id).toBe(ANA);
    expect(r.structuredContent.warnings.some((w: string) => /responsável/.test(w))).toBe(true);
    expect(people(state, r.structuredContent.demand.id)).toBe("1*,3");
  });

  it("quadro invisível não é distinguível de quadro inexistente e nada é chamado para gravar", async () => {
    const { calls } = mockDb(seed(), { user: EVA });
    const hidden = await create({ board_id: BOARD_A, title: "Conta de fora", responsible_user_id: EVA }, EVA);
    const absent = await create({ board_id: HIDDEN_BOARD, title: "Conta de fora", responsible_user_id: EVA }, EVA);
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND" });
    expect(hidden.structuredContent.detail).toBe(absent.structuredContent.detail);
    expect(rpcCalls(calls, "create_demand_with_assignees").length).toBe(0);
  });

  it("retorno vazio do banco não é anunciado como criação", async () => {
    mockDb(seed(), { nullRpc: true });
    const r = await create({ board_id: BOARD_A, title: "Sem retorno", responsible_user_id: BRUNO });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.demand).toBeUndefined();
  });

  it("funções ainda não instaladas no banco: indisponível, nunca o fluxo antigo", async () => {
    const { calls } = mockDb(seed(), { missingFunctions: true });
    const r = await create({ board_id: BOARD_A, title: "Sem função", responsible_user_id: BRUNO });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "UNSUPPORTED" });
    expect(directWrites(calls)).toEqual([]);
    const s = await assign({ demand_id: EXISTING, user_id: CARLA });
    expect(s.structuredContent).toMatchObject({ success: false, error_code: "UNSUPPORTED" });
  });
});

describe("MCP-09 — assign_demand em uma transação", () => {
  it("troca o responsável em uma chamada; o anterior vira acompanhante", async () => {
    const { calls, state } = mockDb(seed());
    expect(people(state, EXISTING)).toBe("2*,3");
    const r = await assign({ demand_id: EXISTING, user_id: CARLA });
    expect(r.structuredContent).toMatchObject({
      success: true, operation: "update", effect: "confirmed", previous_responsible_user_id: BRUNO,
    });
    expect(r.structuredContent.assignee).toMatchObject({ user_id: CARLA, is_primary: true });
    expect(people(state, EXISTING)).toBe("2,3*");
    expect(rpcCalls(calls, "set_demand_responsible").length).toBe(1);
    expect(directWrites(calls)).toEqual([]);
  });

  it("pessoa nova entra como responsável e ninguém é removido", async () => {
    const { state } = mockDb(seed());
    await assign({ demand_id: EXISTING, user_id: ANA });
    expect(people(state, EXISTING)).toBe("1*,2,3");
  });

  it("repetir a mesma atribuição informa estado já aplicado", async () => {
    const { state } = mockDb(seed());
    const r = await assign({ demand_id: EXISTING, user_id: BRUNO });
    expect(r.structuredContent).toMatchObject({ success: true, effect: "already_applied" });
    expect(people(state, EXISTING)).toBe("2*,3");
  });

  it("se a troca falhar, o responsável original permanece", async () => {
    const { state } = mockDb(seed());
    const before = people(state, EXISTING);
    const r = await assign({ demand_id: EXISTING, user_id: DANI });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(people(state, EXISTING)).toBe(before);
    expect(state.assignees.filter((a) => a.demand_id === EXISTING && a.is_primary).length).toBe(1);
  });

  it("duas atribuições simultâneas preservam um único principal e respostas coerentes", async () => {
    for (let round = 0; round < 20; round++) {
      const { state } = mockDb(seed());
      const [a, b] = await Promise.all([
        assign({ demand_id: EXISTING, user_id: CARLA }),
        assign({ demand_id: EXISTING, user_id: ANA }),
      ]);
      const primaries = state.assignees.filter((x) => x.demand_id === EXISTING && x.is_primary);
      expect(primaries.length).toBe(1);
      expect(a.isError).not.toBe(true);
      expect(b.isError).not.toBe(true);
      // A segunda a entrar enxerga o resultado da primeira como anterior.
      expect([a.structuredContent.previous_responsible_user_id, b.structuredContent.previous_responsible_user_id].sort())
        .toEqual([BRUNO, CARLA].sort());
      expect(primaries[0].user_id).toBe(ANA);
      expect(state.assignees.filter((x) => x.demand_id === EXISTING).length).toBe(3);
    }
  });

  it("uma troca que falha ao lado de uma que funciona não deixa a demanda sem principal", async () => {
    const { state } = mockDb(seed());
    const [bad, good] = await Promise.all([
      assign({ demand_id: EXISTING, user_id: DANI }),
      assign({ demand_id: EXISTING, user_id: CARLA }),
    ]);
    expect(bad.isError).toBe(true);
    expect(good.structuredContent.effect).toBe("confirmed");
    expect(people(state, EXISTING)).toBe("2,3*");
  });

  it("demanda invisível recebe a mesma recusa de uma inexistente", async () => {
    const { state } = mockDb(seed(), { user: EVA });
    const hidden = await assign({ demand_id: EXISTING, user_id: EVA }, EVA);
    const absent = await assign({ demand_id: id("d", 404), user_id: EVA }, EVA);
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(hidden.structuredContent.detail).toBe(absent.structuredContent.detail);
    expect(people(state, EXISTING)).toBe("2*,3");
  });

  it("pessoa que não participa do quadro não vira responsável", async () => {
    const { state } = mockDb(seed());
    const r = await assign({ demand_id: EXISTING, user_id: EVA });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(people(state, EXISTING)).toBe("2*,3");
  });
});
