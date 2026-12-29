import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import mcp from "./index";
import { ENVELOPE_SHAPE, ERROR_KEYS, ERROR_SHAPE, OUTPUT_CONTRACTS } from "./contracts";
import { sb } from "./_shared/supabase";
import { callConfirmed, fakeBackend, fakeRow, fakeCtx, ID, sampleArgs } from "./test-support/fake-backend";

vi.mock("./_shared/supabase", () => ({ sb: vi.fn() }));

type Inventory = Record<string, { family: string; file: string; successes: Array<{ fn: string; line: number; keys: string[] }>; open: number[]; raw: number[] }>;
const ENVELOPE = Object.keys(ENVELOPE_SHAPE);
const tools = (mcp as any).tools as Array<{ name: string; inputSchema?: Record<string, any>; outputSchema?: Record<string, any>; handler: (a: any, c: any) => Promise<any> }>;
let inventory: Inventory;

beforeAll(() => {
  // Leitura das fontes pelo compilador: chaves de toda resposta de sucesso de cada ferramenta.
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mcp16-")), "saida.json");
  execFileSync("node", ["e2e/mcp/contrato-saida.mjs", `--json=${file}`], { encoding: "utf8" });
  inventory = JSON.parse(readFileSync(file, "utf8"));
  vi.spyOn(console, "error").mockImplementation(() => {});
}, 120_000);

describe("MCP-16 — cobertura dos contratos de saída", () => {
  it("toda ferramenta registrada publica um esquema de saída, e não há contrato sobrando", () => {
    expect(tools.length).toBe(102);
    expect(tools.filter((t) => !t.outputSchema).map((t) => t.name)).toEqual([]);
    expect(Object.keys(OUTPUT_CONTRACTS).sort()).toEqual(tools.map((t) => t.name).sort());
    for (const t of tools) for (const k of [...ENVELOPE, ...ERROR_KEYS, ...Object.keys(OUTPUT_CONTRACTS[t.name].shape)]) expect(Object.keys(t.outputSchema!), `${t.name}.${k}`).toContain(k);
  });

  it("nenhuma resposta sai fora do envelope ou com chaves que não dá para enumerar", () => {
    const loose = Object.entries(inventory).filter(([, t]) => t.open.length || t.raw.length).map(([n]) => n);
    expect(loose).toEqual([]);
  });

  it("as chaves que os handlers devolvem são exatamente as declaradas no contrato", () => {
    const problems: string[] = [];
    for (const [name, t] of Object.entries(inventory)) {
      const contract = OUTPUT_CONTRACTS[name];
      const declared = Object.keys(contract.shape).filter((k) => !ENVELOPE.includes(k));
      const emitted = new Set(t.successes.flatMap((s) => s.keys));
      for (const k of emitted) if (!declared.includes(k) && !ENVELOPE.includes(k)) problems.push(`${name}: devolve "${k}" sem declarar`);
      for (const k of declared) if (!emitted.has(k)) problems.push(`${name}: declara "${k}" e nunca devolve`);
      // chave obrigatória precisa estar em toda resposta de sucesso da ferramenta
      const required = declared.filter((k) => !contract.shape[k].isOptional());
      for (const s of t.successes) for (const k of required) if (!s.keys.includes(k)) problems.push(`${name}: "${k}" é obrigatória e falta na resposta da linha ${s.line}`);
      if (!!contract.neverSucceeds !== (t.successes.length === 0)) problems.push(`${name}: "indisponível" não confere com as respostas de sucesso (${t.successes.length})`);
    }
    expect(problems).toEqual([]);
  });

  it("relatório de cobertura por família", () => {
    const fam: Record<string, { tools: number; responses: number }> = {};
    const lines: string[] = [];
    for (const t of tools) {
      const c = OUTPUT_CONTRACTS[t.name]; const inv = inventory[t.name];
      (fam[c.family] ??= { tools: 0, responses: 0 }).tools++;
      fam[c.family].responses += inv.successes.length;
      const keys = Object.keys(c.shape).filter((k) => !ENVELOPE.includes(k));
      lines.push(`| ${t.name} | ${c.family} | ${keys.join(", ") || "—"} | ${inv.successes.length} |`);
    }
    const total = Object.values(fam).reduce((n, f) => n + f.tools, 0);
    expect(total).toBe(102);
    if (process.env.MCP16_REPORT) {
      const head = ["| Família | Ferramentas com contrato | Respostas de sucesso conferidas nas fontes |", "|---|---|---|",
        ...Object.entries(fam).sort().map(([f, v]) => `| ${f} | ${v.tools} | ${v.responses} |`),
        `| **Total** | **${total} de ${tools.length}** | **${Object.values(fam).reduce((n, f) => n + f.responses, 0)}** |`, "",
        "| Ferramenta | Família | Chaves próprias (além do envelope) | Respostas de sucesso |", "|---|---|---|---|", ...lines];
      writeFileSync(process.env.MCP16_REPORT, head.join("\n") + "\n");
    }
  });
});

