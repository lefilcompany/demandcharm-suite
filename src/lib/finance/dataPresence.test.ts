import { describe, expect, it } from "vitest";
import { directPresence, groupRevenueText, notesCheck, presenceBadge, presenceSummary, revenuePresence, revenueValueText, staffPresence, staffValueText, type PresenceMonth } from "./dataPresence";

const m = (o: Partial<PresenceMonth> = {}): PresenceMonth => ({
  competence: "2026-10-01", project_id: "p1", project_name: "Projeto A", gross: 0, tax: 0, team_cost: 0, direct_expenses: 0,
  revenue_entries: 0, direct_entries: 0, people_allocated: 0, is_pro_bono: false, ...o,
});

describe("dado ausente × valor zerado", () => {
  it("sem nenhuma nota no período é dado ausente, não faturamento zero", () => {
    expect(revenuePresence([m(), m({ competence: "2026-11-01" })])).toBe("missing");
    expect(revenueValueText([m()])).toBe("Sem lançamento");
  });

  it("nota lançada com R$ 0,00 é valor zerado e o valor aparece", () => {
    expect(revenuePresence([m({ revenue_entries: 1 })])).toBe("zero");
    expect(revenueValueText([m({ revenue_entries: 1 })])).toBeNull();
  });

  it("uma nota em qualquer mês do período já é faturamento presente", () => {
    expect(revenuePresence([m(), m({ competence: "2026-11-01", gross: 12500, revenue_entries: 1 })])).toBe("present");
  });

  it("pró-bono não tem faturamento a lançar: não se aplica, mesmo com parcelas simbólicas guardadas", () => {
    const months = [m({ is_pro_bono: true, revenue_entries: 1 })];
    expect(revenuePresence(months)).toBe("not_applicable");
    expect(revenueValueText(months)).toBe("Não se aplica");
  });

  it("fechamento antigo sem as contagens não vira dado ausente", () => {
    const old = m({ revenue_entries: undefined, direct_entries: undefined, people_allocated: undefined });
    expect(revenuePresence([old])).toBe("unknown");
    expect(revenueValueText([old])).toBeNull();
    expect(staffPresence([old])).toBe("unknown");
    expect(revenuePresence([old, m({ competence: "2026-11-01" })])).toBe("unknown");
  });

  it("ninguém alocado é equipe ausente; alocado sem custo é zero (pessoal incompleto)", () => {
    expect(staffPresence([m()])).toBe("missing");
    expect(staffValueText([m()])).toBe("Sem equipe alocada");
    expect(staffPresence([m({ people_allocated: 2 })])).toBe("zero");
    expect(staffPresence([m({ people_allocated: 2, team_cost: 5000 })])).toBe("present");
  });

  it("custo direto sem lançamento é ausente", () => {
    expect(directPresence([m()])).toBe("missing");
    expect(directPresence([m({ direct_entries: 1, direct_expenses: 578 })])).toBe("present");
  });
});

describe("resumo por grupo de projetos", () => {
  const a = m({ gross: 10000, revenue_entries: 1, people_allocated: 3, team_cost: 4000 });
  const b = m({ project_id: "p2", project_name: "Projeto B", people_allocated: 1, team_cost: 900 });
  const pb = m({ project_id: "p3", project_name: "Pró-bono", is_pro_bono: true });

  it("lista os projetos comerciais sem faturamento e os projetos sem equipe", () => {
    const s = presenceSummary([a, b, pb]);
    expect(s.noRevenue.map((p) => p.name)).toEqual(["Projeto B"]);
    expect(s.noStaff.map((p) => p.name)).toEqual(["Pró-bono"]);
    expect(presenceBadge(s)).toBe("1 projeto sem faturamento lançado · 1 projeto sem equipe alocada");
  });

  it("um projeto só usa o texto curto e nada ausente não gera selo", () => {
    expect(presenceBadge(presenceSummary([b]))).toBe("sem faturamento lançado");
    expect(presenceBadge(presenceSummary([a]))).toBeNull();
  });

  it("a célula de faturamento do grupo só vira texto quando nenhum projeto comercial tem nota", () => {
    expect(groupRevenueText([a, b])).toBeNull();
    expect(groupRevenueText([b])).toBe("Sem lançamento");
    expect(groupRevenueText([b, pb])).toBe("Sem lançamento");
    expect(groupRevenueText([pb])).toBe("Não se aplica");
  });
});

