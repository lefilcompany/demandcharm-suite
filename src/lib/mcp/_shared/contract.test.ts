import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { err, fromPgError, ok, okList, redact } from "./envelope";
import { finalize, withContract, type ContractSet } from "./contract";
import { ENVELOPE_SHAPE, ERROR_EXTRA_SHAPE, ERROR_KEYS, ERROR_SHAPE, publishedShape } from "../contracts";

const errorSchema = z.object(ERROR_SHAPE).passthrough();
const set = (shape: z.ZodRawShape): ContractSet => {
  const success = { family: "teste", shape: { ...ENVELOPE_SHAPE, ...shape } };
  return { success, error: { ...ERROR_SHAPE, ...ERROR_EXTRA_SHAPE }, errorKeys: ERROR_KEYS, published: publishedShape(success) };
};
const contract = set({ items: z.array(z.object({}).passthrough()), count: z.number() });
const RID = "11111111-1111-4111-8111-111111111111";
let logged: string[] = [];

beforeEach(() => { logged = []; vi.spyOn(console, "error").mockImplementation((line: string) => { logged.push(String(line)); }); });
afterEach(() => vi.restoreAllMocks());

describe("MCP-16 — erro de negócio", () => {
  it("traz isError, código, mensagem, orientação, request_id e retryable, e mantém os campos antigos", () => {
    const out = finalize("t", contract, err("VALIDATION", "Informe o quadro."), RID);
    expect(out.isError).toBe(true);
    const s = errorSchema.parse(out.structuredContent);
    expect(s).toMatchObject({
      success: false, error_code: "VALIDATION", domain_code: "VALIDATION", detail: "Informe o quadro.",
      request_id: RID, retryable: false, partial: false,
    });
    expect(s.message).toBe(s.user_message);
    expect(s.guidance).toEqual(s.recovery_options);
    // texto compatível: a primeira linha continua `CÓDIGO: detalhe`
    expect(out.content?.[0].text).toBe("VALIDATION: Informe o quadro.");
    expect(out.content?.[1].text).toContain(`request_id: ${RID}`);
    expect(out.content?.[1].text).toContain("retryable: false");
  });

  it("falha persistente do banco não pede repetição; falha passageira sim", () => {
    const persistent = finalize("t", contract, fromPgError({ code: "42703", message: 'column demands.prazo does not exist' }), RID);
    const p = errorSchema.parse(persistent.structuredContent);
    expect(p.domain_code).toBe("DB_ERROR");
    expect(p.retryable).toBe(false);
    expect(p.guidance.join(" ")).not.toMatch(/tentar novamente/i);
    expect(JSON.stringify(persistent)).not.toMatch(/tentar novamente em instantes/i);
    expect(p.hint).toMatch(/não repita/i);

    for (const e of [{ code: "08006", message: "connection failure" }, { code: "40001", message: "could not serialize access" }, { message: "TypeError: fetch failed" }, { code: "PGRST002", message: "schema cache loading" }]) {
      const t = errorSchema.parse(finalize("t", contract, fromPgError(e), RID).structuredContent);
      expect(t).toMatchObject({ domain_code: "DB_ERROR", retryable: true });
      expect(t.guidance).toEqual(["Tentar novamente em instantes"]);
    }
    const timeout = errorSchema.parse(finalize("t", contract, fromPgError({ code: "57014", message: "canceling statement due to statement timeout" }), RID).structuredContent);
    expect(timeout).toMatchObject({ domain_code: "TIMEOUT", retryable: false });
    expect(timeout.guidance.join(" ")).toMatch(/consultar/i);
  });

  it("SQL, nomes internos, caminhos privados e tokens ficam fora da mensagem; o original vai só para o registro", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0ZSJ9.c2lnbmF0dXJlLWZpY3RpY2lh";
    const cases = [
      { code: "42703", message: 'column "senha" of relation "profiles" does not exist' },
      { code: "23505", message: 'duplicate key value violates unique constraint "teams_access_code_key"', details: "Key (access_code)=(SEGREDO-FICTICIO) already exists." },
      { code: "XX000", message: `select * from demands where token = '${jwt}'` },
      { code: "42501", message: 'new row violates row-level security policy for table "demand_attachments"' },
      { message: `Object not found: https://projeto.supabase.co/storage/v1/object/sign/demand-attachments/a0c00002-0000-4000-8000-0000000000a1/contrato.pdf?token=${jwt}` },
    ];
    for (const e of cases) {
      const out = finalize("t", contract, fromPgError(e), RID);
      const text = JSON.stringify(out);
      expect(text).not.toMatch(/select \*|relation|constraint|row-level|profiles|teams_access_code_key|SEGREDO|supabase\.co|contrato\.pdf|eyJ/);
      errorSchema.parse(out.structuredContent);
    }
    // o registro do servidor guarda o original (sem o token) junto do request_id
    expect(logged.some((l) => l.includes(RID) && l.includes("teams_access_code_key"))).toBe(true);
    expect(logged.join("\n")).not.toContain("eyJ");
  });

  it("mensagem de regra de negócio escrita para o usuário passa como veio", () => {
    const out = finalize("t", contract, fromPgError({ code: "P0001", message: "Justificativa obrigatória para alterar o prazo" }), RID);
    expect(out.structuredContent).toMatchObject({ domain_code: "DB_ERROR", detail: "Justificativa obrigatória para alterar o prazo" });
    const limit = finalize("t", contract, fromPgError({ message: "PLAN_LIMIT_BOARDS" }), RID);
    expect(limit.structuredContent).toMatchObject({ domain_code: "PLAN_LIMIT", detail: "PLAN_LIMIT_BOARDS", retryable: false });
  });

  it("redact oculta token, chave, assinatura e caminho", () => {
    expect(redact("Bearer abcdefghijklmnop")).toBe("Bearer [oculto]");
    expect(redact("sb_secret_abc123")).toBe("[oculto]");
    expect(redact("https://x.invalid/a?token=abc&b=1")).toBe("https://x.invalid/a?token=[oculto]&b=1");
    expect(redact("arquivo a0c00002-0000-4000-8000-0000000000a1/sub/contrato.pdf removido")).toBe("arquivo [caminho oculto] removido");
    expect(redact("id a0c00002-0000-4000-8000-0000000000a1 não encontrado")).toContain("a0c00002-0000-4000-8000-0000000000a1");
  });

  it("resultado parcial é identificado e mantém os dados de retomada", () => {
    const base = err("PARTIAL_RESULT", "O arquivo saiu, o registro não.");
    const out = finalize("t", contract, { ...base, structuredContent: { ...base.structuredContent, steps: { object: "removed", record: "pending" }, resume: { tool: "delete_attachment" } } }, RID);
    expect(errorSchema.parse(out.structuredContent)).toMatchObject({ partial: true, retryable: false, steps: { record: "pending" }, resume: { tool: "delete_attachment" } });
  });

  it("campo fora do contrato de erro não sai na resposta; o esquema publicado aceita sucesso e erro", () => {
    const base = err("NOT_FOUND", "Sem efeito.");
    const out = finalize("t", contract, { ...base, structuredContent: { ...base.structuredContent, effect: "none", linha_interna: { id: 1 } } }, RID);
    expect(out.structuredContent).toMatchObject({ effect: "none" });
    expect(out.structuredContent).not.toHaveProperty("linha_interna");
    expect(logged.some((l) => l.includes("dropped_fields") && l.includes("linha_interna"))).toBe(true);
    const published = z.object(contract.published).strict();
    expect(published.safeParse(out.structuredContent).success).toBe(true);
    expect(published.safeParse(finalize("t", contract, okList("items", []), RID).structuredContent).success).toBe(true);
    expect(published.safeParse({ ...out.structuredContent, qualquer: 1 }).success).toBe(false);
  });

  it("erro montado à mão, só com texto, vira erro de negócio completo", () => {
    const out = finalize("t", contract, { content: [{ type: "text", text: "NOT_FOUND: quadro não encontrado" }], isError: true }, RID);
    expect(errorSchema.parse(out.structuredContent)).toMatchObject({ domain_code: "NOT_FOUND", detail: "quadro não encontrado", request_id: RID });
    const unknown = finalize("t", contract, { content: [{ type: "text", text: "algo deu errado" }], isError: true }, RID);
    expect(errorSchema.parse(unknown.structuredContent).domain_code).toBe("INTERNAL_ERROR");
  });
});