const OTHER_DEMAND = "22222222-2222-4222-8222-222222222222";

describe("MCP-16 — handlers reais atrás do contrato (banco fictício)", () => {
  const errorSchema = z.object(ERROR_SHAPE).passthrough();
  /** Argumentos próprios para as ferramentas cuja regra exige mais do que os campos obrigatórios. */
  const ARGS: Record<string, Record<string, unknown>> = {
    update_profile: { full_name: "Pessoa Fictícia" },
    update_board: { board_id: ID, name: "Quadro fictício" },
    update_demand: { demand_id: ID, title: "Novo título fictício" },
    delete_demand: { demand_id: ID, confirm: true, confirm_title: "Demanda fictícia" },
    log_time_entry: { demand_id: ID, started_at: "2099-03-02T10:00:00.000Z", ended_at: "2099-03-02T11:00:00.000Z" },
    update_note: { note_id: ID, title: "Nota fictícia" },
    respond_to_request: { request_id: ID, action: "reject", reason: "Motivo fictício" },
    update_template: { template_id: ID, name: "Modelo fictício" },
    update_recurring_demand: { recurring_id: ID, title: "Recorrência fictícia" },
    create_demand_share_token: { demand_id: ID, confirm_public_access: true, expires_in: "7d" },
    get_operational_snapshot: { board_id: ID },
    add_dependency: { demand_id: ID, depends_on_demand_id: OTHER_DEMAND },
  };
  const argsFor = (tool: (typeof tools)[number]) => ARGS[tool.name] ?? sampleArgs(tool.inputSchema);

  it("toda resposta, de qualquer ferramenta, é um sucesso dentro do contrato ou um erro de negócio completo", async () => {
    const reached: string[] = []; const refused: Record<string, string> = {}; const violations: string[] = [];
    process.env.SOMA_MCP_RELEASED_TOOLS = "all";
    process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres";
    try {
      for (const tool of tools) {
        // create_demand_share_token só emite se a demanda ainda não tiver link ativo
        const noActiveLink = (target: string, single: boolean) => target === "demand_share_tokens" && !single ? { data: [], error: null } : undefined;
        // join_team_with_code: a função do banco devolve o ID da equipe (texto), não um registro
        const joinedTeam = (target: string) => target === "rpc/join_team_with_code" ? { data: ID, error: null } : undefined;
        // create_board: a função de gravação protegida devolve o quadro criado
        const createdBoard = (target: string) => target === "rpc/mcp_idempotent_write" ? { data: { replayed: false, result: { board: { id: ID } } }, error: null } : undefined;
        // remove_board_member: o quadro tem outro administrador e a função do último administrador confirma a retirada
        const removedAdmin = (target: string, single: boolean) => target === "board_members" && !single ? { data: [fakeRow(), fakeRow({ user_id: ID })], error: null }
          : target === "rpc/mcp_change_board_member" ? { data: { applied: true, member: fakeRow() }, error: null } : undefined;
        // remove_follower: a pessoa pedida é acompanhante e a demanda tem outra pessoa como responsável
        const follower = (target: string, single: boolean) => target === "demand_assignees" && !single
          ? { data: [fakeRow({ user_id: ID, is_primary: false }), fakeRow()], error: null } : undefined;
        // add_dependency (MCP-28): as duas pontas existem no mesmo quadro, a ligação ainda não existe e não há cadeia de volta
        let linkReads = 0;
        const freeLink = (target: string, single: boolean) => target === "demands" && !single ? { data: [fakeRow(), fakeRow({ id: OTHER_DEMAND })], error: null }
          : target === "demand_dependencies" && !single ? { data: [], error: null }
            : target === "demand_dependencies" && linkReads++ === 0 ? { data: null, error: null } : undefined;
        // post_comment (MCP-30): a função de gravação protegida devolve o comentário criado
        const postedComment = (target: string) => target === "rpc/mcp_idempotent_write" ? { data: { replayed: false, result: { row: fakeRow() } }, error: null } : undefined;
        const special: Record<string, (target: string, single: boolean) => { data: unknown; error: unknown } | undefined> = {
          create_demand_share_token: noActiveLink, join_team_with_code: joinedTeam, create_board: createdBoard, remove_board_member: removedAdmin, remove_follower: follower,
          add_dependency: freeLink, post_comment: postedComment,
        };
        vi.mocked(sb).mockReturnValue(fakeBackend(special[tool.name]).client);
        // ações sensíveis (MCP-20): a pessoa confirma e a chamada é repetida com o código
        const out = await callConfirmed(tool, argsFor(tool), fakeCtx);
        if (out.isError) {
          const e = errorSchema.parse(out.structuredContent);
          if (e.domain_code === "INTERNAL_ERROR") violations.push(`${tool.name}: ${e.detail}`);
          refused[tool.name] = e.domain_code;
        } else {
          z.object(OUTPUT_CONTRACTS[tool.name].shape).strict().parse(out.structuredContent);
          z.object(tool.outputSchema!).strict().parse(out.structuredContent);
          expect(JSON.parse(out.content[0].text)).toEqual(out.structuredContent);
          reached.push(tool.name);
        }
      }
    } finally { delete process.env.SOMA_MCP_RELEASED_TOOLS; delete process.env.SOMA_MCP_CONFIRMATION_SECRET; }
    expect(violations).toEqual([]);
    if (process.env.MCP16_RUNTIME) writeFileSync(process.env.MCP16_RUNTIME, JSON.stringify({ reached, refused }, null, 1));
    // toda ferramenta que pode ter sucesso chega a ele e passa pelo próprio contrato; as indisponíveis respondem UNSUPPORTED
    const unavailable = tools.filter((t) => OUTPUT_CONTRACTS[t.name].neverSucceeds).map((t) => t.name);
    expect(refused).toEqual(Object.fromEntries(unavailable.map((n) => [n, "UNSUPPORTED"])));
    expect(reached.length).toBe(tools.length - unavailable.length);
  }, 60_000);

  it("falha do banco em qualquer ferramenta vira erro de negócio com request_id, nunca sucesso vazio fora do contrato", async () => {
    const failing = () => ({ data: null, error: { code: "42703", message: 'column "x" of relation "demands" does not exist' } });
    const leaked: string[] = [];
    for (const tool of tools) {
      vi.mocked(sb).mockReturnValue(fakeBackend(failing).client);
      const out = await tool.handler(argsFor(tool), fakeCtx);
      if (out.isError) {
        const e = errorSchema.parse(out.structuredContent);
        z.object(tool.outputSchema!).strict().parse(out.structuredContent);
        expect(e.request_id).toMatch(/^[0-9a-f-]{36}$/);
        if (e.domain_code === "DB_ERROR") expect(e.retryable, tool.name).toBe(false);
      } else z.object(tool.outputSchema!).strict().parse(out.structuredContent);
      if (/relation|column "x"/.test(JSON.stringify(out))) leaked.push(tool.name);
    }
    expect(leaked).toEqual([]);
  }, 60_000);
});
