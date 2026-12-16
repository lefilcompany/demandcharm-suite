import { describe, expect, it } from "vitest";
import { flaggedHours, hoursState, issueChips, reconciles, reconciliation, type HoursIssue, type HoursTotals } from "./hoursCheck";

const totals = (o: Partial<HoursTotals> = {}): HoursTotals => ({
  demands: 10, demands_with_hours: 6, entries: 20, first_entry: "2026-01-02T18:00:00Z", last_entry: "2026-12-14T13:00:00Z",
  raw_hours: 100, overlap_hours: 30, capped_hours: 20, counted_hours: 50, project_hours: 40, pending_hours: 7, other_hours: 3, ...o,
});
const issue = (type: HoursIssue["type"], counted: number): HoursIssue => ({ type, entry_id: type, demand_id: "d", title: "t", board_name: "b", user_name: "u", started_at: "2026-07-31T12:00:00Z", ended_at: null, raw_hours: counted * 3, counted_hours: counted });

describe("conferência das horas do projeto", () => {
  it("registrado − sobreposição − limite de 16 h = contado, e o contado se divide entre os destinos", () => {
    const r = reconciliation(totals());
    const [raw, overlap, capped, counted] = r.capture.map((x) => x.hours);
    expect(raw - overlap - capped).toBe(counted);
    expect(r.destination.reduce((a, x) => a + x.hours, 0)).toBe(counted);
    expect(reconciles(totals())).toBe(true);
  });
  it("acusa quando sobra ou falta hora em alguma das contas", () => {
    expect(reconciles(totals({ counted_hours: 60 }))).toBe(false);
    expect(reconciles(totals({ other_hours: 13 }))).toBe(false);
  });
  it("caso Magalu: 20.395 h corridas viram 5.249,7 h contadas", () => {
    expect(reconciles(totals({ raw_hours: 20395.54, overlap_hours: 12954.34, capped_hours: 2191.49, counted_hours: 5249.7, project_hours: 5249.7, pending_hours: 0, other_hours: 0 }))).toBe(true);
  });
  it("resume o que precisa de correção, do maior impacto para o menor", () => {
    expect(issueChips({ zero: 1, running: 14, long: 16 }).map((c) => c.text)).toEqual([
      "14 timers ligados há mais de 16 h", "16 apontamentos com mais de 16 h seguidas", "1 apontamento sem duração"]);
    expect(issueChips({})).toEqual([]);
    expect(issueChips(null)).toEqual([]);
  });
  it("soma as horas contadas que vêm de prováveis erros de registro, sem as de data inválida ou sem duração", () => {
    expect(flaggedHours([issue("running", 1108.82), issue("long", 16), issue("zero", 0), issue("invalid_start", 0)])).toBe(1124.82);
  });
  it("separa dado ausente de zero de verdade", () => {
    const board = { board_id: "b", name: "B", linked: true, other_projects: [], demands: 5, demands_with_hours: 0, entries: 0, first_entry: null, counted_hours: 0, project_hours: 0, pending_hours: 0 };
    expect(hoursState({ boards: [], totals: totals({ demands: 0, entries: 0 }) })).toBe("no_board");
    expect(hoursState({ boards: [board], totals: totals({ entries: 0, project_hours: 0, pending_hours: 0 }) })).toBe("no_entries");
    expect(hoursState({ boards: [board], totals: totals({ project_hours: 0, pending_hours: 244.29 }) })).toBe("all_pending");
    expect(hoursState({ boards: [board], totals: totals() })).toBe("ok");
  });
});
