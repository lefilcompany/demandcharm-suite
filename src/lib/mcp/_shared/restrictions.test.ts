import { describe, it, expect, vi } from "vitest";
import { RESTRICTED_TOOLS, activeRestrictions, withRestriction, RELEASE_ENV } from "./restrictions";

const tool = (name: string) => ({
  name,
  handler: vi.fn(async (..._args: unknown[]): Promise<any> => ({ structuredContent: { success: true } })),
});

describe("trava reversível dos fluxos P0 do MCP", () => {
  it("restringe por padrão as escritas P0 ainda não corrigidas (saíram: delete_demand na MCP-08, update_demand na MCP-10, respond_to_request na MCP-11, create_demand_share_token na MCP-12, delete_attachment na MCP-13)", () => {
    expect([...activeRestrictions(undefined)].sort()).toEqual([
      "archive_board", "assign_demand", "create_demand",
    ]);
  });

  it("ferramenta restrita responde UNSUPPORTED sem executar o handler", async () => {
    const t = tool("create_demand");
    const out = await withRestriction(t).handler({}, {});
    expect(t.handler).not.toHaveBeenCalled();
    expect(out.isError).toBe(true);
    expect(out.structuredContent.error_code).toBe("UNSUPPORTED");
    expect(out.structuredContent.detail).toContain(RESTRICTED_TOOLS.create_demand.issue);
  });

  it("ferramenta fora da lista não é alterada", () => {
    const t = tool("list_demands");
    expect(withRestriction(t)).toBe(t);
  });

  it("liberação é por nome; erro de digitação não libera nada", () => {
    expect(activeRestrictions("assign_demand , archive_board").has("assign_demand")).toBe(false);
    expect(activeRestrictions("assign_demand").has("create_demand")).toBe(true);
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
});
