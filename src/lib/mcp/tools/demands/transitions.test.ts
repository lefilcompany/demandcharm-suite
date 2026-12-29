import { beforeEach, describe, expect, it, vi } from "vitest";
import { addFollowerTool, archiveDemandTool, moveDemandTool, removeFollowerTool } from "./index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-27 — mover, acompanhar, deixar de acompanhar e arquivar, com estado repetido.
 *
 * Banco em memória que imita o que o banco do SoMA+ faz sozinho: a pessoa só enxerga demandas dos seus quadros;
 * a data da transição é trocada pelo gatilho só quando a etapa muda, mas um valor enviado é aceito como veio;
 * etapa que não está ativa no quadro é trocada em silêncio pela de entrada; a data da lixeira é do gatilho na
 * primeira vez, e um valor enviado numa repetição a substituiria; um vínculo por pessoa e um responsável por demanda.
 */
const U = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = U(1), ANA = U(2), BRUNO = U(3), CARLA = U(4), FORA = U(9);
const BOARD_A = U(101), BOARD_B = U(102);
const ST = { iniciar: U(201), fazendo: U(202), entregue: U(203), inativa: U(204), restrita: U(205), outroQuadro: U(206) };
const LINK = { iniciar: U(301) };
const D = { aberta: U(401), entregue: U(402), lixeira: U(403), invisivel: U(404), semPrincipal: U(405), inexistente: U(499) };

const ctx = { isAuthenticated: () => true, getUserId: () => ME, getToken: () => "token-sintetico" } as any;
const run = (tool: any, input: any) => tool.handler(input, ctx);
const sc = (r: any) => r.structuredContent;
const strip = (r: any) => { const { generated_at: _g, request_id: _r, ...rest } = sc(r); return rest; };

type World = ReturnType<typeof seed>;
function seed(role = "executor") {
  let tick = 0;
  return {
    clock: () => `2026-12-29T15:00:${String(++tick).padStart(2, "0")}.000Z`,
    statuses: { [ST.iniciar]: "A Iniciar", [ST.fazendo]: "Fazendo", [ST.entregue]: "Entregue", [ST.inativa]: "Pausado", [ST.restrita]: "Aprovação Interna", [ST.outroQuadro]: "Triagem" } as Record<string, string>,
    board_statuses: [
      { id: LINK.iniciar, board_id: BOARD_A, status_id: ST.iniciar, position: 0, is_active: true, visible_to_roles: null as string[] | null },
      { id: U(302), board_id: BOARD_A, status_id: ST.fazendo, position: 1, is_active: true, visible_to_roles: null },
      { id: U(303), board_id: BOARD_A, status_id: ST.entregue, position: 3, is_active: true, visible_to_roles: null },
      { id: U(304), board_id: BOARD_A, status_id: ST.inativa, position: 4, is_active: false, visible_to_roles: null },
      { id: U(305), board_id: BOARD_A, status_id: ST.restrita, position: 2, is_active: true, visible_to_roles: ["admin", "moderator"] },
      { id: U(306), board_id: BOARD_B, status_id: ST.outroQuadro, position: 0, is_active: true, visible_to_roles: null },
    ],
    board_members: [
      { board_id: BOARD_A, user_id: ME, role }, { board_id: BOARD_A, user_id: ANA, role: "executor" },
      { board_id: BOARD_A, user_id: BRUNO, role: "executor" }, { board_id: BOARD_A, user_id: CARLA, role: "requester" },
      { board_id: BOARD_B, user_id: FORA, role: "executor" },
    ],
    demands: [
      demand(D.aberta, BOARD_A, ST.iniciar), demand(D.entregue, BOARD_A, ST.entregue, { delivered_at: "2026-12-20T10:00:00.000Z" }),
      demand(D.lixeira, BOARD_A, ST.iniciar, { archived: true, archived_at: "2026-12-10T09:00:00.000Z", trash_expires_at: "2027-01-09T09:00:00.000Z" }),
      demand(D.invisivel, BOARD_B, ST.outroQuadro), demand(D.semPrincipal, BOARD_A, ST.iniciar),
    ],
    demand_assignees: [
      { id: U(501), demand_id: D.aberta, user_id: ANA, is_primary: true, assigned_at: "2026-12-01T10:00:00.000Z" },
      { id: U(502), demand_id: D.aberta, user_id: BRUNO, is_primary: false, assigned_at: "2026-12-02T10:00:00.000Z" },
      { id: U(503), demand_id: D.semPrincipal, user_id: BRUNO, is_primary: false, assigned_at: "2026-12-02T10:00:00.000Z" },
    ],
  };
}
function demand(id: string, board_id: string, status_id: string, extra: Record<string, unknown> = {}) {
  return { id, title: "Demanda fictícia", board_id, status_id, archived: false, archived_at: null as string | null, trash_expires_at: null as string | null,
    delivered_at: null as string | null, status_changed_at: "2026-12-15T12:00:00.000Z", status_changed_by: ANA, ...extra } as Record<string, any>;
}

