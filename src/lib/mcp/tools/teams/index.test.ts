import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTeamTool, joinTeamWithCodeTool, listMyTeamsTool } from "./index";
import { sb } from "../../_shared/supabase";
import { fakeBackend } from "../../test-support/fake-backend";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

const USER_ID = "10000000-0000-4000-8000-000000000001";
const TEAM_A_ID = "a0c00002-0000-4000-8000-0000000000a1";
const TEAM_B_ID = "a0c00002-0000-4000-8000-0000000000b1";
const SYNTHETIC_CODE = "MCP-TESTE-NAO-REAL-20";
const FORBIDDEN_FIELDS = [
  "access_code",
  "contract_start_date",
  "contract_end_date",
  "monthly_demand_limit",
  "scope_description",
] as const;

const teamA = {
  id: TEAM_A_ID,
  name: "MCP TESTE A",
  description: "Equipe fictícia para teste MCP",
  created_at: "2026-12-28T10:00:00.000Z",
  updated_at: "2026-12-28T10:00:00.000Z",
  created_by: USER_ID,
  active: true,
  access_code: SYNTHETIC_CODE,
  contract_start_date: "2026-01-01",
  contract_end_date: "2026-12-31",
  monthly_demand_limit: 100,
  scope_description: "Escopo comercial fictício",
};
const teamB = { ...teamA, id: TEAM_B_ID, name: "MCP TESTE B", access_code: "MCP-TESTE-B-NAO-REAL" };

const memberships = [
  { role: "admin", team_id: TEAM_A_ID, joined_at: "2026-12-28T10:00:00.000Z", teams: teamA },
  { role: "executor", team_id: TEAM_B_ID, joined_at: "2026-12-28T11:00:00.000Z", teams: teamB },
];

const ctx = {
  isAuthenticated: () => true,
  getUserId: () => USER_ID,
  getToken: () => "token-sintetico",
} as any;

function mockClient({ detailRows = {} as Record<string, unknown>, joinResult = TEAM_A_ID } = {}) {
  const projections: string[] = [];
  const listBuilder = {
    select: vi.fn((projection: string) => { projections.push(projection); return listBuilder; }),
    eq: vi.fn(() => Promise.resolve({ data: memberships, error: null })),
  };
  const detailBuilder = {
    select: vi.fn((projection: string) => { projections.push(projection); return detailBuilder; }),
    eq: vi.fn((column: string, value: string) => { detailBuilder.maybeSingle.mockResolvedValue({ data: detailRows[value] ?? null, error: null }); return detailBuilder; }),
    maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
  };
  const rpc = vi.fn(() => Promise.resolve({ data: joinResult, error: null }));
  const from = vi.fn((table: string) => table === "team_members" ? listBuilder : detailBuilder);
  vi.mocked(sb).mockReturnValue({ from, rpc } as any);
  return { from, rpc, projections, listBuilder, detailBuilder };
}

function expectNoForbiddenResponse(result: any) {
  const serialized = JSON.stringify(result);
  for (const field of FORBIDDEN_FIELDS) {
    expect(serialized, `campo proibido ${field} apareceu na resposta`).not.toContain(`"${field}"`);
  }
  expect(serialized).not.toContain(SYNTHETIC_CODE);
  expect(serialized).not.toContain(teamB.access_code);
  expect(result.structuredContent?.warnings ?? []).toEqual([]);
}

describe("MCP-02 — consultas de equipe sem código de ingresso", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("list_my_teams projeta só campos operacionais e não serializa dados proibidos", async () => {
    const client = mockClient();
    const result = await (listMyTeamsTool as any).handler({}, ctx);

    expect(client.from).toHaveBeenCalledWith("team_members");
    expect(client.projections).toHaveLength(1);
    expect(client.projections[0]).toContain("role, team_id, joined_at");
    expect(client.projections[0]).toContain("teams(");
    for (const field of FORBIDDEN_FIELDS) expect(client.projections[0]).not.toContain(field);
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent.teams).toHaveLength(2);
    expect(result.structuredContent.teams.map((row: any) => [row.team_id, row.role])).toEqual([
      [TEAM_A_ID, "admin"], [TEAM_B_ID, "executor"],
    ]);
    expectNoForbiddenResponse(result);
  });

  it("get_team projeta só campos operacionais e mantém o contrato { team }", async () => {
    const client = mockClient({ detailRows: { [TEAM_A_ID]: teamA } });
    const result = await (getTeamTool as any).handler({ team_id: TEAM_A_ID }, ctx);

    expect(client.from).toHaveBeenCalledWith("teams");
    expect(client.projections).toHaveLength(1);
    for (const field of ["id", "name", "description", "created_at", "updated_at", "created_by", "active"]) {
      expect(client.projections[0]).toContain(field);
    }
    for (const field of FORBIDDEN_FIELDS) expect(client.projections[0]).not.toContain(field);
    expect(result.structuredContent.team).toEqual({
      id: TEAM_A_ID,
      name: teamA.name,
      description: teamA.description,
      created_at: teamA.created_at,
      updated_at: teamA.updated_at,
      created_by: USER_ID,
      active: true,
    });
    expectNoForbiddenResponse(result);
  });

  it("uma pessoa em duas equipes escolhe cada ID e distingue seus papéis", async () => {
    mockClient({ detailRows: { [TEAM_A_ID]: teamA, [TEAM_B_ID]: teamB } });
    const list = await (listMyTeamsTool as any).handler({}, ctx);
    const detailA = await (getTeamTool as any).handler({ team_id: TEAM_A_ID }, ctx);
    const detailB = await (getTeamTool as any).handler({ team_id: TEAM_B_ID }, ctx);

    expect(list.structuredContent.teams.map((row: any) => row.role)).toEqual(["admin", "executor"]);
    expect(detailA.structuredContent.team.id).toBe(TEAM_A_ID);
    expect(detailB.structuredContent.team.id).toBe(TEAM_B_ID);
    expectNoForbiddenResponse(list);
    expectNoForbiddenResponse(detailA);
    expectNoForbiddenResponse(detailB);
  });

  it("o ingresso legítimo usa a RPC própria sem devolver o código", async () => {
    const backend = fakeBackend((target, single) =>
      target === "rpc/join_team_with_code" ? { data: TEAM_A_ID, error: null }
        : target === "team_members" && single ? { data: { role: "requester", joined_at: "2026-12-28T10:00:00.000Z" }, error: null } : undefined);
    vi.mocked(sb).mockReturnValue(backend.client);
    const result = await (joinTeamWithCodeTool as any).handler({ access_code: SYNTHETIC_CODE }, ctx);

    expect(backend.calls).toContainEqual(["rpc:join_team_with_code", { p_code: SYNTHETIC_CODE }]);
    expect(result.structuredContent.success).toBe(true);
    expectNoForbiddenResponse(result);
  });

  it("não escreve código de ingresso nos logs de aplicação", async () => {
    const spies = [console.log, console.info, console.warn, console.error].map((method) =>
      vi.spyOn(console, method.name as "log").mockImplementation(() => {}),
    );
    mockClient({ detailRows: { [TEAM_A_ID]: teamA } });
    const list = await (listMyTeamsTool as any).handler({}, ctx);
    const detail = await (getTeamTool as any).handler({ team_id: TEAM_A_ID }, ctx);

    expectNoForbiddenResponse(list);
    expectNoForbiddenResponse(detail);
    const logged = spies.flatMap((spy) => spy.mock.calls).map((args) => args.map(String).join(" ")).join("\n");
    expect(logged).not.toContain("access_code");
    expect(logged).not.toContain(SYNTHETIC_CODE);
  });
});
