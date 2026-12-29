import { describe, expect, it } from "vitest";
import mcp from "./index";
import { CONFIRMED_TOOLS, PERMISSIONS, WRITE_TOOLS } from "./permissions";
import { RESTRICTED_TOOLS } from "./_shared/restrictions";

type Tool = { name: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: Record<string, boolean> };
const tools = (mcp as any).tools as Tool[];
const byName = new Map(tools.map((t) => [t.name, t]));

describe("MCP-20 — mapa de permissões por operação", () => {
  it("toda ferramenta registrada tem um registro, e não há registro sobrando", () => {
    expect(Object.keys(PERMISSIONS).sort()).toEqual(tools.map((t) => t.name).sort());
    expect(tools.length).toBe(102);
  });

  it("são 52 escritas, e cada uma declara as três anotações de forma explícita, iguais às do mapa", () => {
    const writes = tools.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name).sort();
    expect(writes.length).toBe(52);
    expect([...WRITE_TOOLS].sort()).toEqual(writes);
    for (const name of WRITE_TOOLS) {
      const h = PERMISSIONS[name].hints!;
      expect(byName.get(name)!.annotations, name).toEqual({
        readOnlyHint: false, destructiveHint: h.destructive, idempotentHint: h.idempotent, openWorldHint: h.openWorld,
      });
    }
  });

  it("leituras continuam anotadas como leitura e nunca pedem confirmação nem regra de papel de escrita", () => {
    for (const t of tools) {
      const p = PERMISSIONS[t.name];
      if (p.kind === "read") {
        expect(t.annotations?.readOnlyHint, t.name).toBe(true);
        expect(p.confirm, t.name).toBeUndefined();
        expect(p.hints, t.name).toBeUndefined();
      }
    }
  });

  it("tudo o que apaga, arquiva ou retira está anotado como destrutivo; criação pura não", () => {
    for (const name of WRITE_TOOLS) {
      if (/^(delete|archive|remove|revoke)_/.test(name)) expect(PERMISSIONS[name].hints!.destructive, name).toBe(true);
      if (/^create_/.test(name)) expect(PERMISSIONS[name].hints!.destructive, name).toBe(false);
      // criação nunca é anunciada como repetível sem novo efeito
      if (/^create_/.test(name)) expect(PERMISSIONS[name].hints!.idempotent, name).toBe(false);
    }
  });

  it("o que alcança fora do SoMA+ está anotado: link público, envio de arquivo e resposta a solicitação", () => {
    const open = WRITE_TOOLS.filter((n) => PERMISSIONS[n].hints!.openWorld).sort();
    expect(open).toEqual(["create_demand_share_token", "request_attachment_upload", "respond_to_request"]);
  });

  it("as ações sensíveis são exatamente as exclusões, os arquivamentos, o link público e a participação no quadro", () => {
    expect([...CONFIRMED_TOOLS].sort()).toEqual([
      "add_board_member", "archive_demand", "archive_note", "create_demand_share_token",
      "delete_attachment", "delete_comment", "delete_demand", "delete_recurring", "delete_subtask", "delete_template",
      "post_comment", // MCP-30: destino, audiência e texto são confirmados pela pessoa
      "remove_board_member", "update_board_member_role",
    ]);
    // toda exclusão do catálogo que grava pede confirmação
    for (const name of WRITE_TOOLS) if (/^delete_/.test(name)) expect(PERMISSIONS[name].confirm, name).toBe(true);
    for (const t of tools) {
      const sensitive = PERMISSIONS[t.name].confirm === true;
      expect("confirmation_token" in (t.inputSchema ?? {}), t.name).toBe(sensitive);
      expect(/CONFIRMATION_REQUIRED/.test(t.description ?? ""), t.name).toBe(sensitive);
    }
  });

  it("toda ação sensível e toda regra de papel sabem como achar o alvo; cada escrita diz o que decide no banco", () => {
    for (const [name, p] of Object.entries(PERMISSIONS)) {
      if (p.confirm) expect(p.locate, name).toBeDefined();
      if (!["identity", "handler"].includes(p.mcp)) expect(p.locate, name).toBeDefined();
      expect(p.db.length, name).toBeGreaterThan(5);
      expect(p.roles.length, name).toBeGreaterThan(5);
    }
  });

  it("as rotas da trava continuam no mapa com a mesma regra (a trava responde antes)", () => {
    for (const name of Object.keys(RESTRICTED_TOOLS)) expect(PERMISSIONS[name], name).toBeDefined();
  });
});
