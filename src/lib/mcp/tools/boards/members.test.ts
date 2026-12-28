import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listBoardMembersTool } from "./index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

const BOARD_ID = "a0c00005-0000-4000-8000-0000000000b1";
const ANA_ID = "10000000-0000-4000-8000-000000000051";
const BRUNO_ID = "10000000-0000-4000-8000-000000000052";
const ANA_MEMBERSHIP_ID = "a0c00005-0000-4000-8000-0000000000a1";
const BRUNO_MEMBERSHIP_ID = "a0c00005-0000-4000-8000-0000000000a2";
const ANA_JOINED_AT = "2026-12-28T10:00:00.000Z";
const BRUNO_JOINED_AT = "2026-12-28T11:30:00.000Z";

const makeCtx = (userId: string) => ({
  isAuthenticated: () => true,
  getUserId: () => userId,
  getToken: () => "token-sintetico",
}) as any;

const ana = {
  id: ANA_MEMBERSHIP_ID,
  board_id: BOARD_ID,
  user_id: ANA_ID,
  role: "admin",
  added_by: null,
  joined_at: ANA_JOINED_AT,
  profiles: {
    id: ANA_ID,
    full_name: "Ana Fictícia",
    avatar_url: null,
    job_title: "Gestora de teste",
    email: "ana.ficticia@example.invalid",
  },
};

const bruno = {
  id: BRUNO_MEMBERSHIP_ID,
  board_id: BOARD_ID,
  user_id: BRUNO_ID,
  role: "executor",
  added_by: ANA_ID,
  joined_at: BRUNO_JOINED_AT,
  profiles: {
    id: BRUNO_ID,
    full_name: "Bruno Fictício",
    avatar_url: "https://example.invalid/bruno.png",
    job_title: "Executor de teste",
    email: "bruno.ficticio@example.invalid",
  },
};

function mockBoardMembersClient(opts: {
  rows?: any[];
  error?: { code: string; message: string } | null;
} = {}) {
  const calls = {
    projection: "",
    boardFilters: [] as string[],
    orders: [] as string[],
  };
  const rows = opts.rows ?? [ana, bruno];

  const from = vi.fn((table: string) => {
    if (table !== "board_members") throw new Error(`Tabela inesperada: ${table}`);
    const eqs: Array<[string, unknown]> = [];
    const query: any = {
      select: vi.fn((projection: string) => { calls.projection = projection; return query; }),
      eq: vi.fn((column: string, value: unknown) => {
        eqs.push([column, value]);
        if (column === "board_id") calls.boardFilters.push(String(value));
        return query;
      }),
      order: vi.fn((column: string) => { calls.orders.push(column); return query; }),
      limit: vi.fn(() => query),
      or: vi.fn(() => query),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        // Simula as duas falhas reais da revisão sem acessar o banco.
        let error = opts.error ?? null;
        if (!error && !calls.projection.includes("board_members_user_id_fkey")) {
          error = { code: "PGRST200", message: "Could not find a relationship between board_members and profiles" };
        } else if (!error && /\badded_at\b/.test(calls.projection)) {
          error = { code: "42703", message: "column board_members.added_at does not exist" };
        }
        const filtered = rows.filter((row) => eqs.every(([column, value]) => row[column] === value));
        return Promise.resolve({ data: error ? null : filtered, error }).then(resolve, reject);
      },
    };
    return query;
  });

  vi.mocked(sb).mockReturnValue({ from } as any);
  return { from, calls };
}

describe("MCP-05 — perfil correto dos membros do quadro", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("quando Ana adiciona Bruno, devolve o perfil de Bruno, joined_at e o papel correto", async () => {
    const client = mockBoardMembersClient();
    const result = await (listBoardMembersTool as any).handler({ board_id: BOARD_ID }, makeCtx(ANA_ID));

    expect(result.isError).not.toBe(true);
    expect(client.calls.projection).toContain("board_members_user_id_fkey");
    expect(client.calls.projection).toContain("joined_at");
    expect(client.calls.projection).not.toMatch(/\badded_at\b/);
    expect(client.calls.boardFilters).toEqual([BOARD_ID]);

    const brunoResult = result.structuredContent.members.find((member: any) => member.user_id === BRUNO_ID);
    expect(brunoResult).toMatchObject({
      id: BRUNO_MEMBERSHIP_ID,
      board_id: BOARD_ID,
      user_id: BRUNO_ID,
      role: "executor",
      added_by: ANA_ID,
      joined_at: BRUNO_JOINED_AT,
    });
    expect(brunoResult.profiles).toEqual({
      id: BRUNO_ID,
      full_name: "Bruno Fictício",
      avatar_url: "https://example.invalid/bruno.png",
      job_title: "Executor de teste",
    });
    expect(brunoResult.profiles.id).not.toBe(ANA_ID);
  });

  it("mantém os campos da relação da interface e o alias público profiles", async () => {
    mockBoardMembersClient();
    const result = await (listBoardMembersTool as any).handler({ board_id: BOARD_ID }, makeCtx(ANA_ID));

    const toolAsInterface = result.structuredContent.members.map((member: any) => ({
      id: member.id,
      board_id: member.board_id,
      user_id: member.user_id,
      role: member.role,
      added_by: member.added_by,
      joined_at: member.joined_at,
      profile: member.profiles,
    }));
    expect(toolAsInterface).toEqual([
      { ...ana, profiles: undefined, profile: { ...ana.profiles, email: undefined } },
      { ...bruno, profiles: undefined, profile: { ...bruno.profiles, email: undefined } },
    ].map(({ profiles: _profiles, ...member }) => member));
  });

  it("quadro vazio devolve lista vazia identificável, sem erro", async () => {
    mockBoardMembersClient({ rows: [] });
    const result = await (listBoardMembersTool as any).handler({ board_id: BOARD_ID }, makeCtx(ANA_ID));

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent.members).toEqual([]);
    expect(result.structuredContent.count).toBe(0);
  });

  it("membro sem perfil visível mantém o vínculo e avisa, sem confundir com quadro vazio", async () => {
    mockBoardMembersClient({ rows: [{ ...bruno, profiles: null }] });
    const result = await (listBoardMembersTool as any).handler({ board_id: BOARD_ID }, makeCtx(ANA_ID));

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent.count).toBe(1);
    expect(result.structuredContent.members[0]).toMatchObject({ user_id: BRUNO_ID, profiles: null });
    expect(result.structuredContent.warnings.join(" ")).toMatch(/perfil visível/i);
  });

  it("falha da consulta devolve erro estruturado, sem lista de membros", async () => {
    mockBoardMembersClient({ error: { code: "42501", message: "permission denied for table board_members" } });
    const result = await (listBoardMembersTool as any).handler({ board_id: BOARD_ID }, makeCtx(ANA_ID));

    expect(result.isError).toBe(true);
    expect(result.structuredContent.error_code).toBe("PERMISSION_DENIED");
    expect(result.structuredContent.members).toBeUndefined();
  });

  it.each(["admin", "moderator", "executor", "requester"])("papel %s não recebe e-mail no objeto nem no JSON", async (role) => {
    mockBoardMembersClient();
    const result = await (listBoardMembersTool as any).handler({ board_id: BOARD_ID }, makeCtx(role === "admin" ? ANA_ID : BRUNO_ID));

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent.members.length).toBe(2);
    expect(result.content[0].text).not.toContain("ana.ficticia@example.invalid");
    expect(result.content[0].text).not.toContain("bruno.ficticio@example.invalid");
    expect(result.content[0].text).not.toContain('"email"');
  });
});
