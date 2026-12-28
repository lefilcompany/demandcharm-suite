import { describe, it, expect, vi } from "vitest";
import { RESTRICTED_TOOLS, activeRestrictions, withRestriction, RELEASE_ENV } from "./restrictions";

const tool = (name: string) => ({
  name,
  handler: vi.fn(async (..._args: unknown[]): Promise<any> => ({ structuredContent: { success: true } })),
});

describe("trava reversível dos fluxos P0 do MCP", () => {
  it("restringe por padrão as oito escritas P0 apontadas pela revisão", () => {
    expect([...activeRestrictions(undefined)].sort()).toEqual([
      "archive_board", "assign_demand", "create_demand", "create_demand_share_token",
      "delete_attachment", "delete_demand", "respond_to_request", "update_demand",
    ]);
  });

  it("ferramenta restrita responde UNSUPPORTED sem executar o handler", async () => {
    const t = tool("delete_demand");
    const out = await withRestriction(t).handler({}, {});
    expect(t.handler).not.toHaveBeenCalled();
    expect(out.isError).toBe(true);
    expect(out.structuredContent.error_code).toBe("UNSUPPORTED");
    expect(out.structuredContent.detail).toContain(RESTRICTED_TOOLS.delete_demand.issue);
  });

  it("ferramenta fora da lista não é alterada", () => {
    const t = tool("list_demands");
    expect(withRestriction(t)).toBe(t);
  });

  it("liberação é por nome; erro de digitação não libera nada", () => {
    expect(activeRestrictions("delete_demand , update_demand").has("delete_demand")).toBe(false);
    expect(activeRestrictions("delete_demand").has("create_demand")).toBe(true);
    expect(activeRestrictions("delete_demnd").size).toBe(Object.keys(RESTRICTED_TOOLS).length);
    expect(activeRestrictions("all").size).toBe(0);
  });

  it("a liberação pelo ambiente restaura a rota sem alterar código", async () => {
    const t = tool("update_demand");
    vi.stubEnv(RELEASE_ENV, "update_demand");
    try {
      await withRestriction(t).handler({}, {});
      expect(t.handler).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