type Opts = { fail?: { table: string; op: string; error: { code: string; message: string } }; before?: (table: string, op: string, w: World) => void };
function mockDb(w: World, opts: Opts = {}) {
  const writes: Array<{ table: string; op: string; patch?: any }> = [];
  const visible = (table: string, r: any): boolean => {
    const board = table === "demands" ? r.board_id : table === "demand_assignees" ? w.demands.find((d) => d.id === r.demand_id)?.board_id : r.board_id;
    return w.board_members.some((m) => m.board_id === board && m.user_id === ME);
  };
  const resolve = (table: string, steps: any[][]) => {
    const op = steps.find(([k]) => ["update", "delete", "insert", "upsert"].includes(k))?.[0] ?? "select";
    opts.before?.(table, op, w);
    if (opts.fail && opts.fail.table === table && opts.fail.op === op) return { data: null, error: opts.fail.error };
    const single = steps.some(([k]) => k === "maybeSingle");
    const store = (w as any)[table] as any[];
    let match = store.filter((r) => visible(table, r));
    for (const [k, col, val] of steps) if (k === "eq") match = match.filter((r) => r[col] === val);
    if (op === "upsert") throw new Error("incluir-ou-atualizar não é permitido nestas ferramentas");
    if (op === "insert") {
      const row = { id: U(900 + store.length), assigned_at: w.clock(), ...steps.find(([k]) => k === "insert")![1] };
      if (store.some((r) => r.demand_id === row.demand_id && r.user_id === row.user_id)) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint \"demand_assignees_demand_id_user_id_key\"" } };
      store.push(row); writes.push({ table, op, patch: row }); match = [row];
    } else if (op === "update") {
      const patch = steps.find(([k]) => k === "update")![1];
      for (const r of match) {
        const before = { ...r };
        Object.assign(r, patch);
        if (table === "demands") {
          // gatilho de etapa ativa: etapa que não está ativa neste quadro vira a de entrada, sem erro
          if (!r.archived && !w.board_statuses.some((s) => s.board_id === r.board_id && s.is_active && s.status_id === r.status_id)) r.status_id = ST.iniciar;
          if (r.status_id !== before.status_id) {
            r.status_changed_at = w.clock();
            r.delivered_at = w.statuses[r.status_id] === "Entregue" ? r.delivered_at ?? w.clock() : null;
          }
          if (r.archived && !before.archived) { r.archived_at = r.archived_at ?? w.clock(); r.trash_expires_at = "2027-01-28T15:00:00.000Z"; }
          else if (!r.archived) { r.archived_at = null; r.trash_expires_at = null; }
        }
        writes.push({ table, op, patch });
      }
    } else if (op === "delete") {
      for (const r of match) { store.splice(store.indexOf(r), 1); writes.push({ table, op }); }
    }
    const out = match.map((r) => table === "board_statuses" ? { ...r, status: { id: r.status_id, name: w.statuses[r.status_id] } } : { ...r });
    return { data: single ? out[0] ?? null : out, error: null };
  };
  const from = (table: string) => {
    const steps: any[][] = [];
    const chain: any = new Proxy({}, { get(_t, key) {
      if (key === "then") return (res: any, rej: any) => Promise.resolve().then(() => resolve(table, steps)).then(res, rej);
      return (...a: any[]) => { steps.push([key, ...a]); return chain; };
    } });
    return chain;
  };
  vi.mocked(sb).mockReturnValue({ from } as any);
  return { writes, row: (id: string) => w.demands.find((d) => d.id === id)!, links: (d: string) => w.demand_assignees.filter((l) => l.demand_id === d).map((l) => `${l.user_id === ANA ? "ana" : l.user_id === BRUNO ? "bruno" : "outra"}:${l.is_primary ? "principal" : "seguidor"}`).sort() };
}

