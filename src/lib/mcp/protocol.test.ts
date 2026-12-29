/**
 * MCP-16 — as três camadas, com cliente e servidor MCP reais em memória.
 *
 * O servidor é montado como o SDK da Lovable monta em produção (McpServer.registerTool com os
 * esquemas de entrada e de saída, e o resultado do handler repassado sem alteração). O cliente é
 * o do protocolo: lista as ferramentas, guarda os esquemas de saída e confere o conteúdo
 * estruturado de cada resposta. A autenticação OAuth fica fora deste teste (contexto fictício).
 */
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import mcp from "./index";
import { ERROR_SHAPE } from "./contracts";
import { sb } from "./_shared/supabase";
import { fakeBackend, fakeCtx, ID, sampleArgs } from "./test-support/fake-backend";

vi.mock("./_shared/supabase", () => ({ sb: vi.fn() }));

const errorSchema = z.object(ERROR_SHAPE).passthrough();
const tools = (mcp as any).tools as Array<any>;
const samples: Record<string, unknown> = {};
let client: Client;

beforeAll(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const server = new McpServer({ name: (mcp as any).name, version: (mcp as any).version, title: (mcp as any).title });
  for (const tool of tools) {
    server.registerTool(tool.name, {
      title: tool.title, description: tool.description, inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema, annotations: tool.annotations,
    }, async (args: any) => {
      const r = await tool.handler(tool.inputSchema ? args ?? {} : {}, fakeCtx);
      return { content: r.content ?? [], structuredContent: r.structuredContent, isError: r.isError };
    });
  }
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "cliente-de-teste", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
}, 60_000);

afterAll(async () => {
  if (process.env.MCP16_SAMPLES) writeFileSync(process.env.MCP16_SAMPLES, JSON.stringify(samples, null, 1));
  await client?.close();
});

