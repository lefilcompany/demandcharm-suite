import { describe, expect, it } from "vitest";
import { exclusiveBoardIds, projectDemands } from "./projectDemands";

const T = "2026-12-16";
describe("demandas do projeto pelos quadros vinculados", () => {
  it("quadro vinculado a um só projeto entra inteiro", () => {
    expect(exclusiveBoardIds([{ project_id: "p1", board_id: "b1", valid_from: "2026-04-01", valid_to: null }], "p1", T)).toEqual(["b1"]);
  });
  it("quadro em mais de um projeto não entra inteiro em nenhum", () => {
    const links = [{ project_id: "p1", board_id: "b1" }, { project_id: "p2", board_id: "b1" }, { project_id: "p1", board_id: "b2" }];
    expect(exclusiveBoardIds(links, "p1", T)).toEqual(["b2"]);
    expect(exclusiveBoardIds(links, "p2", T)).toEqual([]);
  });
  it("vínculo encerrado não traz demandas nem bloqueia o outro projeto", () => {
    const links = [{ project_id: "p1", board_id: "b1", valid_to: "2026-12-15" }, { project_id: "p2", board_id: "b1", valid_to: null }];
    expect(exclusiveBoardIds(links, "p1", T)).toEqual([]);
    expect(exclusiveBoardIds(links, "p2", T)).toEqual(["b1"]);
  });
  it("junta adicionadas e do quadro sem repetir", () => {
    const ds = [{ id: "a", board_id: "b1" }, { id: "b", board_id: "b2" }, { id: "c", board_id: "b3" }];
    expect(projectDemands(ds, ["a", "b"], ["b1"]).map((d) => d.id)).toEqual(["a", "b"]);
    expect(projectDemands(ds, [], [])).toEqual([]);
  });
});
