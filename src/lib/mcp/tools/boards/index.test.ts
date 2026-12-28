import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveBoardTool, listBoardsTool } from "./index";
import { sb } from "../../_shared/supabase";
import { RELEASE_ENV, withRestriction } from "../../_shared/restrictions";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

const USER_ID = "10000000-0000-4000-8000-000000000001";
const TEAM_ID = "a0c00003-0000-4000-8000-0000000000a1";
const BOARD_ID = "a0c00003-0000-4000-8000-0000000000b1";
const OTHER_BOARD_ID = "a0c00003-0000-4000-8000-0000000000b2";
const ctx = {
  isAuthenticated: () => true,
  getUserId: () => USER_ID,
  getToken: () => "token-sintetico",
} as any;

const permittedBoard = {
  id: BOARD_ID,
  name: "MCP TESTE QUADRO A",
  description: "Quadro fictício permitido",
  team_id: TEAM_ID,
  created_at: "2026-12-28T10:00:00.000Z",
  created_by: USER_ID,
  updated_at: "2026-12-28T10:00:00.000Z",
  is_default: false,
  monthly_demand_limit: 50,
};

function mockBoardsClient(rows: any[]) {
  const calls = {
    selects: [] as string[],
    teamFilters: [] as string[],
    archivedFilters: 0,
    updates: 0,
  };
  const from = vi.fn(() => {
    const query: any = {
      select: vi.fn((projection: string) => { calls.selects.push(projection); return query; }),
      eq: vi.fn((column: string, value: string) => {
        if (column === "team_id") calls.teamFilters.push(value);
        return query;
      }),
      order: vi.fn(() => query),
      limit: vi.fn(() => query),
      or: vi.fn(() => query),
      is: vi.fn((column: string) => {
        if (column === "archived_at") calls.archivedFilters++;
        return query;
      }),
      update: vi.fn(() => { calls.updates++; return query; }),
      maybeSingle: vi.fn(() => Promise.resolve({ data: rows[0] ?? null, error: null })),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve, reject),
    };
    return query;
  });
  vi.mocked(sb).mockReturnValue({ from } as any);
  return { from, calls };
}

function expectUsefulWarning(result: any) {
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent.warnings.join(" ")).toMatch(/não possui arquivamento de quadros/i);
}

describe("MCP-03 — descoberta de quadros sem coluna de arquivamento", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("include_archived=false responde os quadros permitidos sem consultar archived_at", async () => {
    const client = mockBoardsClient([permittedBoard]);
    const result = await (listBoardsTool as any).handler({ team_id: TEAM_ID, include_archived: false }, ctx);

    expect(result.structuredContent.boards.map((board: any) => board.id)).toEqual([BOARD_ID]);
    expect(result.structuredContent.boards.some((board: any) => board.id === OTHER_BOARD_ID)).toBe(false);
    expect(client.calls.teamFilters).toEqual([TEAM_ID]);
    expect(client.calls.archivedFilters).toBe(0);
    expect(client.calls.selects[0]).not.toContain("archived_at");
    expect(client.calls.selects[0]).toContain("is_default");
    expect(client.calls.selects[0]).toContain("monthly_demand_limit");
    expectUsefulWarning(result);
  });

  it("include_archived=true mantém a mesma leitura útil e explica que não há arquivamento", async () => {
    const client = mockBoardsClient([permittedBoard]);
    const result = await (listBoardsTool as any).handler({ team_id: TEAM_ID, include_archived: true }, ctx);

    expect(result.structuredContent.boards.map((board: any) => board.id)).toEqual([BOARD_ID]);
    expect(client.calls.archivedFilters).toBe(0);
    expect(client.calls.selects[0]).not.toContain("archived_at");
    expectUsefulWarning(result);
  });

  it("uma equipe sem quadros responde lista vazia, sem erro de coluna", async () => {
    const client = mockBoardsClient([]);
    const result = await (listBoardsTool as any).handler({ team_id: TEAM_ID }, ctx);

    expect(result.structuredContent.boards).toEqual([]);
    expect(result.structuredContent.count).toBe(0);
    expect(client.calls.archivedFilters).toBe(0);
    expectUsefulWarning(result);
  });

  it("archive_board responde UNSUPPORTED sem modificar dados, mesmo se a trava for liberada", async () => {
    const client = mockBoardsClient([permittedBoard]);
    vi.stubEnv(RELEASE_ENV, "all");
    const result = await (withRestriction(archiveBoardTool) as any).handler({ board_id: BOARD_ID }, ctx);

    expect(result.isError).toBe(true);
    expect(result.structuredContent.error_code).toBe("UNSUPPORTED");
    expect(result.structuredContent.detail).toMatch(/não possui arquivamento de quadros/i);
    expect(client.from).not.toHaveBeenCalled();
    expect(client.calls.updates).toBe(0);
  });
});
