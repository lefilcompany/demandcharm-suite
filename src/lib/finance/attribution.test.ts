import { describe, it, expect } from "vitest";
import { resolveAttribution, type BoardLink } from "./attribution";

const link = (p: string, b: string): BoardLink => ({ projectId: p, boardId: b });

describe("destino das horas de uma demanda", () => {
  it("vai sozinho para o projeto quando o quadro está em um único projeto", () => {
    expect(resolveAttribution([link("P1", "B1")], "B1")).toEqual({ status: "auto", projectId: "P1", reason: null });
  });
  it("aguarda escolha quando o quadro está em dois projetos", () => {
    expect(resolveAttribution([link("P1", "B1"), link("P2", "B1")], "B1").reason).toBe("MULTIPLE_PROJECTS");
  });
  it("fica sem projeto quando o quadro não está vinculado", () => {
    expect(resolveAttribution([link("P1", "B2")], "B1").reason).toBe("NO_PROJECT");
  });
  it("demanda adicionada a um projeto vence o vínculo do quadro", () => {
    expect(resolveAttribution([link("P1", "B1"), link("P2", "B1")], "B1", ["P2"])).toEqual({ status: "auto", projectId: "P2", reason: null });
    expect(resolveAttribution([link("P1", "B1")], "B1", ["P3"]).projectId).toBe("P3");
  });
  it("demanda adicionada a dois projetos aguarda escolha", () => {
    expect(resolveAttribution([link("P1", "B1")], "B1", ["P2", "P3"]).reason).toBe("MULTIPLE_PROJECTS");
  });
});