describe("conferência notas × resultado dos projetos", () => {
  const months = (gross: number, tax: number, extra: Partial<PresenceMonth> = {}) => [m({ gross, tax, revenue_entries: 1, ...extra })];

  it("duas notas de R$ 12.500 geram R$ 2.625 de imposto cada: R$ 25.000 e R$ 5.250 conferem", () => {
    const c = notesCheck(
      { gross: 25000, tax: 5250, entries: 2, projects: [{ project_id: "p1", name: "BID WEB", gross: 25000, tax: 5250, entries: 2, finance_enabled: true }] },
      [{ project_id: "p1", name: "BID WEB", months: [m({ gross: 12500, tax: 2625, revenue_entries: 1 }), m({ competence: "2026-11-01", gross: 12500, tax: 2625, revenue_entries: 1 })] }]);
    expect(c.ok).toBe(true);
    expect(c.diffs).toEqual([]);
    expect([c.insideGross, c.insideTax, c.panelGross, c.panelTax, c.entries]).toEqual([25000, 5250, 25000, 5250, 2]);
  });

  it("nota de projeto com controle financeiro desligado fica fora do resultado, sem contar como diferença", () => {
    const c = notesCheck(
      { gross: 40000, tax: 8400, entries: 3, projects: [
        { project_id: "p1", name: "A", gross: 10000, tax: 2100, entries: 1, finance_enabled: true },
        { project_id: "off", name: "Desligado", gross: 30000, tax: 6300, entries: 2, finance_enabled: false }] },
      [{ project_id: "p1", name: "A", months: months(10000, 2100) }]);
    expect(c.ok).toBe(true);
    expect(c.outside).toEqual([{ id: "off", name: "Desligado", gross: 30000, entries: 2 }]);
    expect(c.outsideGross).toBe(30000);
    expect(c.insideGross + c.outsideGross).toBe(c.notesGross);
  });

  it("valor global somado por cima das parcelas aparece como diferença", () => {
    const c = notesCheck(
      { gross: 25000, tax: 5250, projects: [{ project_id: "p1", name: "A", gross: 25000, tax: 5250 }] },
      [{ project_id: "p1", name: "A", months: months(50000, 10500) }]);
    expect(c.ok).toBe(false);
    expect(c.diffs).toEqual([{ id: "p1", name: "A", notesGross: 25000, panelGross: 50000, notesTax: 5250, panelTax: 10500, closed: false }]);
  });

  it("imposto diferente de 21% das notas aparece mesmo com o faturamento igual", () => {
    const c = notesCheck({ gross: 10000, tax: 2100, projects: [{ project_id: "p1", name: "A", gross: 10000, tax: 2100 }] }, [{ project_id: "p1", name: "A", months: months(10000, 2000) }]);
    expect(c.ok).toBe(false);
  });

  it("faturamento no resultado sem nenhuma nota é diferença", () => {
    const c = notesCheck({ gross: 0, tax: 0, projects: [] }, [{ project_id: "p1", name: "A", months: months(9000, 1890) }]);
    expect(c.ok).toBe(false);
    expect(c.diffs[0]).toMatchObject({ notesGross: 0, panelGross: 9000 });
  });

  it("mês fechado responde pela fotografia do fechamento: a diferença é informada, não é erro", () => {
    const c = notesCheck({ gross: 10000, tax: 2100, projects: [{ project_id: "p1", name: "A", gross: 10000, tax: 2100 }] },
      [{ project_id: "p1", name: "A", months: months(10500, 2205, { period_status: "closed", has_adjustments: true }) }]);
    expect(c.diffs).toHaveLength(1);
    expect(c.ok).toBe(true);
  });

  it("projeto sem nota e sem faturamento no resultado não é diferença", () => {
    const c = notesCheck({ gross: 0, tax: 0, entries: 0, projects: [] }, [{ project_id: "p1", name: "A", months: [m()] }]);
    expect(c).toMatchObject({ ok: true, diffs: [], entries: 0 });
  });
});
