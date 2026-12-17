import { describe, expect, it } from "vitest";
import { performanceCostVersion, splitPerformanceCost } from "./performanceCostShare";

describe("custos por performance", () => {
  it("divide igualmente entre performances e depois pelos dias ativos, incluindo pró-bono", () => {
    const result = splitPerformanceCost({
      id: "cost",
      name: "Ferramenta",
      monthlyAmount: 1200,
      performances: [
        { id: "a", name: "A", projects: [{ id: "a1", name: "A1", days: 30 }, { id: "a2", name: "A2 pró-bono", days: 15 }] },
        { id: "b", name: "B", projects: [{ id: "b1", name: "B1", days: 31 }] },
      ],
    });
    expect(result.performances.map((performance) => performance.amount)).toEqual([600, 600]);
    expect(result.details.map((detail) => [detail.project_id, detail.amount])).toEqual([["a1", 400], ["a2", 200], ["b1", 600]]);
    expect(result.distributed).toBe(1200);
    expect(result.unallocated).toBe(0);
  });

  it("atribui os resíduos de centavos e preserva o total nas duas etapas", () => {
    const result = splitPerformanceCost({
      id: "cost",
      name: "Licenças",
      monthlyAmount: 100,
      performances: ["A", "B", "C"].map((name, index) => ({
        id: String(index), name, projects: [
          { id: `${name}-1`, name: `${name} 1`, days: 10 },
          { id: `${name}-2`, name: `${name} 2`, days: 10 },
          { id: `${name}-3`, name: `${name} 3`, days: 10 },
        ],
      })),
    });
    expect(result.performances.map((performance) => performance.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(result.distributed).toBe(100);
    expect(result.unallocated).toBe(0);
    for (const performance of result.performances) expect(performance.distributed).toBe(performance.amount);
  });

  it("mantém como não distribuída a parte de uma performance sem projetos, sem passá-la às demais", () => {
    const result = splitPerformanceCost({
      id: "cost",
      name: "Serviço",
      monthlyAmount: 900,
      performances: [
        { id: "empty", name: "Sem projetos", projects: [] },
        { id: "active", name: "Com projetos", projects: [{ id: "p", name: "Projeto", days: 20 }] },
      ],
    });
    expect(result.distributed).toBe(450);
    expect(result.unallocated).toBe(450);
    expect(result.details).toHaveLength(1);
    expect(result.details[0].amount).toBe(450);
  });

  it("usa o valor vigente até a alteração e não reativa versões antigas depois do encerramento", () => {
    const versions = [
      { valid_from: "2026-01-01", monthly_amount: 1000 },
      { valid_from: "2026-03-01", monthly_amount: 1200 },
    ];
    expect(performanceCostVersion(versions, "2026-02")?.monthly_amount).toBe(1000);
    expect(performanceCostVersion(versions, "2026-03")?.monthly_amount).toBe(1200);
    expect(performanceCostVersion(versions, "2026-05")?.monthly_amount).toBe(1200);
    expect(performanceCostVersion(versions, "2026-06", "2026-05-01")).toBeNull();
  });

  it("desligado conta somente no mês inicial sem voltar à versão anterior", () => {
    const versions = [
      { valid_from: "2026-01-01", monthly_amount: 1000, recurring: true },
      { valid_from: "2026-03-01", monthly_amount: 1200, recurring: false },
    ];
    expect(performanceCostVersion(versions, "2026-02")?.monthly_amount).toBe(1000);
    expect(performanceCostVersion(versions, "2026-03")?.monthly_amount).toBe(1200);
    expect(performanceCostVersion(versions, "2026-04")).toBeNull();
    expect(performanceCostVersion(versions, "2026-05")).toBeNull();
  });

  it("ligado repete mensalmente até alteração ou encerramento", () => {
    const versions = [{ valid_from: "2026-03-01", monthly_amount: 1200, recurring: true }];
    expect(performanceCostVersion(versions, "2026-02")).toBeNull();
    expect(performanceCostVersion(versions, "2026-03")?.monthly_amount).toBe(1200);
    expect(performanceCostVersion(versions, "2026-04")?.monthly_amount).toBe(1200);
    expect(performanceCostVersion(versions, "2026-05", "2026-04-01")).toBeNull();
  });

  it("recusa um custo sem nenhuma performance", () => {
    expect(() => splitPerformanceCost({ id: "cost", name: "Inválido", monthlyAmount: 100, performances: [] })).toThrow("PERFORMANCE_REQUIRED");
  });
});
