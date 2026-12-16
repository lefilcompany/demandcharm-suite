import { describe, expect, it } from "vitest";
import { boardLinkMessage, groupPending, isOpenLink, linkError, restartError, startsAfterProject, suggestedStart, unlinkDateError, type PendingDemand } from "./boardLinks";

const info = { last_closed: "2026-03-01", links: [{ id: "1", board_id: "b1", board_name: "B1", valid_from: "2026-05-01", valid_to: null, other_projects: [] }] };

describe("vínculo quadro ↔ projeto", () => {
  it("sugere o início do projeto, fora de mês fechado e nunca no futuro", () => {
    expect(suggestedStart("2026-06-10", null, "2026-12-16")).toBe("2026-06");
    expect(suggestedStart("2026-01-01", "2026-03-01", "2026-12-16")).toBe("2026-04");
    expect(suggestedStart("2027-02-01", null, "2026-12-16")).toBe("2026-12");
    expect(suggestedStart("2026-01-01", "2026-12-01", "2026-12-16")).toBe("2026-12");
  });
  it("recusa início em mês fechado e vínculo repetido", () => {
    expect(linkError("b2", "2026-03", info)).toBe("PERIOD_CLOSED");
    expect(linkError("b2", "2026-04", info)).toBeNull();
    expect(linkError("b1", "2026-08", info)).toBe("ALREADY_LINKED");
    expect(linkError("", "2026-08", info)).toBe("NO_BOARD");
  });
  it("permite vincular de novo depois que o vínculo anterior terminou", () => {
    const ended = { last_closed: null, links: [{ ...info.links[0], valid_to: "2026-07-15" }] };
    expect(linkError("b1", "2026-07", ended)).toBeNull();
    expect(linkError("b1", "2026-08", ended)).toBeNull();
  });
  it("permite antecipar o início de um quadro já vinculado, mas não repetir o mês que já conta", () => {
    expect(linkError("b1", "2026-04", info)).toBeNull();
    expect(linkError("b1", "2026-05", info)).toBe("ALREADY_LINKED");
    expect(restartError("2026-04", "2026-05-01", "2026-03-01")).toBeNull();
    expect(restartError("2026-05", "2026-05-01", null)).toBe("NOT_EARLIER");
    expect(restartError("2026-03", "2026-05-01", "2026-03-01")).toBe("PERIOD_CLOSED");
    expect(restartError("", "2026-05-01", null)).toBe("EMPTY");
  });
  it("avisa quando o vínculo começa depois do início do projeto (contrato retroativo)", () => {
    // projeto cadastrado em 12/2026 com contrato desde 06/2026: o início do projeto é 06/2026
    expect(startsAfterProject({ valid_from: "2026-12-01" }, "2026-06-01", null, "2026-12-16")).toBe(true);
    expect(startsAfterProject({ valid_from: "2026-06-01" }, "2026-06-01", null, "2026-12-16")).toBe(false);
    expect(startsAfterProject({ valid_from: "2026-01-01" }, "2026-06-01", null, "2026-12-16")).toBe(false);
    // mês fechado: não cobra um início que não pode mais ser escolhido
    expect(startsAfterProject({ valid_from: "2026-08-01" }, "2026-06-01", "2026-07-01", "2026-12-16")).toBe(false);
  });
  it("a data de desvínculo fica entre o início e hoje", () => {
    expect(unlinkDateError("2026-04-30", "2026-05-01", "2026-12-16")).toBe("BEFORE_START");
    expect(unlinkDateError("2026-12-17", "2026-05-01", "2026-12-16")).toBe("FUTURE");
    expect(unlinkDateError("2026-12-16", "2026-05-01", "2026-12-16")).toBeNull();
    expect(unlinkDateError("", "2026-05-01", "2026-12-16")).toBe("EMPTY");
  });
  it("vínculo com fim passado não está em vigor", () => {
    expect(isOpenLink({ valid_to: null }, "2026-12-16")).toBe(true);
    expect(isOpenLink({ valid_to: "2026-12-16" }, "2026-12-16")).toBe(true);
    expect(isOpenLink({ valid_to: "2026-12-15" }, "2026-12-16")).toBe(false);
  });
  it("agrupa pendências por quadro somando as horas", () => {
    const d = (id: string, board: string, hours: number): PendingDemand => ({ demand_id: id, title: id, board_id: board, board_name: board, hours, reason: "MULTIPLE_PROJECTS", candidates: [] });
    const g = groupPending([d("a", "x", 1.25), d("b", "x", 2.5), d("c", "y", 3)]);
    expect(g.map((x) => [x.board_id, x.hours, x.demands.length])).toEqual([["x", 3.75, 2], ["y", 3, 1]]);
  });
  it("traduz códigos de erro do banco", () => {
    expect(boardLinkMessage("ERROR: PERIOD_CLOSED")).toMatch(/fechado/);
    expect(boardLinkMessage("qualquer coisa")).toMatch(/Tente de novo/);
  });
});
