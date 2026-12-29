import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { NO_KEY_WARNING } from "../../_shared/idempotency";
import { fakeBackend, fakeCtx, USER } from "../../test-support/fake-backend";
import { createBoardTool, getBoardTool, updateBoardTool } from "./index";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/** MCP-22 — leitura, criação e edição de quadros. Dados fictícios; nenhum banco real. */
const TEAM = "a0c00022-0000-4000-8000-0000000000a1";
const BOARD = "a0c00022-0000-4000-8000-0000000000b1";
const V0 = "2026-12-29T10:00:00.000000+00:00", V1 = "2026-12-29T11:00:00.000000+00:00";
type Res = { data: unknown; error: unknown };
type Calls = Array<[string, ...unknown[]]>;
const use = (override: (target: string, single: boolean, calls: Calls) => Res | undefined) => {
  const b = fakeBackend((t, s) => override(t, s, b.calls)); vi.mocked(sb).mockReturnValue(b.client); return b.calls;
};
const run = (tool: any, input: Record<string, unknown>) => tool.handler(input, fakeCtx);
const sc = (r: any) => r.structuredContent;
const board = (over: Record<string, unknown> = {}) => ({ id: BOARD, name: "Quadro fictício", description: "Descrição", team_id: TEAM, created_at: V0, created_by: USER, updated_at: V0, is_default: false, monthly_demand_limit: 0, whatsapp_enabled: false, kanban_cleared_at: null, ...over });
const stage = (i: number, name: string) => ({ id: `a0c00022-0000-4000-8000-00000000010${i}`, board_id: BOARD, status_id: `a0c00022-0000-4000-8000-00000000020${i}`, position: i, is_active: true, adjustment_type: "none", visible_to_roles: null, status: { id: `a0c00022-0000-4000-8000-00000000020${i}`, name, color: "#000000", is_system: true } });
const STAGES = ["Solicitações", "Backlog", "Fazendo", "Aprovação Interna", "Em Ajuste", "Entregue"].map((n, i) => stage(i, n));
const writes = (calls: Calls) => calls.filter(([c]) => /\.(insert|update|upsert|delete)$/.test(c) || (/^rpc:/.test(c) && !/^rpc:(is|can|has)_/.test(c))).map(([c]) => c);

beforeEach(() => vi.clearAllMocks());

describe("MCP-22 — get_board", () => {
  const reads = (b: unknown, role: string | null, demands: unknown[] = []) =>
    use((t, single) => t === "boards" ? { data: b, error: null } : t === "board_members" && single ? { data: role ? { role } : null, error: null } : t === "demands" ? { data: demands, error: null } : undefined);

  it.each([
    ["admin", "board_member", "all"], ["moderator", "board_member", "all"], ["executor", "board_member", "all"],
    ["requester", "board_member", "own_requests"], [null, "team_manager", "outside_board"],
  ])("papel %s no quadro: o detalhe diz por onde a conta enxerga e quais demandas lista", async (role, via, rows) => {
    reads(board(), role as string | null);
    const r = await run(getBoardTool, { board_id: BOARD });
    expect(sc(r).board.id).toBe(BOARD);
    expect(sc(r).access).toEqual({ board_role: role, via, demand_rows: rows });
  });

  it("quadro invisível e sem demandas visíveis: a recusa de quadro inexistente, sem dado nenhum", async () => {
    reads(null, null);
    const r = await run(getBoardTool, { board_id: BOARD });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "NOT_FOUND" });
    expect(sc(r).board_access).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain(TEAM);
  });

  it("quadro invisível com demandas visíveis por projeto: acesso parcial declarado, sem dados do quadro", async () => {
    const calls = reads(null, null, [{ id: BOARD }]);
    const r = await run(getBoardTool, { board_id: BOARD });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "PERMISSION_DENIED", board_access: "partial" });
    expect(sc(r).board).toBeUndefined();
    expect(calls.find(([c]) => c === "demands.select")?.[1]).toBe("id"); // só a existência, com as políticas da conta
  });
});

