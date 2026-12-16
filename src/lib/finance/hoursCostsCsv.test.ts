import { describe, expect, it } from "vitest";
import { hoursCostsCsv, type HoursCostsReport } from "./timeSlices";

function report(): HoursCostsReport {
  return {
    competence: "2026-12-01",
    can_see_people: true,
    summary: { internal_hours: 5, client_external_hours: 3, contractor_hours: 0, unclassified_hours: 0, personnel_cost: 1000, missing_cost_people: 0, missing_cost_hours: 0, people_count: 1, pending_hours: 0 },
    people: [{ user_id: "sinara", name: "Sinara Vasconcelos", kind: "internal", hours: 0, actual_hours: 0, hourly_cost: 50, cost: 1000 }],
    unallocated_people: [
      { user_id: "lara", name: "Lara Oliveira", kind: "internal", actual_hours: 2 },
      { user_id: "marcos", name: "Marcos Monteiro", kind: "internal", actual_hours: 3 },
      { user_id: "rafaela", name: "Rafaela Lopes", kind: "client_external", actual_hours: 3 },
    ],
    audit: { overlap_entries: 0, overlap_hours_removed: 0, split_entries: 0, running_entries: 0 },
    expenses: { direct: 0, fixa: 0, operacional: 0, administrativa: 0, team_unallocated: 0 },
  };
}

describe("exportação da equipe do projeto", () => {
  it("inclui integrante explícito mesmo sem horas e com vínculo Interno", () => {
    const csv = hoursCostsCsv(report());
    expect(csv).toContain('"Sinara Vasconcelos";"Interno"');
    expect(csv).not.toContain('"Sinara Vasconcelos";"Sem vínculo"');
  });

  it("lista uma vez cada participante fora da alocação, sem criar custo automático", () => {
    const csv = hoursCostsCsv(report());
    expect(csv).toContain("Participantes com horas fora da equipe alocada");
    for (const name of ["Lara Oliveira", "Marcos Monteiro", "Rafaela Lopes"]) {
      expect(csv.split(`"${name}"`).length - 1).toBe(1);
    }
    expect(csv).toContain('"Rafaela Lopes";"Cliente externo";"3";"não"');
  });
});