let w: World;
beforeEach(() => { w = seed(); });

describe("MCP-27 — move_demand", () => {
  it("move para uma etapa ativa do próprio quadro; a data da transição é do banco, não do handler", async () => {
    const db = mockDb(w);
    const r = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.fazendo });
    expect(sc(r)).toMatchObject({ success: true, effect: "confirmed", transition: { changed: true, from_stage: "A Iniciar", to_stage: "Fazendo", changed_by: ME } });
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].patch).toEqual({ status_id: ST.fazendo, status_changed_by: ME });
    expect(sc(r).transition.changed_at).toBe(db.row(D.aberta).status_changed_at);
  });

  it("repetir o mesmo movimento não grava nada e não desloca a data da transição", async () => {
    const db = mockDb(w);
    const first = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.fazendo });
    const at = sc(first).transition.changed_at;
    for (let i = 0; i < 3; i++) {
      const again = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.fazendo });
      expect(sc(again)).toMatchObject({ success: true, effect: "already_applied", transition: { changed: false, changed_at: at, changed_by: ME } });
    }
    expect(db.writes).toHaveLength(1);
    expect(db.row(D.aberta).status_changed_at).toBe(at);
  });

  it.each([
    ["de outro quadro", ST.outroQuadro, /não é uma etapa ativa do quadro desta demanda/],
    ["inativa neste quadro", ST.inativa, /não é uma etapa ativa do quadro desta demanda/],
    ["que não existe", U(777), /não é uma etapa ativa do quadro desta demanda/],
    ["oculta para o papel da conta", ST.restrita, /disponível para o seu papel/],
    ["informada pelo ID do vínculo", LINK.iniciar, /ID do vínculo da etapa/],
  ])("etapa %s é recusada antes de qualquer gravação", async (_label, status_id, text) => {
    const db = mockDb(w);
    const before = { ...db.row(D.aberta) };
    const r = await run(moveDemandTool, { demand_id: D.aberta, status_id });
    expect(r.isError).toBe(true);
    expect(sc(r)).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(sc(r).detail).toMatch(text);
    expect(db.writes).toEqual([]);
    expect(db.row(D.aberta)).toEqual(before); // o gatilho que trocaria a etapa em silêncio nem chega a rodar
  });

  it("a etapa oculta para o agente vale para o coordenador", async () => {
    w = seed("moderator"); mockDb(w);
    expect(sc(await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.restrita }))).toMatchObject({ success: true, effect: "confirmed" });
  });

  it("regra de entrega: entrar em Entregue devolve a data de entrega; demanda entregue não sai, e repetir a entrega não altera nada", async () => {
    const db = mockDb(w);
    const delivered = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.entregue });
    expect(sc(delivered).transition).toMatchObject({ to_stage: "Entregue", delivered_at: db.row(D.aberta).delivered_at });
    expect(sc(delivered).transition.delivered_at).toBeTruthy();
    const snapshot = { ...db.row(D.aberta) };
    const out = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.fazendo });
    expect(sc(out)).toMatchObject({ success: false, error_code: "PERMISSION_DENIED", effect: "none" });
    const repeat = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.entregue });
    expect(sc(repeat)).toMatchObject({ success: true, effect: "already_applied" });
    expect(db.row(D.aberta)).toEqual(snapshot);
    expect(db.writes).toHaveLength(1);
  });

  it("demanda na lixeira não muda de etapa; invisível e inexistente recebem a mesma recusa", async () => {
    const db = mockDb(w);
    const trashed = await run(moveDemandTool, { demand_id: D.lixeira, status_id: ST.fazendo });
    expect(sc(trashed)).toMatchObject({ success: false, error_code: "VALIDATION" });
    const hidden = await run(moveDemandTool, { demand_id: D.invisivel, status_id: ST.outroQuadro });
    const absent = await run(moveDemandTool, { demand_id: D.inexistente, status_id: ST.outroQuadro });
    expect(sc(hidden)).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(db.writes).toEqual([]);
  });

  it("duas chamadas iguais ao mesmo tempo: só uma grava; a outra responde já aplicado com a mesma data", async () => {
    let raced = false;
    const db = mockDb(w, { before: (table, op, world) => {
      if (table === "demands" && op === "update" && !raced) { raced = true; const d = world.demands.find((x) => x.id === D.aberta)!; d.status_id = ST.fazendo; d.status_changed_at = "2026-12-29T14:59:59.000Z"; d.status_changed_by = ANA; }
    } });
    const r = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.fazendo });
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", transition: { changed: false, changed_at: "2026-12-29T14:59:59.000Z", changed_by: ANA } });
    expect(db.writes).toEqual([]);
  });

  it("outra mudança no meio da chamada vira conflito, sem gravar por cima", async () => {
    let raced = false;
    const db = mockDb(w, { before: (table, op, world) => {
      if (table === "demands" && op === "update" && !raced) { raced = true; world.demands.find((x) => x.id === D.aberta)!.status_id = ST.entregue; }
    } });
    const r = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.fazendo });
    expect(sc(r)).toMatchObject({ success: false, error_code: "CONFLICT" });
    expect(db.writes).toEqual([]);
    expect(db.row(D.aberta).status_id).toBe(ST.entregue);
  });

  it.each([
    ["projeto inativo", { code: "P0001", message: "BOARD_FROZEN: o projeto deste quadro está inativo" }, /projeto deste quadro está inativo/],
    ["dependência não entregue", { code: "P0001", message: 'Subdemanda depende de "Título reservado de outra demanda" que ainda não foi concluída (status: Fazendo)' }, /depende de outra que ainda não foi entregue/],
  ])("recusa do banco por %s vira erro de validação, sem repassar o texto do banco", async (_label, error, text) => {
    mockDb(w, { fail: { table: "demands", op: "update", error } });
    const r = await run(moveDemandTool, { demand_id: D.aberta, status_id: ST.fazendo });
    expect(sc(r)).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(sc(r).detail).toMatch(text);
    expect(JSON.stringify(sc(r))).not.toContain("Título reservado");
  });
});