describe("MCP-16 — handler, JSON-RPC e cliente", () => {
  it("tools/list publica o esquema de saída das 102 ferramentas, fechado no primeiro nível", async () => {
    const listed = await client.listTools();
    expect(listed.tools.length).toBe(102);
    const missing = listed.tools.filter((t) => !t.outputSchema || t.outputSchema.type !== "object").map((t) => t.name);
    expect(missing).toEqual([]);
    for (const t of listed.tools) {
      expect((t.outputSchema as any).additionalProperties, t.name).toBe(false);
      expect((t.outputSchema as any).required, t.name).toEqual(["source", "generated_at", "partial"]);
      expect(Object.keys((t.outputSchema as any).properties), t.name).toEqual(expect.arrayContaining(["meta", "domain_code", "request_id", "retryable", "guidance"]));
    }
    samples.catalogo = { ferramentas: listed.tools.length, com_esquema_de_saida: listed.tools.length - missing.length, exemplo: listed.tools.find((t) => t.name === "list_boards")!.outputSchema };
  });

  it("sucesso: o cliente confere o conteúdo estruturado com o esquema publicado", async () => {
    vi.mocked(sb).mockReturnValue(fakeBackend().client);
    // listTools acima guardou os esquemas: o cliente recusa a resposta se ela não bater.
    const out: any = await client.callTool({ name: "list_boards", arguments: { team_id: ID } });
    expect(out.isError).toBeFalsy();
    expect(out.structuredContent).toMatchObject({ source: "soma", count: 1, partial: false });
    expect(out.structuredContent.meta.request_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(out.content[0].text)).toEqual(out.structuredContent);
    samples.sucesso = { handler_e_jsonrpc: { content: "[texto = JSON do conteúdo estruturado]", structuredContent: { ...out.structuredContent, boards: `[${out.structuredContent.boards.length} registro(s) fictício(s)]` } } };
  });

  it("erro de negócio atravessa o protocolo inteiro, sem virar erro de protocolo", async () => {
    vi.mocked(sb).mockReturnValue(fakeBackend(() => ({ data: null, error: { code: "42703", message: 'column "x" of relation "boards" does not exist' } })).client);
    const out: any = await client.callTool({ name: "list_boards", arguments: { team_id: ID } });
    expect(out.isError).toBe(true);
    const e = errorSchema.parse(out.structuredContent);
    expect(e).toMatchObject({ domain_code: "DB_ERROR", error_code: "DB_ERROR", retryable: false });
    expect(out.content[0].text).toMatch(/^DB_ERROR: /);
    expect(JSON.stringify(out)).not.toMatch(/relation|column/);
    samples.erro_de_negocio = { isError: out.isError, content: out.content, structuredContent: out.structuredContent };
  });

  it("erro de negócio de validação da ferramenta tem domain_code VALIDATION", async () => {
    vi.mocked(sb).mockReturnValue(fakeBackend().client);
    const out: any = await client.callTool({ name: "get_operational_snapshot", arguments: {} });
    expect(errorSchema.parse(out.structuredContent)).toMatchObject({ domain_code: "VALIDATION", retryable: false });
  });

  it("erro de protocolo: argumento fora do esquema de entrada não chega ao handler e não tem domain_code", async () => {
    const backend = fakeBackend(); vi.mocked(sb).mockReturnValue(backend.client);
    const out: any = await client.callTool({ name: "list_boards", arguments: { team_id: "nao-e-uuid" } });
    expect(out.isError).toBe(true);
    expect(out.structuredContent).toBeUndefined();
    expect(out.content[0].text).toMatch(/-32602|Input validation error/);
    expect(backend.calls.length).toBe(0);
    samples.erro_de_protocolo_argumento = { isError: out.isError, content: out.content, structuredContent: "(ausente)" };
  });

  it("erro de protocolo: ferramenta inexistente", async () => {
    const out: any = await client.callTool({ name: "ferramenta_que_nao_existe", arguments: {} }).catch((e) => ({ thrown: String(e.message) }));
    const text = out.thrown ?? out.content?.[0]?.text ?? "";
    expect(text).toMatch(/not found/i);
    expect(out.structuredContent).toBeUndefined();
    samples.erro_de_protocolo_ferramenta = out.thrown ? { jsonrpc_error: out.thrown } : { isError: out.isError, content: out.content };
  });

  it("as 102 ferramentas pelo cliente real: sucesso e falha do banco passam pela conferência do cliente", async () => {
    const thrown: string[] = [];
    for (const [label, backend] of [["sucesso", () => fakeBackend()], ["falha", () => fakeBackend(() => ({ data: null, error: { code: "XX000", message: "falha simulada" } }))]] as const) {
      for (const tool of tools) {
        vi.mocked(sb).mockReturnValue(backend().client);
        try {
          const out: any = await client.callTool({ name: tool.name, arguments: sampleArgs(tool.inputSchema) });
          if (out.isError && out.structuredContent) errorSchema.parse(out.structuredContent);
        } catch (e: any) { thrown.push(`${label} ${tool.name}: ${String(e.message).slice(0, 120)}`); }
      }
    }
    // o cliente lança -32602 quando o conteúdo estruturado não bate com o esquema publicado
    expect(thrown).toEqual([]);
  }, 60_000);

  it("ferramenta suspensa responde UNSUPPORTED com o contrato de erro", async () => {
    process.env.SOMA_MCP_SUSPENDED_TOOLS = "list_boards";
    try {
      const out: any = await client.callTool({ name: "list_boards", arguments: { team_id: ID } });
      expect(errorSchema.parse(out.structuredContent)).toMatchObject({ domain_code: "UNSUPPORTED", retryable: false });
    } finally { delete process.env.SOMA_MCP_SUSPENDED_TOOLS; }
  });
});

