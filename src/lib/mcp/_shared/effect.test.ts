import { describe, expect, it, vi } from "vitest";
import { sb } from "./supabase";
import { noEffect, affectedRow } from "./effect";
import { okDeleted, okUpdated } from "./envelope";
import { deleteTemplateTool, updateTemplateTool } from "../tools/templates";
import { deleteSubtaskTool, toggleSubtaskTool, updateSubtaskTool } from "../tools/subtasks";
import { revokeDemandShareTokenTool } from "../tools/sharing";
import { deleteRecurringTool, pauseRecurringTool, resumeRecurringTool, updateRecurringDemandTool } from "../tools/recurring";
import { deleteCommentTool } from "../tools/comments";
import { updateBoardMemberRoleTool, updateBoardTool } from "../tools/boards";
import { archiveDemandTool } from "../tools/demands";
import { archiveNoteTool, updateNoteTool } from "../tools/notes";
import { markNotificationReadTool } from "../tools/notifications";
import { updateProfileTool } from "../tools/session";

vi.mock("./supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-08 — inventário dos caminhos de exclusão e de atualização unitária.
 * Para cada um: quando o banco não devolve linha afetada (sem erro), a resposta é
 * recusa com effect "none"; quando devolve a linha, é sucesso com effect "confirmed".
 */

const ID = "a0c00008-0000-4000-8000-000000000001";
const OTHER = "a0c00008-0000-4000-8000-000000000002";
const USER = "10000000-0000-4000-8000-000000000081";
const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;

/** Todas as chamadas devolvem a mesma coisa: nenhuma linha, ou a linha `row`. */
function mockAll(row: Record<string, unknown> | null) {
  const steps: any[][] = [];
  const from = () => {
    let single = false;
    const chain: any = new Proxy({}, {
      get(_t, key) {
        if (key === "then") {
          return (res: any, rej: any) =>
            Promise.resolve({ data: single ? row : row ? [row] : [], error: null, count: row ? 1 : 0 }).then(res, rej);
        }
        return (...a: any[]) => { if (key === "maybeSingle") single = true; steps.push([key, ...a]); return chain; };
      },
    });
    return chain;
  };
  vi.mocked(sb).mockReturnValue({ from } as any);
  return steps;
}

const DELETES: Array<[string, any, any]> = [
  ["delete_template", deleteTemplateTool, { template_id: ID }],
  ["delete_subtask", deleteSubtaskTool, { subtask_id: ID }],
  ["revoke_demand_share_token", revokeDemandShareTokenTool, { token_id: ID }],
  ["delete_recurring", deleteRecurringTool, { recurring_id: ID }],
  ["delete_comment", deleteCommentTool, { comment_id: ID }],
  // remove_board_member: coberto em tools/boards/membership.test.ts (MCP-23), com a leitura do vínculo antes da gravação
  // remove_follower: coberto em tools/demands/transitions.test.ts (MCP-27), com a leitura do vínculo antes da exclusão
];

const UPDATES: Array<[string, any, any]> = [
  ["update_template", updateTemplateTool, { template_id: ID, name: "Modelo fictício" }],
  ["toggle_subtask", toggleSubtaskTool, { subtask_id: ID, completed: true }],
  ["update_subtask", updateSubtaskTool, { subtask_id: ID, title: "Subtarefa fictícia" }],
  ["update_recurring_demand", updateRecurringDemandTool, { recurring_id: ID, title: "Recorrência fictícia" }],
  ["pause_recurring", pauseRecurringTool, { recurring_id: ID }],
  ["resume_recurring", resumeRecurringTool, { recurring_id: ID }],
  ["update_board", updateBoardTool, { board_id: ID, name: "Quadro fictício" }],
  ["update_board_member_role", updateBoardMemberRoleTool, { board_id: ID, user_id: OTHER, role: "executor" }],
  // move_demand: coberto em tools/demands/transitions.test.ts (MCP-27), com a conferência da etapa do quadro
  ["archive_demand", archiveDemandTool, { demand_id: ID }],
  ["update_note", updateNoteTool, { note_id: ID, title: "Nota fictícia" }],
  ["archive_note", archiveNoteTool, { note_id: ID }],
  ["mark_notification_read", markNotificationReadTool, { notification_id: ID }],
  ["update_profile", updateProfileTool, { full_name: "Pessoa Fictícia" }],
];

describe("MCP-08 — função compartilhada de efeito", () => {
  it("noEffect é recusa estruturada, igual para qualquer motivo, e nunca sucesso", () => {
    const r = noEffect("a demanda");
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(r.structuredContent.detail).toMatch(/não existe, não está visível/);
    expect(r.structuredContent.hint).toMatch(/Nenhum dado foi alterado/);
  });

  it("affectedRow aceita linha única ou lista e trata vazio como ausência de efeito", () => {
    expect(affectedRow(null)).toBeNull();
    expect(affectedRow(undefined)).toBeNull();
    expect(affectedRow([])).toBeNull();
    expect(affectedRow([{ id: ID }])).toEqual({ id: ID });
    expect(affectedRow({ id: ID })).toEqual({ id: ID });
  });

  it("os envelopes de sucesso declaram o efeito", () => {
    expect(okDeleted(ID).structuredContent).toMatchObject({ success: true, operation: "delete", deleted_id: ID, effect: "confirmed" });
    expect(okUpdated({ x: 1 }).structuredContent).toMatchObject({ success: true, operation: "update", effect: "confirmed" });
  });
});

describe("MCP-08 — exclusões unitárias verificam a linha removida", () => {
  it.each(DELETES)("%s: sem linha afetada não confirma exclusão", async (_name, tool, input) => {
    const steps = mockAll(null);
    const r = await tool.handler(input, ctx);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, effect: "none" });
    expect(r.structuredContent.deleted_id).toBeUndefined();
    const del = steps.findIndex(([k]) => k === "delete");
    expect(del).toBeGreaterThanOrEqual(0);
    expect(steps.slice(del).some(([k]) => k === "select")).toBe(true); // pede a linha de volta
  });

  it.each(DELETES)("%s: linha removida confirma o efeito", async (_name, tool, input) => {
    mockAll({ id: ID, user_id: OTHER });
    const r = await tool.handler(input, ctx);
    expect(r.isError).not.toBe(true);
    expect(r.structuredContent).toMatchObject({ success: true, operation: "delete", effect: "confirmed" });
  });
});