describe("MCP-27 — add_follower", () => {
  it("inclui quem ainda não está ligado, por inserção pura, e o responsável segue o mesmo", async () => {
    w.board_members.push({ board_id: BOARD_A, user_id: U(5), role: "executor" });
    const db = mockDb(w);
    const r = await run(addFollowerTool, { demand_id: D.aberta, user_id: U(5) });
    expect(sc(r)).toMatchObject({ success: true, operation: "create", effect: "confirmed", role: "follower", already_linked: false, assignee: { user_id: U(5), is_primary: false } });
    expect(db.writes).toEqual([expect.objectContaining({ table: "demand_assignees", op: "insert" })]);
    expect(db.links(D.aberta)).toEqual(["ana:principal", "bruno:seguidor", "outra:seguidor"]);
  });

  it("o responsável adicionado como seguidor permanece principal e nada é gravado", async () => {
    const db = mockDb(w);
    const r = await run(addFollowerTool, { demand_id: D.aberta, user_id: ANA });
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", role: "responsible", already_linked: true, assignee: { user_id: ANA, is_primary: true } });
    expect(sc(r).warnings.join(" ")).toMatch(/continua responsável/);
    expect(db.writes).toEqual([]);
    expect(db.links(D.aberta)).toEqual(["ana:principal", "bruno:seguidor"]);
  });

  it("repetir a inclusão de um seguidor não cria outro vínculo nem muda a data do primeiro", async () => {
    const db = mockDb(w);
    const r = await run(addFollowerTool, { demand_id: D.aberta, user_id: BRUNO });
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", role: "follower", assignee: { assigned_at: "2026-12-02T10:00:00.000Z" } });
    expect(db.writes).toEqual([]);
  });

  it("pessoa de outro quadro (ou inexistente) é recusada sem gravar", async () => {
    const db = mockDb(w);
    const other = await run(addFollowerTool, { demand_id: D.aberta, user_id: FORA });
    const ghost = await run(addFollowerTool, { demand_id: D.aberta, user_id: U(888) });
    expect(sc(other)).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(strip(other)).toEqual(strip(ghost));
    expect(db.writes).toEqual([]);
  });

  it("duas inclusões simultâneas: a recusa de vínculo repetido vira já aplicado, com o papel que ficou", async () => {
    let raced = false;
    const db = mockDb(w, { before: (table, op, world) => {
      if (table === "demand_assignees" && op === "insert" && !raced) { raced = true; world.demand_assignees.push({ id: U(599), demand_id: D.aberta, user_id: CARLA, is_primary: false, assigned_at: "2026-12-29T14:00:00.000Z" }); }
    } });
    const r = await run(addFollowerTool, { demand_id: D.aberta, user_id: CARLA });
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", assignee: { id: U(599) } });
    expect(db.writes).toEqual([]);
  });

  it("ausência da pessoa no prazo, demanda na lixeira e demanda invisível: recusas sem gravação", async () => {
    mockDb(w, { fail: { table: "demand_assignees", op: "insert", error: { code: "23514", message: "ASSIGNEE_UNAVAILABLE: Pessoa fictícia não pode receber essa demanda porque estará de férias de 01/03/2099 até 10/03/2099." } } });
    expect(sc(await run(addFollowerTool, { demand_id: D.aberta, user_id: CARLA }))).toMatchObject({ success: false, error_code: "VALIDATION" });
    const db = mockDb(w);
    expect(sc(await run(addFollowerTool, { demand_id: D.lixeira, user_id: CARLA }))).toMatchObject({ success: false, error_code: "VALIDATION" });
    const hidden = await run(addFollowerTool, { demand_id: D.invisivel, user_id: FORA });
    const absent = await run(addFollowerTool, { demand_id: D.inexistente, user_id: FORA });
    expect(sc(hidden)).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(db.writes).toEqual([]);
  });
});