describe("MCP-17 — paginação pelo cliente real", () => {
  const PAGED = ["list_team_members", "list_team_positions", "list_boards", "list_board_members", "list_board_services", "list_demands", "search_demands",
    "list_subtasks", "list_comments", "list_attachments", "list_time_entries", "list_services", "list_notes", "list_projects", "list_clients", "list_demand_requests",
    "list_templates", "list_recurring_demands", "list_notifications", "list_demand_share_tokens", "overdue_demands", "due_soon_demands"];
  const UNPAGED = ["list_my_teams", "list_board_statuses", "risk_of_delay"];

  it("o catálogo (tools/list) pagina pelo protocolo e não usa o cursor das listas de negócio", async () => {
    const listed: any = await client.listTools();
    expect(listed.tools.length).toBe(102);
    expect(listed.nextCursor).toBeUndefined();
    for (const k of ["has_more", "next_cursor", "returned_count", "count"]) expect(k in listed).toBe(false);
    // um cursor de lista de negócio não tem efeito sobre o catálogo: ele continua completo
    vi.mocked(sb).mockReturnValue(fakeBackend(() => ({ data: [fakeRowsPage(0), fakeRowsPage(1)], error: null })).client);
    const page: any = await client.callTool({ name: "list_demands", arguments: { board_id: ID, limit: 1 } });
    const business = page.structuredContent.next_cursor;
    expect(typeof business).toBe("string");
    const again: any = await client.listTools({ cursor: business });
    expect(again.tools.map((t: any) => t.name)).toEqual(listed.tools.map((t: any) => t.name));
    expect(again.nextCursor).toBeUndefined();
  });

  it("toda lista de negócio publica limit e cursor na entrada e os campos de página na saída; as exceções ficam como estavam", async () => {
    const listed = await client.listTools();
    const byName = new Map(listed.tools.map((t) => [t.name, t]));
    for (const name of PAGED) {
      const t = byName.get(name)!;
      expect(Object.keys((t.inputSchema as any).properties), name).toEqual(expect.arrayContaining(["limit", "cursor"]));
      expect((t.inputSchema as any).required ?? [], name).not.toEqual(expect.arrayContaining(["limit"]));
      expect((t.inputSchema as any).required ?? [], name).not.toEqual(expect.arrayContaining(["cursor"]));
      expect(Object.keys((t.outputSchema as any).properties), name).toEqual(expect.arrayContaining(["count", "returned_count", "limit", "has_more", "next_cursor", "total_count"]));
    }
    for (const name of UNPAGED) {
      const t = byName.get(name)!;
      expect(Object.keys((t.inputSchema as any).properties ?? {}), name).not.toContain("cursor");
      expect(Object.keys((t.outputSchema as any).properties), name).not.toContain("next_cursor");
    }
    const lists = listed.tools.filter((t) => /^(list_|search_)/.test(t.name) || /_demands$/.test(t.name) && /overdue|due_soon/.test(t.name)).map((t) => t.name);
    expect(lists.filter((n) => !PAGED.includes(n) && !UNPAGED.includes(n) && n !== "list_capabilities")).toEqual([]);
  });

  it("cliente anterior (só os argumentos antigos) passa pela conferência do cliente e ainda recebe a lista e `count`", async () => {
    vi.mocked(sb).mockReturnValue(fakeBackend().client);
    const out: any = await client.callTool({ name: "list_demands", arguments: { board_id: ID, limit: 50 } });
    expect(out.isError).toBeFalsy();
    expect(out.structuredContent).toMatchObject({ count: 1, returned_count: 1, has_more: false, next_cursor: null, limit: 50, partial: false });
    expect(out.structuredContent.demands.length).toBe(1);
    expect("total_count" in out.structuredContent).toBe(false);
  });

  it("cursor recusado é erro de negócio (VALIDATION), não erro de protocolo, e nada é lido", async () => {
    const backend = fakeBackend(); vi.mocked(sb).mockReturnValue(backend.client);
    const out: any = await client.callTool({ name: "list_demands", arguments: { board_id: ID, cursor: "cursor-de-outra-consulta" } });
    expect(errorSchema.parse(out.structuredContent)).toMatchObject({ domain_code: "VALIDATION", retryable: false });
    expect(backend.calls.length).toBe(0);
  });
});

function fakeRowsPage(i: number) {
  return { id: `a0c00002-0000-4000-8000-00000000000${i}`, title: "Demanda fictícia", created_at: `2099-01-0${i + 1}T10:00:00+00:00`, board_id: ID, archived: false };
}
