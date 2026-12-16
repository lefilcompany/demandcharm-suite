import { describe, it, expect } from "vitest";
import { computeDre, revenueDeductions, type DreMonth } from "./dre";
import { dreCsv, dreRows } from "./dreExport";
import { projectResult } from "./projectRollup";
import { parseFinanceCsv } from "./pdfExport";
import { formatBRL } from "./engine";

const base = (o: Partial<DreMonth> = {}): DreMonth => ({ project_id: "p", competence: "2026-01-01", period_status: "open", board_ids: [], tax_rate: 0.1, variable_rate: 0, margin_target: 0.4,
  gross: 10000, tax: 1000, variable_costs: 0, direct_expenses: 500, alloc_fixed: 300, alloc_operational: 0, alloc_admin: 0, team_cost: 4000, hours: 100, hours_without_cost: 0, people_without_cost: 0,
  team_cost_dedicated: 4000, team_cost_shared: 0, people_dedicated: 1, people_shared: 0, direct_tech: 200, direct_third: 300, direct_travel: 0, direct_events: 0, direct_materials: 0, direct_other: 0, ...o });
const masked = (m: DreMonth): DreMonth => {
  const { team_cost_dedicated, team_cost_shared, people_dedicated, people_shared, ...rest } = m;
  return { ...rest, staff_masked: true, staff_restricted: true } as DreMonth;
};
const meta = { project: "Alfa", from: "2026-01", to: "2026-02", marginTarget: 0.4 };

describe("dre export", () => {
  const months = [base(), base({ competence: "2026-02-01", period_status: "closed", has_adjustments: true, adjustments: [{ id: "a", board_id: "b", board_name: "Q", target: "gross", amount: 150, reason: "Correção", author: "Ana", created_at: "2026-03-02T10:00:00Z" }] })];
  it("totals match computeDre and projectResult (screen)", () => {
    const d = computeDre(months), r = projectResult(months);
    expect(d.values.managerialResult).toBeCloseTo(r.result, 2);
    const csv = dreCsv(months, revenueDeductions(months), 200, meta);
    const flat = parseFinanceCsv(csv).map((c) => c.join("|")).join("\n");
    expect(flat).toContain(`Resultado gerencial|${formatBRL(d.values.managerialResult)}`);
    expect(flat).toContain("Fechado + ajustes");
    expect(flat).toContain("Correção");
    expect(flat).toContain("-28,0 p.p.".replace("-28,0", ((d.managerialMargin! - 0.4) * 100).toFixed(1).replace(".", ",")));
  });
  it("masked version hides dedicated/shared and shows Restrito with one person", () => {
    const mm = months.map(masked);
    const rows = dreRows(computeDre(mm), revenueDeductions(mm), 0, mm);
    expect(rows.some((r) => r.l.startsWith("Pessoal dedicado") || r.l.startsWith("Pessoal compartilhado"))).toBe(false);
    const csv = dreCsv(mm, revenueDeductions(mm), 0, meta);
    expect(csv).toContain("Restrito");
    expect(csv).not.toContain(formatBRL(-8000));
    expect(csv).not.toContain(formatBRL(-4000));
  });
  it("sem nota, sem equipe e sem custo direto: as linhas dizem que o dado está ausente em vez de R$ 0,00", () => {
    const empty = [base({ gross: 0, tax: 0, team_cost: 0, team_cost_dedicated: 0, people_dedicated: 0, direct_expenses: 0, direct_tech: 0, direct_third: 0, hours: 0,
      revenue_entries: 0, direct_entries: 0, people_allocated: 0, is_pro_bono: false })];
    const rows = dreRows(computeDre(empty), revenueDeductions(empty), 0, empty);
    const text = (l: string) => rows.find((r) => r.l.startsWith(l))?.valueText;
    expect(text("Faturamento bruto")).toBe("Sem lançamento");
    expect(text("Pessoal dedicado")).toBe("Sem equipe alocada");
    expect(text("Pessoal compartilhado")).toBe("Sem equipe alocada");
    expect(text("Tecnologia")).toBe("Sem lançamento");
    expect(rows.find((r) => r.l === "Tecnologia")?.quiet).toBe(true);
    const csv = dreCsv(empty, revenueDeductions(empty), 0, meta);
    expect(csv).toContain("Nenhum faturamento lançado no período");
    expect(csv).toContain("Nenhuma pessoa alocada no projeto no período");
  });
  it("nota lançada com valor zero e mês sem contagens (fechamento antigo) continuam mostrando o valor", () => {
    const zero = [base({ gross: 0, tax: 0, revenue_entries: 1, direct_entries: 2, people_allocated: 1 })];
    expect(dreRows(computeDre(zero), revenueDeductions(zero), 0, zero).find((r) => r.l === "Faturamento bruto")?.valueText).toBeUndefined();
    const old = [base({ gross: 0, tax: 0, team_cost: 0, direct_expenses: 0, direct_tech: 0, direct_third: 0 })];
    expect(dreRows(computeDre(old), revenueDeductions(old), 0, old).every((r) => r.valueText === undefined || r.l === "Rateio indireto")).toBe(true);
  });
  it("pró-bono mostra faturamento como não se aplica, sem alarme", () => {
    const pb = [base({ gross: 0, tax: 0, revenue_entries: 1, is_pro_bono: true, direct_entries: 1, people_allocated: 1 })];
    const row = dreRows(computeDre(pb), revenueDeductions(pb), 0, pb).find((r) => r.l === "Faturamento bruto");
    expect([row?.valueText, row?.quiet]).toEqual(["Não se aplica", true]);
  });
  it("managerial result is the same masked or not", () => {
    expect(computeDre(months.map(masked)).values.managerialResult).toBe(computeDre(months).values.managerialResult);
  });
});