describe("MCP-16 — sucesso conferido e handler envolvido", () => {
  it("sucesso sai com meta.request_id, partial e texto igual ao conteúdo estruturado", () => {
    const out = finalize("t", contract, okList("items", [{ id: "1" }]), RID);
    expect(out.isError).toBeUndefined();
    expect(out.structuredContent).toMatchObject({ items: [{ id: "1" }], count: 1, partial: false, meta: { request_id: RID }, source: "soma" });
    expect(JSON.parse(out.content![0].text)).toEqual(out.structuredContent);
  });

  it("a ferramenta que declara dado parcial mantém partial: true", () => {
    const out = finalize("t", set({ total: z.number() }), ok({ total: 3, partial: true }), RID);
    expect(out.structuredContent).toMatchObject({ partial: true });
  });

  it("chave fora do contrato ou tipo errado retém a resposta como INTERNAL_ERROR, sem pedir repetição", () => {
    for (const bad of [ok({ items: [], count: 0, segredo: "x" }), ok({ items: "nao-e-lista", count: 0 }), ok({ count: 0 })]) {
      const out = finalize("t", contract, bad, RID);
      const s = errorSchema.parse(out.structuredContent);
      expect(s).toMatchObject({ domain_code: "INTERNAL_ERROR", retryable: false, request_id: RID });
      expect(s.detail).toMatch(/consulte o estado atual antes de repetir/);
      expect(JSON.stringify(out)).not.toContain("segredo");
    }
    expect(logged.some((l) => l.includes("output contract violation"))).toBe(true);
  });

  it("exceção, retorno nulo e sucesso sem conteúdo viram erro de negócio; nada vaza", async () => {
    const boom = withContract<any>({ name: "t", handler: async () => { throw new Error('relation "public.demands" does not exist; Bearer abcdefghijklmnop'); } }, contract);
    const thrown: any = await boom.handler({}, {});
    expect(errorSchema.parse(thrown.structuredContent)).toMatchObject({ domain_code: "INTERNAL_ERROR", retryable: false });
    expect(JSON.stringify(thrown)).not.toMatch(/relation|Bearer abcdef/);

    const empty: any = await withContract<any>({ name: "t", handler: async () => null }, contract).handler({}, {});
    expect(errorSchema.parse(empty.structuredContent).domain_code).toBe("INTERNAL_ERROR");
    const textOnly: any = await withContract<any>({ name: "t", handler: async () => ({ content: [{ type: "text", text: "ok" }] }) }, contract).handler({}, {});
    expect(errorSchema.parse(textOnly.structuredContent).domain_code).toBe("INTERNAL_ERROR");
  });

  it("cada chamada recebe um request_id próprio e o esquema de saída é publicado na ferramenta", async () => {
    const tool = withContract<any>({ name: "t", handler: async () => okList("items", []) }, contract);
    expect((tool as any).outputSchema).toBe(contract.published);
    const a: any = await tool.handler({}, {}); const b: any = await tool.handler({}, {});
    expect(a.structuredContent.meta.request_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.structuredContent.meta.request_id).not.toBe(b.structuredContent.meta.request_id);
  });
});
