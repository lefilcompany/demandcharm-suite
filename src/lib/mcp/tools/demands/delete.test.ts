import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveDemandTool, deleteDemandTool } from "./index";
import { sb } from "../../_shared/supabase";
import { RESTRICTED_TOOLS } from "../../_shared/restrictions";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-08 — exclusão de demanda com efeito confirmado.
 *
 * Banco em memória com as regras do produto: a pessoa só enxerga demandas dos seus
 * quadros; enviar para a lixeira é marcar `archived` (o gatilho define a data de
 * expiração, 30 dias); a exclusão definitiva só é permitida para o que já está na
 * lixeira. Cada gravação efetiva entra em `writes`.
 */

const USER = "10000000-0000-4000-8000-000000000081";
const VISIBLE = "d0000008-0000-4000-8000-000000000001";
const TRASHED = "d0000008-0000-4000-8000-000000000002";
const INVISIBLE = "d0000008-0000-4000-8000-000000000003";
const MISSING = "d0000008-0000-4000-8000-000000000404";
const NOW = "2026-12-28T15:00:00.000Z";

const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;
const run = (tool: any, input: any) => tool.handler(input, ctx);

type Row = { id: string; title: string; archived: boolean; archived_at: string | null; trash_expires_at: string | null; visible: boolean };

function seed(): Row[] {
  return [
    { id: VISIBLE, title: "Demanda fictícia A", archived: false, archived_at: null, trash_expires_at: null, visible: true },
    { id: TRASHED, title: "Demanda fictícia B", archived: true, archived_at: "2026-12-20T12:00:00.000Z", trash_expires_at: "2027-01-19T12:00:00.000Z", visible: true },
    { id: INVISIBLE, title: "Demanda de outra equipe", archived: false, archived_at: null, trash_expires_at: null, visible: false },
  ];
}

function mockDb(rows: Row[], fail?: { op: string; error: { code: string; message: string } }, opts: { denyWrites?: boolean } = {}) {
  const writes: Array<{ op: "update" | "delete"; id: string }> = [];
  const calls: Array<{ table: string; steps: any[][] }> = [];
  const resolve = (call: (typeof calls)[number]) => {
    if (call.table !== "demands") throw new Error(`Leitura não prevista: ${call.table}`);
    const op = call.steps.find(([k]) => k === "update" || k === "delete")?.[0] ?? "select";
    if (fail?.op === op) return { data: null, error: fail.error };
    const returning = op === "select" || call.steps.some(([k]) => k === "select");
    const single = call.steps.some(([k]) => k === "maybeSingle");
    let match = rows.filter((r) => r.visible);
    for (const [k, col, val] of call.steps) if (k === "eq") match = match.filter((r: any) => r[col] === val);
    if (op !== "select" && opts.denyWrites) match = [];
    if (op === "update") {
      const patch = call.steps.find(([k]) => k === "update")![1];
      for (const r of match) {
        Object.assign(r, patch);
        if (patch.archived === true) r.trash_expires_at = "2027-01-27T15:00:00.000Z";
        writes.push({ op: "update", id: r.id });
      }
    } else if (op === "delete") {
      match = match.filter((r) => r.archived); // política: só o que está na lixeira
      for (const r of match) { rows.splice(rows.indexOf(r), 1); writes.push({ op: "delete", id: r.id }); }
    }
    const out = match.map(({ visible: _v, ...r }) => r);
    if (!returning) return { data: null, error: null };
    return { data: single ? out[0] ?? null : out, error: null };
  };
  const from = (table: string) => {
    const call = { table, steps: [] as any[][] };
    calls.push(call);
    const chain: any = new Proxy({}, {
      get(_t, key) {
        if (key === "then") return (res: any, rej: any) => Promise.resolve().then(() => resolve(call)).then(res, rej);
        return (...a: any[]) => { call.steps.push([key, ...a]); return chain; };
      },
    });
    return chain;
  };
  vi.mocked(sb).mockReturnValue({ from } as any);
  return { writes, calls, rows };
}

