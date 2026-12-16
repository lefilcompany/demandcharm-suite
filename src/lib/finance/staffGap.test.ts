import { describe, expect, it } from "vitest";
import { staffGapBadge, staffGapMonths, staffGapText } from "./staffGap";

describe("demanda 11 — pessoal sem custo cadastrado é sinalizado", () => {
  it("sem pessoas pendentes não há selo", () => {
    expect(staffGapBadge([{ competence: "2026-12-01", people_without_cost: 0 }, { competence: "2026-11-01" }])).toBeNull();
    expect(staffGapText([])).toBeNull();
  });
  it("conta cada mês uma vez, mesmo com vários projetos", () => {
    const months = [
      { competence: "2026-01-01", people_without_cost: 2 }, { competence: "2026-01-01", people_without_cost: 1 },
      { competence: "2026-02-01", people_without_cost: 1 }, { competence: "2026-12-01", people_without_cost: 0 },
    ];
    expect(staffGapMonths(months)).toEqual(["2026-01", "2026-02"]);
    expect(staffGapBadge(months)).toBe("pessoal incompleto em 2 meses");
    expect(staffGapText(months)).toBe("01/2026 a 02/2026");
  });
});