describe("MCP-22 — create_board", () => {
  const created = { data: { replayed: false, result: { board: { id: BOARD } }, recorded_at: null, expires_at: null }, error: null };
  const backend = (write: Res, opts: { existing?: unknown[]; direct?: Res; stages?: unknown[] } = {}) =>
    use((t, single) => t === "rpc/mcp_idempotent_write" ? write : t === "rpc/create_board_with_services" ? (opts.direct ?? { data: board(), error: null })
      : t === "boards" ? (single ? { data: board(), error: null } : { data: opts.existing ?? [], error: null }) : t === "board_statuses" ? { data: opts.stages ?? STAGES, error: null } : undefined);

  it("cria pela função protegida, que chama a função do aplicativo; nunca insere direto na tabela", async () => {
    const calls = backend(created);
    const r = await run(createBoardTool, { team_id: TEAM, name: "Quadro fictício", description: "Descrição" });
    expect(writes(calls)).toEqual(["rpc:mcp_idempotent_write"]);
    expect(calls.find(([c]) => c === "rpc:mcp_idempotent_write")![1]).toMatchObject({ p_team_id: TEAM, p_operation: "create_board", p_args: { name: "Quadro fictício", description: "Descrição" } });
    expect(sc(r)).toMatchObject({ success: true, operation: "create", effect: "confirmed", already_existed: false, statuses_count: 6 });
    expect(sc(r).statuses.map((s: any) => s.name)).toEqual(STAGES.map((s) => s.status.name));
    expect(sc(r).warnings).toEqual([NO_KEY_WARNING]);
  });

  it("nome já usado na equipe: devolve o quadro existente, sem criar nem alterar", async () => {
    const calls = backend({ data: null, error: { code: "23505", message: "A board with this name already exists" } }, { existing: [{ id: "a0c00022-0000-4000-8000-0000000000b9", name: "Outro" }, { id: BOARD, name: " QUADRO Fictício " }] });
    const r = await run(createBoardTool, { team_id: TEAM, name: "quadro fictício" });
    expect(r.isError).not.toBe(true);
    expect(sc(r)).toMatchObject({ effect: "already_applied", already_existed: true, board: { id: BOARD } });
    expect(writes(calls)).toEqual(["rpc:mcp_idempotent_write"]);
    expect(sc(r).warnings.join(" ")).toMatch(/Já existia/);
  });

  it("nome recusado sem quadro visível com esse nome: a recusa do banco, nunca um sucesso", async () => {
    backend({ data: null, error: { code: "23505", message: "A board with this name already exists" } }, { existing: [] });
    expect(sc(await run(createBoardTool, { team_id: TEAM, name: "Quadro fictício" })).success).toBe(false);
  });

  it("com chave repetida: o primeiro resultado volta, com as etapas atuais", async () => {
    backend({ data: { replayed: true, result: { board: { id: BOARD } }, recorded_at: V0, expires_at: V1 }, error: null });
    const r = await run(createBoardTool, { team_id: TEAM, name: "Quadro fictício", idempotency_key: "mcp22-chave-0001" });
    expect(sc(r)).toMatchObject({ effect: "already_applied", already_existed: false, idempotency: { protected: true, replayed: true }, board: { id: BOARD } });
    expect(sc(r).warnings).toEqual([]);
  });

  const notInstalled = { data: null, error: { code: "22023", message: "VALIDATION: operação sem proteção de idempotência" } };
  it("banco ainda sem a operação protegida, com chave: UNSUPPORTED e nenhuma outra gravação", async () => {
    const calls = backend(notInstalled);
    const r = await run(createBoardTool, { team_id: TEAM, name: "Quadro fictício", idempotency_key: "mcp22-chave-0001" });
    expect(sc(r)).toMatchObject({ domain_code: "UNSUPPORTED", retryable: false });
    expect(writes(calls)).toEqual(["rpc:mcp_idempotent_write"]);
  });

  it("banco ainda sem a operação protegida, sem chave: função do aplicativo, com aviso de que não há fila por nome", async () => {
    const calls = backend(notInstalled);
    const r = await run(createBoardTool, { team_id: TEAM, name: "Quadro fictício" });
    expect(writes(calls)).toEqual(["rpc:mcp_idempotent_write", "rpc:create_board_with_services"]);
    expect(calls.some(([c]) => c === "boards.insert")).toBe(false);
    expect(sc(r)).toMatchObject({ effect: "confirmed", statuses_count: 6 });
    expect(sc(r).warnings).toHaveLength(2);
  });

  it("limite do plano e falta de permissão são erros de negócio, sem leitura posterior de quadro", async () => {
    backend({ data: null, error: { code: "P0001", message: "PLAN_LIMIT_BOARDS: O plano Mini permite até 1 quadro(s)." } });
    expect(sc(await run(createBoardTool, { team_id: TEAM, name: "Quadro" })).domain_code).toBe("PLAN_LIMIT");
    backend({ data: null, error: { code: "42501", message: "Permission denied" } });
    expect(sc(await run(createBoardTool, { team_id: TEAM, name: "Quadro" })).domain_code).toBe("PERMISSION_DENIED");
  });

  it("quadro criado sem etapa legível: resposta marcada como parcial, com aviso", async () => {
    backend(created, { stages: [] });
    const r = await run(createBoardTool, { team_id: TEAM, name: "Quadro fictício" });
    expect(sc(r)).toMatchObject({ partial: true, statuses_count: 0 });
    expect(sc(r).warnings.join(" ")).toMatch(/Nenhuma etapa/);
  });

  it("o nome segue o limite da função do aplicativo (100 caracteres)", () => {
    const schema = z.object((createBoardTool as any).inputSchema).strict();
    expect(schema.safeParse({ team_id: TEAM, name: "x".repeat(100) }).success).toBe(true);
    expect(schema.safeParse({ team_id: TEAM, name: "x".repeat(101) }).success).toBe(false);
  });
});

