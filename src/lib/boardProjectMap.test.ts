import { describe, expect, it } from "vitest";
import {
  boardSituation, hoursReconcile, linkNeedsReview, projectSituation, searchProjects, similarBoards, suggestBoards, type MapBoard, type MapProject,
} from "./boardProjectMap";

const board = (name: string, projects: string[] = [], extra: Partial<MapBoard> = {}): MapBoard => ({
  id: name, name, demands: 0, entries: 0, first_entry: null, last_entry: null, hours: 0, pending_hours: 0, undistributed_demands: 0,
  projects: projects.map((p) => ({ id: p, name: p })), ...extra,
});
const project = (name: string, client: string | null, boards: string[] = []): MapProject => ({
  id: name, name, status: "active", finance_enabled: true, can_manage: true, client, added_demands: 0, hours: 0, boards: boards.map((b) => ({ id: b, name: b })),
});

const boards = [
  board("CLIENTE: Oficina Brennand", [], { demands: 27 }), board("CLIENTE: COMUNIDADE - Porto Digital", [], { demands: 7 }),
  board("CLIENTE: COMUNIDADE - Pet"), board("INTERNO: COMUNIDADE PET"), board("CLIENTE: Morada da Paz Pet", ["MORADA PET"]),
  board("CLIENTE: COMUNIDADE - Magalu", ["MAGALU"]), board("CLIENTE: COMUNIDADE - RDF", ["RDF", "CALENDÁRIO"]),
  board("CLIENTE: COMUNIDADE - Entre Fases"), board("CLIENTE: AVESTA", ["ENXOVAL", "AVESTA"]),
  board("CGEE: MonitorNews", ["CGEE"]), board("PLATAFORMA: MONITORNEWS", ["NETSHOES"]), board("CLIENTE: Paiva"),
];

describe("mapa de quadros e projetos", () => {
  it("projeto sem quadro, com quadro compartilhado e em ordem ficam identificáveis", () => {
    expect(projectSituation(project("OFB", null), boards)).toBe("none");
    expect(projectSituation(project("RDF", null, ["CLIENTE: COMUNIDADE - RDF"]), boards)).toBe("shared");
    expect(projectSituation(project("MAGALU", null, ["CLIENTE: COMUNIDADE - Magalu"]), boards)).toBe("ok");
    expect(boards.map(boardSituation).filter((s) => s === "shared")).toHaveLength(2);
  });
  it("sugere o quadro sem projeto que leva o nome do cliente, e só ele", () => {
    const ofb = suggestBoards(project("OFB - TRAFEGO PAGO", "OFB - INSTITUTO OFICINA CERAMICA FRANCISCO BRENNAND"), boards);
    expect(ofb.map((s) => s.board.name)).toEqual(["CLIENTE: Oficina Brennand"]);
    expect(ofb[0].reason).toBe("client");
    expect(suggestBoards(project("COMUNIDADE - PORTO DIGITAL", "PORTO DIGITAL"), boards).map((s) => s.board.name)).toEqual(["CLIENTE: COMUNIDADE - Porto Digital"]);
  });
  it("não sugere quadro já vinculado nem por palavra genérica", () => {
    expect(suggestBoards(project("VARZEA - COMUNIDADE", "AVESTA - EMAC"), boards)).toEqual([]);
  });
  it("nomes parecidos são apontados para conferência sem juntar quadros distintos", () => {
    const similar = similarBoards(boards);
    expect(similar.get("CLIENTE: COMUNIDADE - Pet")).toEqual(expect.arrayContaining(["INTERNO: COMUNIDADE PET", "CLIENTE: Morada da Paz Pet"]));
    expect(similar.get("CGEE: MonitorNews")).toEqual(["PLATAFORMA: MONITORNEWS"]);
    expect(similar.has("CLIENTE: Paiva")).toBe(false);
    expect(similar.has("CLIENTE: COMUNIDADE - Magalu")).toBe(false);
    expect(boards).toHaveLength(12);
  });
  it("vínculo sem relação de nome pede conferência; nome do cliente ou do projeto basta", () => {
    expect(linkNeedsReview(project("55 ANOS", "UNIMED RECIFE"), "CLIENTE: Unimed Recife")).toBe(false);
    expect(linkNeedsReview(project("NETSHOES - MONITOR NEWS", "NETSHOES"), "PLATAFORMA: MONITORNEWS")).toBe(false);
    expect(linkNeedsReview(project("LIMA", "LEFIL COMPANY"), "PLATAFORMA: CREATOR")).toBe(true);
  });
  it("horas por destino fecham com o total registrado, sem duplicidade", () => {
    expect(hoursReconcile({ registered: 100, in_projects: 60, pending: 25.5, unlinked: 14.5 })).toEqual({ sum: 100, ok: true });
    expect(hoursReconcile({ registered: 100, in_projects: 80, pending: 25.5, unlinked: 14.5 }).ok).toBe(false);
  });
  it("busca por projeto, cliente ou quadro, sem depender de acento", () => {
    const rows = [project("CALENDÁRIO 2027", "RDF", ["CLIENTE: COMUNIDADE - RDF"]), project("MAGALU", "MAGAZINE LUIZA")];
    expect(searchProjects(rows, "calendario").map((p) => p.name)).toEqual(["CALENDÁRIO 2027"]);
    expect(searchProjects(rows, "luiza").map((p) => p.name)).toEqual(["MAGALU"]);
    expect(searchProjects(rows, "comunidade - rdf")).toHaveLength(1);
  });
});