describe("MCP-27 — remove_follower", () => {
  it("retira o seguidor e mantém o responsável", async () => {
    const db = mockDb(w);
    const r = await run(removeFollowerTool, { demand_id: D.aberta, user_id: BRUNO });
    expect(sc(r)).toMatchObject({ success: true, operation: "delete", effect: "confirmed", deleted_id: BRUNO, demand_id: D.aberta, responsible_user_id: ANA, remaining_people: 1 });
    expect(db.links(D.aberta)).toEqual(["ana:principal"]);
  });

  it("pedir a retirada do responsável é recusado e nenhuma exclusão é enviada", async () => {
    const db = mockDb(w);
    const r = await run(removeFollowerTool, { demand_id: D.aberta, user_id: ANA });
    expect(sc(r)).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(sc(r).detail).toMatch(/é a responsável/);
    expect(db.writes).toEqual([]);
    expect(db.links(D.aberta)).toEqual(["ana:principal", "bruno:seguidor"]);
  });

  it("quem virou responsável durante a chamada não é retirado", async () => {
    let raced = false;
    const db = mockDb(w, { before: (table, op, world) => {
      if (table === "demand_assignees" && op === "delete" && !raced) { raced = true; for (const l of world.demand_assignees) if (l.demand_id === D.aberta) l.is_primary = l.user_id === BRUNO; }
    } });
    const r = await run(removeFollowerTool, { demand_id: D.aberta, user_id: BRUNO });
    expect(sc(r)).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.writes).toEqual([]);
    expect(db.links(D.aberta)).toEqual(["ana:seguidor", "bruno:principal"]);
  });

  it("repetir a retirada não confirma outra; invisível e inexistente recebem a mesma recusa", async () => {
    const db = mockDb(w);
    await run(removeFollowerTool, { demand_id: D.aberta, user_id: BRUNO });
    const again = await run(removeFollowerTool, { demand_id: D.aberta, user_id: BRUNO });
    expect(sc(again)).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(sc(again).deleted_id).toBeUndefined();
    expect(db.writes).toHaveLength(1);
    const hidden = await run(removeFollowerTool, { demand_id: D.invisivel, user_id: FORA });
    const absent = await run(removeFollowerTool, { demand_id: D.inexistente, user_id: FORA });
    expect(strip(hidden)).toEqual(strip(absent));
  });

  it("a única pessoa de uma demanda sem responsável marcado não é retirada", async () => {
    const db = mockDb(w);
    const r = await run(removeFollowerTool, { demand_id: D.semPrincipal, user_id: BRUNO });
    expect(sc(r)).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.writes).toEqual([]);
  });
});