describe("MCP-22 — update_board", () => {
  /** `current` é a linha lida; `updated` é o que a gravação condicionada devolve; `holds` diz se a versão ainda vale. */
  const backend = (current: unknown, updated: unknown, holds = true) => use((t, single, calls) => {
    if (t !== "boards" || !single) return undefined;
    const mine = calls.slice(calls.map(([c]) => c).lastIndexOf("from:boards"));
    if (mine.some(([c]) => c === "boards.update")) return { data: updated, error: null };
    if (mine.some(([c, col]) => c === "boards.eq" && col === "updated_at")) return { data: holds ? { id: BOARD } : null, error: null };
    return { data: current, error: null };
  });
  const versionFilter = (calls: Calls) => { const i = calls.map(([c]) => c).indexOf("boards.update"); return calls.slice(i).find(([c, col]) => c === "boards.eq" && col === "updated_at")?.[2]; };

  it("a gravação é condicionada à versão informada e a resposta traz a nova versão", async () => {
    const calls = backend(board(), board({ name: "Novo nome", updated_at: V1 }));
    const r = await run(updateBoardTool, { board_id: BOARD, name: "Novo nome", expected_updated_at: V0 });
    expect(versionFilter(calls)).toBe(V0);
    expect(calls.find(([c]) => c === "boards.update")?.[1]).toEqual({ name: "Novo nome" });
    expect(sc(r)).toMatchObject({ success: true, effect: "confirmed", board: { updated_at: V1 } });
    expect(sc(r).warnings).toEqual([]);
  });

  it("edição obsoleta: nenhuma linha afetada e a versão não vale mais → CONFLICT, sem sucesso", async () => {
    backend(board({ updated_at: V1 }), null, false);
    const r = await run(updateBoardTool, { board_id: BOARD, name: "Baseado no antigo", expected_updated_at: V0 });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "CONFLICT", effect: "none", retryable: false });
    expect(sc(r).guidance.join(" ")).toMatch(/get_board/);
  });

  it("nenhuma linha afetada com a versão ainda vigente: recusa de permissão, não conflito", async () => {
    backend(board(), null, true);
    const r = await run(updateBoardTool, { board_id: BOARD, name: "Sem permissão no banco", expected_updated_at: V0 });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "NOT_FOUND", effect: "none" });
  });

  it("sem versão informada: usa a versão lida na própria chamada e avisa", async () => {
    const calls = backend(board({ updated_at: V1 }), board({ name: "Novo nome" }));
    const r = await run(updateBoardTool, { board_id: BOARD, name: "Novo nome" });
    expect(versionFilter(calls)).toBe(V1);
    expect(sc(r).warnings).toHaveLength(1);
  });

  it("valores já vigentes: nada é gravado; descrição vazia limpa o campo, como na tela", async () => {
    let calls = backend(board(), null);
    expect(sc(await run(updateBoardTool, { board_id: BOARD, name: "Quadro fictício", expected_updated_at: V0 }))).toMatchObject({ effect: "already_applied" });
    expect(calls.some(([c]) => c === "boards.update")).toBe(false);
    calls = backend(board(), board({ description: null }));
    await run(updateBoardTool, { board_id: BOARD, description: "  ", expected_updated_at: V0 });
    expect(calls.find(([c]) => c === "boards.update")?.[1]).toEqual({ description: null });
  });

  it("quadro invisível: a mesma recusa de quadro inexistente, sem tentar gravar", async () => {
    const calls = backend(null, null);
    expect(sc(await run(updateBoardTool, { board_id: BOARD, name: "Qualquer" }))).toMatchObject({ success: false, effect: "none" });
    expect(calls.some(([c]) => c === "boards.update")).toBe(false);
  });
});
