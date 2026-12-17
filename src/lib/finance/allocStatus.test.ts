import { describe, expect, it } from "vitest";
import { allocGapBadge, allocGapText, allocNote, allocSummary, allocValueText, formatMonthList, missingCostLines, monthAllocStatus, type AllocMonthInput } from "./allocStatus";
import { computeDre, type DreMonth } from "./dre";
import { dreRows, rowValue } from "./dreExport";

const m = (competence: string, status: string | null, total = 0, extra: Partial<AllocMonthInput> = {}): AllocMonthInput =>
  ({ competence, alloc_fixed: total, alloc_operational: 0, alloc_admin: 0, alloc_status: status, ...extra });

describe("demanda 07 — situação do rateio indireto", () => {
  it("diferencia zerado, não configurado e não se aplica quando o valor é R$ 0,00", () => {
    expect(allocValueText(allocSummary([m("2026-03-01", "not_configured")]))).toBe("Não configurado");
    expect(allocValueText(allocSummary([m("2026-12-01", "not_applicable", 0, { alloc_reason: "pro_bono" })]))).toBe("Não se aplica");
    const zero = allocSummary([m("2026-11-01", "zero")]);
    expect(allocValueText(zero)).toBeNull();
    expect(allocNote(zero)).toBe("Custos gerais cadastrados como R$ 0,00 em 11/2026");
  });

  it("projeto elegível com rateio mostra o valor, sem aviso", () => {
    const s = allocSummary([m("2026-12-01", "allocated", 2808.84, { active_days: 31, days_in_month: 31 })]);
    expect(s.total).toBe(2808.84);
    expect(allocValueText(s)).toBeNull();
    expect(allocNote(s)).toBeNull();
    expect(allocGapBadge(s)).toBeNull();
  });

  it("mês parcial informa os dias ativos", () => {
    const s = allocSummary([m("2026-12-01", "allocated", 1540.33, { active_days: 17, days_in_month: 31 })]);
    expect(allocNote(s)).toBe("Proporcional a 17 de 31 dias ativos");
  });

  it("período com meses sem cadastro sinaliza o resultado, sem esconder o que foi rateado", () => {
    const months = [
      ...["01", "02", "03", "04", "05", "06", "07", "08", "09"].map((x) => m(`2026-${x}-01`, "not_configured")),
      m("2026-10-01", "partial", 10000, { alloc_missing_types: ["administrativa", "fixa"] }),
      m("2026-11-01", "partial", 0, { alloc_missing_types: ["administrativa", "fixa"] }),
      m("2026-12-01", "allocated", 2808.84),
    ];
    const s = allocSummary(months);
    expect(s.total).toBe(12808.84);
    expect(allocValueText(s)).toBeNull();
    expect(allocGapBadge(s)).toBe("sem rateio em 9 meses · rateio incompleto em 2 meses");
    expect(allocGapText(s)).toBe("sem nenhum custo geral cadastrado em 01/2026 a 09/2026 e com cadastro incompleto em 10/2026 a 11/2026 (falta Fixa e Administrativa)");
  });

  it("pró-bono e meses fora do rateio não contam como falta de cadastro", () => {
    const s = allocSummary([m("2026-12-01", "not_applicable", 0, { alloc_reason: "pro_bono" }), m("2026-11-01", "not_applicable", 0, { alloc_reason: "inactive" })]);
    expect(allocGapBadge(s)).toBeNull();
    expect(allocNote(s)).toBe("Pró-bono não recebe rateio");
  });

  it("pró-bono com custo de performance mostra o valor e diferencia o rateio geral", () => {
    const s = allocSummary([m("2026-12-01", "not_applicable", 0, { alloc_reason: "pro_bono", is_pro_bono: true, alloc_performance: 200, performance_active_days: 15, days_in_month: 30 })]);
    expect(s.total).toBe(200);
    expect(allocValueText(s)).toBeNull();
    expect(allocNote(s)).toContain("Pró-bono não recebe custos gerais; custos da performance entram no rateio");
    expect(allocNote(s)).toContain("Proporcional a 15 de 30 dias ativos");
  });

  it("vários projetos no mesmo mês contam o mês uma vez", () => {
    const s = allocSummary([m("2026-03-01", "not_configured"), m("2026-03-01", "not_configured"), m("2026-03-01", "not_applicable", 0, { alloc_reason: "pro_bono" })]);
    expect(allocGapBadge(s)).toBe("sem rateio em 1 mês");
  });

  it("mês antigo sem a situação gravada mantém o valor e não inventa motivo", () => {
    expect(monthAllocStatus(m("2025-01-01", null, 500))).toBe("allocated");
    const s = allocSummary([m("2025-01-01", null)]);
    expect(s.status).toBe("unknown");
    expect(allocValueText(s)).toBeNull();
    expect(allocGapBadge(s)).toBeNull();
  });

  it("lista de meses agrupa sequências", () => {
    expect(formatMonthList(["2026-01", "2026-02", "2026-03", "2026-11", "2027-01"])).toBe("01/2026 a 03/2026, 11/2026 e 01/2027");
  });

  it("Custos: aponta os tipos sem cadastro em cada mês", () => {
    const rows = [{ cost_type: "operacional", valid_from: "2026-10-01" }, { cost_type: "fixa", valid_from: "2026-12-01" }, { cost_type: "administrativa", valid_from: "2026-12-01" }];
    expect(missingCostLines(rows, ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]))
      .toEqual(["08/2026 a 09/2026: nenhum custo cadastrado", "10/2026 a 11/2026: falta Fixa e Administrativa"]);
  });

  it("a linha Rateio indireto da DRE usa a situação no lugar de R$ 0,00", () => {
    const base = { project_id: "p", period_status: "open", board_ids: [], tax_rate: 0.21, variable_rate: 0, margin_target: 0.4, gross: 10000, tax: 2100,
      variable_costs: 0, direct_expenses: 0, alloc_fixed: 0, alloc_operational: 0, alloc_admin: 0, team_cost: 0, hours: 0, hours_without_cost: 0, people_without_cost: 0 };
    const months = [{ ...base, competence: "2026-03-01", alloc_status: "not_configured" }] as DreMonth[];
    const ded = { gross: 10000, tax: 2100, net: 7900, weightedRate: 0.21, distinctRates: 1, months: [], missing: [] };
    const row = dreRows(computeDre(months), ded, 0, months).find((r) => r.l === "Rateio indireto")!;
    expect(rowValue(row)).toBe("Não configurado");
    const ok = [{ ...base, competence: "2026-12-01", alloc_status: "allocated", alloc_fixed: 2808.84, active_days: 31, days_in_month: 31 }] as DreMonth[];
    const okRow = dreRows(computeDre(ok), ded, 0, ok).find((r) => r.l === "Rateio indireto")!;
    expect(okRow.v).toBe(2808.84);
    expect(okRow.valueText).toBeUndefined();
  });
});