const strip = (r: any) => {
  const { generated_at: _g, ...rest } = r.structuredContent ?? {};
  return { isError: r.isError === true, text: r.content?.[0]?.text, ...rest };
};

describe("MCP-08 — delete_demand confirma o efeito", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it("a rota saiu da trava P0 nesta issue", () => {
    expect(Object.keys(RESTRICTED_TOOLS)).not.toContain("delete_demand");
  });

  it("excluir envia para a lixeira do produto e devolve efeito confirmado", async () => {
    const db = mockDb(seed());
    const r = await run(deleteDemandTool, { demand_id: VISIBLE, confirm: true, confirm_title: "Demanda fictícia A" });
    expect(r.isError).not.toBe(true);
    expect(r.structuredContent).toMatchObject({
      success: true, operation: "delete", deleted_id: VISIBLE, effect: "confirmed", mode: "trash",
      restorable_until: "2027-01-27T15:00:00.000Z",
    });
    expect(db.writes).toEqual([{ op: "update", id: VISIBLE }]);
    expect(db.rows.find((x) => x.id === VISIBLE)).toMatchObject({ archived: true, archived_at: NOW });
  });

  it("repetir a operação registra apenas uma remoção e informa estado já aplicado", async () => {
    const db = mockDb(seed());
    const input = { demand_id: VISIBLE, confirm: true, confirm_title: "Demanda fictícia A" };
    const first = await run(deleteDemandTool, input);
    const second = await run(deleteDemandTool, input);
    const third = await run(deleteDemandTool, input);
    expect(first.structuredContent.effect).toBe("confirmed");
    for (const r of [second, third]) {
      expect(r.isError).not.toBe(true);
      expect(r.structuredContent).toMatchObject({ success: true, effect: "already_applied", mode: "trash", deleted_id: VISIBLE });
    }
    expect(db.writes).toEqual([{ op: "update", id: VISIBLE }]);
  });

  it("alvo invisível e alvo inexistente recebem exatamente a mesma resposta, sem gravação", async () => {
    const db = mockDb(seed());
    const hidden = await run(deleteDemandTool, { demand_id: INVISIBLE, confirm: true, confirm_title: "Demanda de outra equipe" });
    const absent = await run(deleteDemandTool, { demand_id: MISSING, confirm: true, confirm_title: "Demanda de outra equipe" });
    expect(hidden.isError).toBe(true);
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(JSON.stringify(hidden)).not.toContain("outra equipe");
    expect(db.writes).toEqual([]);
    expect(db.rows.find((x) => x.id === INVISIBLE)!.archived).toBe(false);
  });

  it("o título errado de um alvo invisível não muda a resposta", async () => {
    mockDb(seed());
    const wrong = await run(deleteDemandTool, { demand_id: INVISIBLE, confirm: true, confirm_title: "Qualquer coisa" });
    const right = await run(deleteDemandTool, { demand_id: INVISIBLE, confirm: true, confirm_title: "Demanda de outra equipe" });
    expect(strip(wrong)).toEqual(strip(right));
  });

  it("exige confirmação que identifica o recurso antes de excluir", async () => {
    const db = mockDb(seed());
    const noTitle = await run(deleteDemandTool, { demand_id: VISIBLE, confirm: true });
    expect(noTitle.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.calls.length).toBe(0);

    const noConfirm = await run(deleteDemandTool, { demand_id: VISIBLE, confirm_title: "Demanda fictícia A" });
    expect(noConfirm.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.calls.length).toBe(0);

    const wrong = await run(deleteDemandTool, { demand_id: VISIBLE, confirm: true, confirm_title: "Demanda fictícia B" });
    expect(wrong.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.writes).toEqual([]);

    const spaced = await run(deleteDemandTool, { demand_id: VISIBLE, confirm: true, confirm_title: "  demanda   FICTÍCIA a " });
    expect(spaced.structuredContent.effect).toBe("confirmed");
  });

  it("exclusão definitiva só vale para o que já está na lixeira", async () => {
    const db = mockDb(seed());
    const live = await run(deleteDemandTool, { demand_id: VISIBLE, confirm: true, confirm_title: "Demanda fictícia A", permanent: true });
    expect(live.structuredContent).toMatchObject({ success: false, error_code: "VALIDATION" });
    expect(db.writes).toEqual([]);
    expect(db.rows.some((x) => x.id === VISIBLE)).toBe(true);
  });

  it("exclusão definitiva: uma remoção; a repetição não confirma nada nem revela o passado", async () => {
    const db = mockDb(seed());
    const input = { demand_id: TRASHED, confirm: true, confirm_title: "Demanda fictícia B", permanent: true };
    const first = await run(deleteDemandTool, input);
    expect(first.structuredContent).toMatchObject({ success: true, deleted_id: TRASHED, effect: "confirmed", mode: "permanent" });
    const second = await run(deleteDemandTool, input);
    expect(second.isError).toBe(true);
    expect(second.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    const absent = await run(deleteDemandTool, { ...input, demand_id: MISSING });
    expect(strip(second)).toEqual(strip(absent));
    expect(db.writes).toEqual([{ op: "delete", id: TRASHED }]);
  });

  it("gravação sem linha afetada não é anunciada como sucesso", async () => {
    // A leitura enxerga a demanda, mas a política recusa a gravação: nenhuma linha volta, sem erro.
    const db = mockDb(seed(), undefined, { denyWrites: true });
    const r = await run(deleteDemandTool, { demand_id: VISIBLE, confirm: true, confirm_title: "Demanda fictícia A" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, effect: "none" });
    expect(r.structuredContent.deleted_id).toBeUndefined();
    const gone = await run(deleteDemandTool, { demand_id: TRASHED, confirm: true, confirm_title: "Demanda fictícia B", permanent: true });
    expect(gone.structuredContent).toMatchObject({ success: false, effect: "none" });
    expect(db.writes).toEqual([]);
    expect(db.rows.length).toBe(3);
  });

  it("erro do banco é propagado, não confirmado", async () => {
    mockDb(seed(), { op: "update", error: { code: "42501", message: "permission denied for table demands" } });
    const r = await run(deleteDemandTool, { demand_id: VISIBLE, confirm: true, confirm_title: "Demanda fictícia A" });
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "PERMISSION_DENIED" });

    mockDb(seed(), { op: "select", error: { code: "XX000", message: "falha simulada" } });
    const read = await run(deleteDemandTool, { demand_id: VISIBLE, confirm: true, confirm_title: "Demanda fictícia A" });
    expect(read.structuredContent).toMatchObject({ success: false, error_code: "DB_ERROR" });
  });

  it("archive_demand usa a mesma lixeira: confirma, repete como já aplicado e não revela alvo invisível", async () => {
    const db = mockDb(seed());
    const first = await run(archiveDemandTool, { demand_id: VISIBLE });
    expect(first.structuredContent).toMatchObject({ success: true, operation: "update", effect: "confirmed" });
    expect(first.structuredContent.demand).toMatchObject({ id: VISIBLE, archived: true });
    const second = await run(archiveDemandTool, { demand_id: VISIBLE });
    expect(second.structuredContent).toMatchObject({ success: true, effect: "already_applied" });
    expect(second.structuredContent.demand).toMatchObject({ id: VISIBLE, archived: true });
    expect(db.writes).toEqual([{ op: "update", id: VISIBLE }]);
    const hidden = await run(archiveDemandTool, { demand_id: INVISIBLE });
    const absent = await run(archiveDemandTool, { demand_id: MISSING });
    expect(hidden.structuredContent).toMatchObject({ success: false, effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
  });
});
