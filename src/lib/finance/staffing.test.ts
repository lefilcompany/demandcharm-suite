import { describe, it, expect } from "vitest";
import { staffShares, exclusiveConflict } from "./staffing";

describe("1.0-04 pessoal dedicado", () => {
  it("exclusiva do projeto A e integrante do B: A recebe 100% do custo, B nada, total igual", () => {
    const cost = 8000;
    const s = staffShares([{ projectId: "A", userId: "u", exclusiveFrom: "2026-01-01" }, { projectId: "B", userId: "u" }], "2026-06-01");
    const a = s.find((x) => x.projectId === "A")!; const b = s.find((x) => x.projectId === "B")!;
    expect(a.share * cost).toBe(8000); expect(a.dedicated).toBe(true);
    expect(b.share * cost).toBe(0); expect(b.dedicated).toBe(false);
    expect(s.reduce((t, x) => t + x.share * cost, 0)).toBe(8000);
  });
  it("antes do mês de início da exclusividade divide igualmente como compartilhado", () => {
    const s = staffShares([{ projectId: "A", userId: "u", exclusiveFrom: "2026-07-01" }, { projectId: "B", userId: "u" }], "2026-06-01");
    expect(s.map((x) => [x.share, x.dedicated])).toEqual([[0.5, false], [0.5, false]]);
  });
  it("em um projeto só sem marcação conta como compartilhado", () => {
    expect(staffShares([{ projectId: "A", userId: "u" }], "2026-06-01")[0]).toMatchObject({ share: 1, dedicated: false });
  });
  it("recusa a mesma pessoa exclusiva em dois projetos", () => {
    expect(exclusiveConflict([{ projectId: "A", userId: "u", exclusiveFrom: "2026-01-01" }], "u", "B")).toBe(true);
    expect(exclusiveConflict([{ projectId: "A", userId: "u", exclusiveFrom: "2026-01-01" }], "u", "A")).toBe(false);
  });
});
