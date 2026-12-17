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

import { EMPTY_DISTRIBUTION_FILTER, filterBoardDemands, movePreview, situationCounts, situationOf, withSubdemands, type BoardDemandRow } from "./projectDemands";

const row = (id: string, project_ids: string[], extra: Partial<BoardDemandRow> = {}): BoardDemandRow => ({
  id, number: null, title: id, created_at: "2026-06-16T18:00:00Z", service: null, stage: null, parent_id: null, hours: 0, project_ids, ...extra,
});

describe("distribuição das demandas de um quadro compartilhado", () => {
  const rows = [
    row("a", ["rdf"]), row("b", ["cal"]), row("c", ["cal", "rdf"]), row("d", []),
    row("e", ["cal"], { parent_id: "b", hours: 2 }),
  ];
  it("classifica cada demanda em uma única situação e a soma fecha com o total do quadro", () => {
    expect(rows.map((r) => situationOf(r, "rdf"))).toEqual(["here", "other", "both", "none", "other"]);
    const c = situationCounts(rows, "rdf");
    expect(c).toEqual({ all: 5, here: 1, other: 2, both: 1, none: 1 });
    expect(c.here + c.other + c.both + c.none).toBe(c.all);
  });
  it("demandas distintas com o mesmo título não são tratadas como duplicadas", () => {
    const same = [row("x1", ["rdf"], { title: "Reunião RDF" }), row("x2", ["rdf"], { title: "Reunião RDF" })];
    expect(situationCounts(same, "rdf")).toMatchObject({ all: 2, here: 2, both: 0 });
  });
  it("subdemanda acompanha a demanda principal", () => {
    expect(withSubdemands(["b"], rows)).toEqual(["b", "e"]);
  });
  it("repetir a movimentação não muda nada: quem já está só no destino fica de fora", () => {
    expect(movePreview(["a", "b", "c"], rows, "rdf")).toMatchObject({ total: 4, changing: 3, already: 1, hours: 2 });
    const after = rows.map((r) => (["a", "b", "c", "e"].includes(r.id) ? { ...r, project_ids: ["rdf"] } : r));
    expect(movePreview(["a", "b", "c"], after, "rdf")).toMatchObject({ total: 4, changing: 0, already: 4, hours: 0 });
    expect(situationCounts(after, "rdf")).toEqual({ all: 5, here: 4, other: 0, both: 0, none: 1 });
  });
  it("filtra por situação, número, serviço e período", () => {
    const list = [row("p", [], { number: 214, title: "Planilhas", service: "Desenvolvimento", created_at: "2026-12-16T09:00:00Z" }), row("q", ["cal"], { number: 52, title: "Post", service: "Post Feed" })];
    expect(filterBoardDemands(list, "rdf", { ...EMPTY_DISTRIBUTION_FILTER, situation: "none" }).map((r) => r.id)).toEqual(["p"]);
    expect(filterBoardDemands(list, "rdf", { ...EMPTY_DISTRIBUTION_FILTER, term: "#52" }).map((r) => r.id)).toEqual(["q"]);
    expect(filterBoardDemands(list, "rdf", { ...EMPTY_DISTRIBUTION_FILTER, service: "Desenvolvimento" }).map((r) => r.id)).toEqual(["p"]);
    expect(filterBoardDemands(list, "rdf", { ...EMPTY_DISTRIBUTION_FILTER, from: "2026-12-01", to: "2026-12-31" }).map((r) => r.id)).toEqual(["p"]);
  });
});
