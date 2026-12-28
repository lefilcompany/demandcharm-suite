import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listBoardStatusesTool } from "./index";
import { sb } from "../../_shared/supabase";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

const USER_EXECUTOR = "10000000-0000-4000-8000-000000000011";
const USER_REQUESTER = "10000000-0000-4000-8000-000000000012";
const BOARD_ID = "a0c00004-0000-4000-8000-0000000000b1";

const makeCtx = (userId: string) => ({
  isAuthenticated: () => true,
  getUserId: () => userId,
  getToken: () => "token-sintetico",
}) as any;

const LINK_A = "a0c00004-0000-4000-8000-000000000101";
const STATUS_A = "a0c00004-0000-4000-8000-000000000201";
const LINK_B = "a0c00004-0000-4000-8000-000000000102";
const STATUS_B = "a0c00004-0000-4000-8000-000000000202";
const LINK_C = "a0c00004-0000-4000-8000-000000000103";
const STATUS_C = "a0c00004-0000-4000-8000-000000000203";
const LINK_INACTIVE = "a0c00004-0000-4000-8000-000000000104";
const STATUS_INACTIVE = "a0c00004-0000-4000-8000-000000000204";
const LINK_INACCESSIBLE = "a0c00004-0000-4000-8000-000000000105";
const STATUS_INACCESSIBLE = "a0c00004-0000-4000-8000-000000000205";

const syntheticRows = [
  {
    id: LINK_B,
    board_id: BOARD_ID,
    status_id: STATUS_B,
    position: 2,
    is_active: true,
    adjustment_type: "internal",
    visible_to_roles: ["admin", "moderator", "executor"],
    status: { id: STATUS_B, name: "Aprovação Interna", color: "#3B82F6", is_system: true },
  },
  {
    id: LINK_A,
    board_id: BOARD_ID,
    status_id: STATUS_A,
    position: 1,
    is_active: true,
    adjustment_type: "none",
    visible_to_roles: null,
    status: { id: STATUS_A, name: "A Iniciar", color: "#6B7280", is_system: true },
  },
  {
    id: LINK_C,
    board_id: BOARD_ID,
    status_id: STATUS_C,
    position: 2,
    is_active: true,
    adjustment_type: "none",
    visible_to_roles: ["admin"],
    status: { id: STATUS_C, name: "Revisão Admin", color: "#F59E0B", is_system: false },
  },
  {
    id: LINK_INACTIVE,
    board_id: BOARD_ID,
    status_id: STATUS_INACTIVE,
    position: 3,
    is_active: false,
    adjustment_type: "none",
    visible_to_roles: null,
    status: { id: STATUS_INACTIVE, name: "Etapa Desativada", color: "#9CA3AF", is_system: false },
  },
  {
    id: LINK_INACCESSIBLE,
    board_id: BOARD_ID,
    status_id: STATUS_INACCESSIBLE,
    position: 4,
    is_active: true,
    adjustment_type: "none",
    visible_to_roles: null,
    status: null,
  },
];

/** Simula o filtro da interface em useBoardStatuses.ts / useKanbanColumns. */
function expectedUiStatusIds(rows: typeof syntheticRows, role: string | null) {
  return rows
    .filter((r) => r.is_active && r.status !== null)
    .filter((r) => !role || !r.visible_to_roles || r.visible_to_roles.length === 0 || r.visible_to_roles.includes(role))
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map((r) => r.status!.id);
}

function mockBoardStatusesClient(opts: {
  rows: any[];
  role: string | null;
  roleError?: { code: string; message: string } | null;
}) {
  const calls = {
    boardStatusesSelect: "" as string,
    eqFilters: [] as Array<[string, unknown]>,
    orders: [] as string[],
  };

  const from = vi.fn((table: string) => {
    if (table === "board_statuses") {
      const eqs: Array<[string, unknown]> = [];
      const query: any = {
        select: vi.fn((projection: string) => { calls.boardStatusesSelect = projection; return query; }),
        eq: vi.fn((col: string, val: unknown) => {
          eqs.push([col, val]);
          calls.eqFilters.push([col, val]);
          return query;
        }),
        order: vi.fn((col: string) => { calls.orders.push(col); return query; }),
        then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
          // Simula banco real: se pedir name/color direto em board_statuses sem demand_statuses, falha 42703.
          if (!calls.boardStatusesSelect.includes("demand_statuses")) {
            return Promise.resolve({
              data: null,
              error: { code: "42703", message: "column board_statuses.name does not exist" },
            }).then(resolve, reject);
          }
          let filtered = [...opts.rows];
          for (const [col, val] of eqs) {
            filtered = filtered.filter((r) => r[col] === val);
          }
          return Promise.resolve({ data: filtered, error: null }).then(resolve, reject);
        },
      };
      return query;
    }

    if (table === "board_members") {
      const query: any = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        maybeSingle: vi.fn(() =>
          Promise.resolve(
            opts.roleError
              ? { data: null, error: opts.roleError }
              : { data: opts.role ? { role: opts.role } : null, error: null },
          ),
        ),
      };
      return query;
    }

    throw new Error(`Tabela inesperada no teste: ${table}`);
  });

  vi.mocked(sb).mockReturnValue({ from } as any);
  return { from, calls };
}

