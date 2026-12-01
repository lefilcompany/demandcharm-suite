import { describe, it, expect } from "vitest";
import { computeMonthlyCost, rateCostPerHour, resolveRateForMonth, canStartVersionIn } from "./memberRate";

const base = { salary: 0, charges: 0, benefits: 0, hourly_rate: 0, productive_hours: 160 };

describe("memberRate", () => {
  it("monthly cost = salary + charges + benefits; cost/hour = monthly ÷ base hours", () => {
    const i = { ...base, input_mode: "monthly" as const, salary: 5000, charges: 3500, benefits: 1100 };
    expect(computeMonthlyCost(i)).toBe(9600);
    expect(rateCostPerHour(i)).toBe(60);
  });
  it("hourly mode: monthly cost = hourly × base hours", () => {
    const i = { ...base, input_mode: "hourly" as const, hourly_rate: 75, productive_hours: 120 };
    expect(computeMonthlyCost(i)).toBe(9000);
    expect(rateCostPerHour(i)).toBe(75);
  });
  it("month uses the latest version starting on or before it", () => {
    const v = [{ valid_from: "2000-01-01", id: "a" }, { valid_from: "2026-03-01", id: "b" }, { valid_from: "2026-07-01", id: "c" }];
    expect(resolveRateForMonth(v, "2026-02-01")?.id).toBe("a");
    expect(resolveRateForMonth(v, "2026-03-01")?.id).toBe("b");
    expect(resolveRateForMonth(v, "2026-12-01")?.id).toBe("c");
    expect(resolveRateForMonth([{ valid_from: "2026-05-01" }], "2026-04-01")).toBeNull();
  });
  it("a new version cannot start in or before a closed month", () => {
    expect(canStartVersionIn("2026-10-01", ["2026-09-01", "2026-10-01"])).toBe(false);
    expect(canStartVersionIn("2026-08-01", ["2026-09-01"])).toBe(false);
    expect(canStartVersionIn("2026-11-01", ["2026-09-01", "2026-10-01"])).toBe(true);
  });
});
