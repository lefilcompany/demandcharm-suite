import { describe, it, expect, vi } from "vitest";
import { RESTRICTED_TOOLS, activeRestrictions, withRestriction, RELEASE_ENV, SUSPEND_ENV, isSuspended } from "./restrictions";

const tool = (name: string) => ({
  name,
  handler: vi.fn(async (..._args: unknown[]): Promise<any> => ({ structuredContent: { success: true } })),
});

describe("trava reversível dos fluxos P0 do MCP", () => {
  it("restringe por padrão as escritas P0 ainda não corrigidas (saíram: delete_demand na MCP-08, update_demand na MCP-10, respond_to_request na MCP-11, create_demand_share_token na MCP-12, delete_attachment na MCP-13, create_demand e assign_demand na MCP-09)", () => {
    expect([...activeRestrictions(undefined)].sort()).toEqual([
      "archive_board",
    ]);
  });

  it("ferramenta restrita responde UNSUPPORTED sem executar o handler", async () => {
    const t = tool("archive_board");
    const out = await withRestriction(t).handler({}, {});
    expect(t.handler).not.toHaveBeenCalled();
    expect(out.isError).toBe(true);
    expect(out.structuredContent.error_code).toBe("UNSUPPORTED");
    expect(out.structuredContent.detail).toContain(RESTRICTED_TOOLS.archive_board.issue);
  });

  it("ferramenta fora da lista continua executando o handler original", async () => {
    const t = tool("list_demands");
    const out = await withRestriction(t).handler({ a: 1 }, {});
    expect(t.handler).toHaveBeenCalledWith({ a: 1 }, {});
    expect(out.structuredContent.success).toBe(true);
  });

  it("liberação é por nome; erro de digitação não libera nada", () => {
    expect(activeRestrictions("assign_demand , archive_board").has("archive_board")).toBe(false);
    expect(activeRestrictions("assign_demand").has("archive_board")).toBe(true);
    expect(activeRestrictions(undefined).has("create_demand")).toBe(false);
    expect(activeRestrictions("delete_atachment").size).toBe(Object.keys(RESTRICTED_TOOLS).length);
    expect(activeRestrictions("all").size).toBe(0);
  });

  it("a liberação pelo ambiente restaura a rota sem alterar código", async () => {
    const t = tool("archive_board");
    vi.stubEnv(RELEASE_ENV, "archive_board");
    try {
      await withRestriction(t).handler({}, {});
      expect(t.handler).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  describe("MCP-14 — suspensão por rota (reversão separada)", () => {
    it("suspende só a rota indicada, sem executar o handler, e devolve ao retirar o nome", async () => {
      const a = tool("update_demand"); const b = tool("delete_demand");
      vi.stubEnv(SUSPEND_ENV, " update_demand ");
      try {
        const out = await withRestriction(a).handler({}, {});
        expect(a.handler).not.toHaveBeenCalled();
        expect(out.structuredContent).toMatchObject({ success: false, error_code: "UNSUPPORTED" });
        expect(out.structuredContent.detail).toContain("update_demand");
        await withRestriction(b).handler({}, {});
        expect(b.handler).toHaveBeenCalledOnce();
      } finally { vi.unstubAllEnvs(); }
      await withRestriction(a).handler({}, {});
      expect(a.handler).toHaveBeenCalledOnce();
    });

    it("a suspensão prevalece sobre a liberação", async () => {
      const t = tool("create_demand");
      vi.stubEnv(RELEASE_ENV, "all"); vi.stubEnv(SUSPEND_ENV, "create_demand");
      try {
        const out = await withRestriction(t).handler({}, {});
        expect(t.handler).not.toHaveBeenCalled();
        expect(out.structuredContent.error_code).toBe("UNSUPPORTED");
      } finally { vi.unstubAllEnvs(); }
    });

    it("nome digitado errado não suspende nada; all suspende tudo", () => {
      expect(isSuspended("update_demand", "update_demnd")).toBe(false);
      expect(isSuspended("update_demand", undefined)).toBe(false);
      expect(isSuspended("update_demand", "")).toBe(false);
      expect(isSuspended("ping", "ALL")).toBe(true);
      expect(isSuspended("delete_demand", "update_demand,delete_demand")).toBe(true);
    });
  });
});