describe("MCP-27 — archive_demand", () => {
  it("envia à lixeira sem mandar data: a primeira data é a do banco", async () => {
    const db = mockDb(w);
    const r = await run(archiveDemandTool, { demand_id: D.aberta });
    expect(sc(r)).toMatchObject({ success: true, effect: "confirmed", demand: { id: D.aberta, archived: true }, restore: { available_in_mcp: false } });
    expect(db.writes).toEqual([{ table: "demands", op: "update", patch: { archived: true } }]);
    expect(sc(r).trash).toEqual({ archived_at: db.row(D.aberta).archived_at, restorable_until: db.row(D.aberta).trash_expires_at });
    expect(sc(r).trash.archived_at).toBeTruthy();
  });

  it("repetir o arquivamento preserva a primeira data e não grava", async () => {
    const db = mockDb(w);
    const first = sc(await run(archiveDemandTool, { demand_id: D.aberta })).trash;
    for (let i = 0; i < 3; i++) {
      const again = await run(archiveDemandTool, { demand_id: D.aberta });
      expect(sc(again)).toMatchObject({ success: true, effect: "already_applied", trash: first });
    }
    expect(db.writes).toHaveLength(1);
    const old = await run(archiveDemandTool, { demand_id: D.lixeira });
    expect(sc(old).trash).toEqual({ archived_at: "2026-12-10T09:00:00.000Z", restorable_until: "2027-01-09T09:00:00.000Z" });
  });

  it("dois arquivamentos simultâneos: o segundo não grava por cima e devolve a primeira data", async () => {
    let raced = false;
    const db = mockDb(w, { before: (table, op, world) => {
      if (table === "demands" && op === "update" && !raced) { raced = true; Object.assign(world.demands.find((x) => x.id === D.aberta)!, { archived: true, archived_at: "2026-12-29T14:59:00.000Z", trash_expires_at: "2027-01-28T14:59:00.000Z" }); }
    } });
    const r = await run(archiveDemandTool, { demand_id: D.aberta });
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", trash: { archived_at: "2026-12-29T14:59:00.000Z" } });
    expect(db.writes).toEqual([]);
  });

  it("restauração como a tela faz: as datas somem, a etapa fica, e um novo arquivamento registra nova data", async () => {
    const db = mockDb(w);
    const first = sc(await run(archiveDemandTool, { demand_id: D.aberta })).trash.archived_at;
    // a tela grava archived = false (TrashDemandsModal); o gatilho limpa as datas
    await (sb(ctx) as any).from("demands").update({ archived: false, archived_at: null }).eq("id", D.aberta);
    expect(db.row(D.aberta)).toMatchObject({ archived: false, archived_at: null, trash_expires_at: null, status_id: ST.iniciar });
    const second = await run(archiveDemandTool, { demand_id: D.aberta });
    expect(sc(second)).toMatchObject({ success: true, effect: "confirmed" });
    expect(sc(second).trash.archived_at).not.toBe(first);
    expect(sc(second).restore.verify).toMatch(/get_demand/);
  });

  it("invisível e inexistente recebem a mesma recusa, sem gravação", async () => {
    const db = mockDb(w);
    const hidden = await run(archiveDemandTool, { demand_id: D.invisivel });
    const absent = await run(archiveDemandTool, { demand_id: D.inexistente });
    expect(sc(hidden)).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(db.writes).toEqual([]);
  });
});