describe("MCP-04 — etapas válidas de cada quadro", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("distingue ID do vínculo e status_id da etapa, lê nome/cor de demand_statuses e ordena por posição e ID", async () => {
    const client = mockBoardStatusesClient({ rows: syntheticRows, role: "admin" });
    const result = await (listBoardStatusesTool as any).handler({ board_id: BOARD_ID }, makeCtx(USER_EXECUTOR));

    expect(result.isError).not.toBe(true);
    expect(client.calls.boardStatusesSelect).toContain("demand_statuses");
    expect(client.calls.eqFilters).toContainEqual(["board_id", BOARD_ID]);
    expect(client.calls.eqFilters).toContainEqual(["is_active", true]);
    expect(client.calls.orders).toEqual(["position", "id"]);

    const statuses = result.structuredContent.statuses;
    expect(statuses.map((s: any) => s.status_id)).toEqual([STATUS_A, STATUS_B, STATUS_C]);
    expect(statuses[0]).toMatchObject({
      id: LINK_A,
      board_status_id: LINK_A,
      status_id: STATUS_A,
      board_id: BOARD_ID,
      name: "A Iniciar",
      color: "#6B7280",
      position: 1,
    });
    expect(statuses[0].id).not.toBe(statuses[0].status_id);
    expect(statuses.some((s: any) => s.status_id === STATUS_INACTIVE)).toBe(false);
    expect(statuses.some((s: any) => s.status_id === STATUS_INACCESSIBLE)).toBe(false);
  });

  it("alinha etapas visíveis com a interface para dois papéis distintos (executor e requester)", async () => {
    mockBoardStatusesClient({ rows: syntheticRows, role: "executor" });
    const execResult = await (listBoardStatusesTool as any).handler({ board_id: BOARD_ID }, makeCtx(USER_EXECUTOR));
    expect(execResult.isError).not.toBe(true);
    expect(execResult.structuredContent.statuses.map((s: any) => s.status_id)).toEqual(
      expectedUiStatusIds(syntheticRows, "executor"),
    );
    expect(execResult.structuredContent.statuses.map((s: any) => s.name)).toEqual(["A Iniciar", "Aprovação Interna"]);

    mockBoardStatusesClient({ rows: syntheticRows, role: "requester" });
    const reqResult = await (listBoardStatusesTool as any).handler({ board_id: BOARD_ID }, makeCtx(USER_REQUESTER));
    expect(reqResult.isError).not.toBe(true);
    expect(reqResult.structuredContent.statuses.map((s: any) => s.status_id)).toEqual(
      expectedUiStatusIds(syntheticRows, "requester"),
    );
    expect(reqResult.structuredContent.statuses.map((s: any) => s.name)).toEqual(["A Iniciar"]);
  });

  it("devolve lista vazia identificável quando o quadro não possui etapa válida", async () => {
    const onlyInvalid = syntheticRows.filter((r) => !r.is_active || r.status === null);
    mockBoardStatusesClient({ rows: onlyInvalid, role: "executor" });
    const result = await (listBoardStatusesTool as any).handler({ board_id: BOARD_ID }, makeCtx(USER_EXECUTOR));

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent.statuses).toEqual([]);
    expect(result.structuredContent.count).toBe(0);
    expect(result.structuredContent.warnings.join(" ")).toMatch(/nenhuma etapa/i);
  });

  it("propaga erro ao ler o papel do usuário no quadro para não vazar etapas restritas", async () => {
    mockBoardStatusesClient({
      rows: syntheticRows,
      role: null,
      roleError: { code: "42501", message: "permission denied for table board_members" },
    });
    const result = await (listBoardStatusesTool as any).handler({ board_id: BOARD_ID }, makeCtx(USER_REQUESTER));

    expect(result.isError).toBe(true);
    expect(result.structuredContent.error_code).toBe("PERMISSION_DENIED");
  });
});