describe("MCP-08 — atualizações unitárias nunca anunciam sucesso com retorno nulo", () => {
  it.each(UPDATES)("%s: sem linha afetada é recusa", async (_name, tool, input) => {
    mockAll(null);
    const r = await tool.handler(input, ctx);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, effect: "none" });
  });

  it.each(UPDATES)("%s: linha alterada confirma o efeito", async (_name, tool, input) => {
    mockAll({ id: ID });
    const r = await tool.handler(input, ctx);
    expect(r.isError).not.toBe(true);
    expect(r.structuredContent).toMatchObject({ success: true, effect: "confirmed" });
    const values = Object.values(r.structuredContent).filter((v) => v && typeof v === "object" && !Array.isArray(v));
    expect(values.some((v: any) => v.id === ID)).toBe(true);
  });

  it.each([
    ["pause_recurring", pauseRecurringTool, { recurring_id: ID }, { id: ID, is_active: false }],
    ["resume_recurring", resumeRecurringTool, { recurring_id: ID }, { id: ID, is_active: true }],
    ["archive_note", archiveNoteTool, { note_id: ID }, { id: ID, archived: true }],
    ["mark_notification_read", markNotificationReadTool, { notification_id: ID }, { id: ID, read: true }],
    ["archive_demand", archiveDemandTool, { demand_id: ID }, { id: ID, archived: true }],
  ] as Array<[string, any, any, any]>)("%s: estado já aplicado não grava de novo", async (_name, tool, input, row) => {
    const steps = mockAll(row);
    const r = await tool.handler(input, ctx);
    expect(r.structuredContent).toMatchObject({ success: true, effect: "already_applied" });
    expect(steps.some(([k]) => k === "update")).toBe(false);
  });
});
