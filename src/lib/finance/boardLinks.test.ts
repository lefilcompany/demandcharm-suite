import { describe, expect, it } from "vitest";
import { boardLinkMessage, groupPending, isOpenLink, linkError, linkHistoryText, pendingPeriod, type PendingDemand } from "./boardLinks";

const info = { links: [{ id: "1", board_id: "b1", board_name: "B1", valid_from: "2000-01-01", valid_to: null, other_projects: [] }] };

describe("vínculo quadro ↔ projeto", () => {
  it("vincular não pede mês: só recusa quadro não escolhido ou já vinculado", () => {
    expect(linkError("b2", info)).toBeNull();
    expect(linkError("b1", info)).toBe("ALREADY_LINKED");
    expect(linkError("", info)).toBe("NO_BOARD");
  });
  it("o vínculo traz o histórico inteiro do quadro, desde o primeiro apontamento", () => {
    expect(linkHistoryText({ demands: 168, entries: 234, first_entry: "2026-03-31T12:00:00Z" })).toBe("Histórico completo · 234 apontamento(s) desde 03/2026");
    expect(linkHistoryText({ demands: 6, entries: 0, first_entry: null })).toMatch(/nenhuma hora registrada/);
    expect(linkHistoryText({ demands: 0, entries: 0, first_entry: null })).toMatch(/sem demandas/);
  });
  it("vínculo com fim passado (dado antigo) não está em vigor", () => {
    expect(isOpenLink({ valid_to: null }, "2026-12-16")).toBe(true);
    expect(isOpenLink({ valid_to: "2026-12-15" }, "2026-12-16")).toBe(false);
  });
  it("agrupa pendências por quadro somando as horas e reunindo os projetos possíveis", () => {
    const d = (id: string, board: string, hours: number, c: string[] = []): PendingDemand => ({ demand_id: id, title: id, board_id: board, board_name: board, hours, reason: "MULTIPLE_PROJECTS", candidates: c.map((x) => ({ id: x, name: x })) });
    const g = groupPending([d("a", "x", 1.25, ["P2", "P1"]), d("b", "x", 2.5, ["P1"]), d("c", "y", 3)]);
    expect(g.map((x) => [x.board_id, x.hours, x.demands.length])).toEqual([["x", 3.75, 2], ["y", 3, 1]]);
    expect(g[0].candidates.map((c) => c.id)).toEqual(["P1", "P2"]);
  });
  it("mostra o período das horas pendentes de uma demanda", () => {
    expect(pendingPeriod({ first_month: "2026-03-01", last_month: "2026-11-01" })).toBe("03/2026 a 11/2026");
    expect(pendingPeriod({ first_month: "2026-07-01", last_month: "2026-07-01" })).toBe("07/2026");
    expect(pendingPeriod({})).toBe("");
  });
  it("traduz códigos de erro do banco", () => {
    expect(boardLinkMessage("ERROR: ALREADY_LINKED")).toMatch(/já está vinculado/);
    expect(boardLinkMessage("qualquer coisa")).toMatch(/Tente de novo/);
  });
});
