import { describe, it, expect } from "vitest";
import { parseMoney, parseDate, toMonth, parsePct, matchPerson, isClosedMonth, asCategory } from "./importParse";

describe("importParse", () => {
  it("lê moeda brasileira e números", () => {
    expect(parseMoney("R$ 1.234,56")).toBe(1234.56);
    expect(parseMoney("1.000.000")).toBe(1000000);
    expect(parseMoney(980.5)).toBe(980.5);
    expect(parseMoney("abc")).toBeNull();
  });
  it("lê datas dd/mm/aaaa e recusa inválidas", () => {
    expect(parseDate("05/03/2026")).toBe("2026-03-05");
    expect(parseDate("2026-02-30")).toBeNull();
    expect(toMonth("2026-07-18T10:00:00Z")).toBe("2026-07-01");
    expect(toMonth("07/2026")).toBe("2026-07-01");
  });
  it("percentuais aceitam fração e recusam 100% ou mais", () => {
    expect(parsePct("14,5%")).toBe(14.5);
    expect(parsePct(0.2)).toBe(20);
    expect(parsePct(120)).toBeNull();
  });
  it("casa pessoa só quando não é ambíguo", () => {
    const m = [{ id: "a", full_name: "Carla Souza" }, { id: "b", full_name: "Carlos Lima" }];
    expect(matchPerson("carla souza", m)).toBe("a");
    expect(matchPerson("Carl", m)).toBeNull();
    expect(matchPerson("Fulano", m)).toBeNull();
  });
  it("marca mês fechado e categoria desconhecida vira outros", () => {
    expect(isClosedMonth("2026-03-01", ["2026-03-01"])).toBe(true);
    expect(isClosedMonth("2026-04-01", ["2026-03-01"])).toBe(false);
    expect(asCategory("xyz")).toBe("outros");
  });
});
