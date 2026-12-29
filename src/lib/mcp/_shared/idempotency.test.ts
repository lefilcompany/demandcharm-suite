import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import mcp from "../index";
import { IDEMPOTENT_OPERATIONS, NO_KEY_WARNING, RETENTION_DAYS, idempotentWrite, requestHash, writeError, zIdempotencyKey } from "./idempotency";
import { ERROR_CODES } from "./envelope";
import { sb } from "./supabase";
import { callConfirmed, fakeBackend, fakeCtx, ID } from "../test-support/fake-backend";

vi.mock("./supabase", () => ({ sb: vi.fn() }));

const tools = new Map(((mcp as any).tools as any[]).map((t) => [t.name, t]));
const sc = (r: any) => r.structuredContent;
const KEY = "rec-ficticia-001:acao-1";
const TEAM = "a0c00002-0000-4000-8000-0000000000b1";

/** Cliente falso: registra as chamadas à função e responde como o banco responderia. */
function fakeDb(answer: (args: any) => { data?: unknown; error?: unknown }) {
  const calls: any[] = [];
  return { calls, client: { rpc: (fn: string, args: any) => { calls.push({ fn, args }); return Promise.resolve({ data: null, error: null, ...answer(args) }); } } as any };
}

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); process.env.SOMA_MCP_RELEASED_TOOLS = "create_demand"; process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres"; });

describe("MCP-18 — impressão digital do pedido", () => {
  const base = { demand_id: ID, content: "Texto", internal: false };
  it("não depende da ordem das chaves, de campos ausentes nem da própria chave", async () => {
    const h = await requestHash("post_comment", base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await requestHash("post_comment", { internal: false, content: "Texto", demand_id: ID })).toBe(h);
    expect(await requestHash("post_comment", { ...base, idempotency_key: "outra-chave-0001" })).toBe(h);
    expect(await requestHash("post_comment", { ...base, extra: undefined })).toBe(h);
  });
  it("muda com o conteúdo, com um campo a mais e com a operação", async () => {
    const h = await requestHash("post_comment", base);
    expect(await requestHash("post_comment", { ...base, content: "Texto " })).not.toBe(h);
    expect(await requestHash("post_comment", { ...base, internal: true })).not.toBe(h);
    expect(await requestHash("create_subtask", base)).not.toBe(h);
    expect(await requestHash("create_demand_with_subdemands", { subdemands: [{ title: "a" }, { title: "b" }] }))
      .not.toBe(await requestHash("create_demand_with_subdemands", { subdemands: [{ title: "b" }, { title: "a" }] }));
  });
});

describe("MCP-18 — chave", () => {
  const schema = z.object({ idempotency_key: zIdempotencyKey });
  it("opcional; 8 a 200 caracteres de letras, números, ponto, sublinhado, dois-pontos e hífen", () => {
    for (const ok of [undefined, "12345678", "rec_1:acao-2.v3", "a".repeat(200), "3f0c2f0e-8a52-4f0e-9f57-0a6a1c9f7b11"]) expect(schema.safeParse({ idempotency_key: ok }).success, String(ok)).toBe(true);
    for (const bad of ["", "curta", "a".repeat(201), "com espaço 123", "aspas'123456", "linha\n12345678"]) expect(schema.safeParse({ idempotency_key: bad }).success, bad).toBe(false);
  });
  it("retenção declarada: 7 dias", () => { expect(RETENTION_DAYS).toBe(7); expect(zIdempotencyKey.description).toContain("7 days"); });
});

describe("MCP-18 — chamada da função de banco", () => {
  it("com chave: uma única chamada, com equipe, operação, chave e impressão digital", async () => {
    const db = fakeDb(() => ({ data: { replayed: false, result: { row: { id: ID } }, recorded_at: "2026-12-28T10:00:00Z", expires_at: "2027-01-04T10:00:00Z" } }));
    const w: any = await idempotentWrite(db.client, { teamId: TEAM, operation: "create_subtask", args: { row: { demand_id: ID, title: "Item" } }, key: KEY, input: { demand_id: ID, title: "Item", idempotency_key: KEY } });
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]).toMatchObject({ fn: "mcp_idempotent_write", args: { p_team_id: TEAM, p_operation: "create_subtask", p_idempotency_key: KEY } });
    expect(db.calls[0].args.p_request_hash).toBe(await requestHash("create_subtask", { demand_id: ID, title: "Item" }));
    expect(w.idempotency).toEqual({ key: KEY, protected: true, replayed: false, recorded_at: "2026-12-28T10:00:00Z", expires_at: "2027-01-04T10:00:00Z" });
    expect(w.result.row.id).toBe(ID);
  });
  it("sem chave: executa na mesma função, sem chave nem impressão digital, e não se declara protegida", async () => {
    const db = fakeDb(() => ({ data: { replayed: false, result: { parent_id: ID } } }));
    const w: any = await idempotentWrite(db.client, { teamId: TEAM, operation: "create_demand_with_subdemands", args: {}, key: undefined, input: {} });
    expect(Object.keys(db.calls[0].args).sort()).toEqual(["p_args", "p_operation", "p_team_id"]);
    expect(w.idempotency).toMatchObject({ key: null, protected: false, replayed: false });
  });
  it("resultado recuperado é marcado como repetição", async () => {
    const db = fakeDb(() => ({ data: { replayed: true, result: { row: { id: ID } }, recorded_at: "x", expires_at: "y" } }));
    const w: any = await idempotentWrite(db.client, { teamId: TEAM, operation: "post_comment", args: {}, key: KEY, input: {} });
    expect(w.idempotency.replayed).toBe(true);
  });
  it("resposta sem resultado nunca vira sucesso", async () => {
    for (const data of [null, {}, { replayed: false }, { result: [] }, "texto"]) {
      const w: any = await idempotentWrite(fakeDb(() => ({ data })).client, { teamId: TEAM, operation: "post_comment", args: {}, key: KEY, input: {} });
      expect(sc(w.error).domain_code).toBe("DB_ERROR");
    }
  });
});

describe("MCP-18 — falhas da função", () => {
  const cases: Array<[string, { code?: string; message: string }, string, RegExp]> = [
    ["mesma chave com outro conteúdo", { code: "P0001", message: "IDEMPOTENCY_CONFLICT: a chave já foi usada com outro conteúdo" }, "CONFLICT", /outro conteúdo/],
    ["função ainda não instalada", { code: "PGRST202", message: "Could not find the function public.mcp_idempotent_write(p_args) in the schema cache" }, "UNSUPPORTED", /ainda não está instalada/],
    ["equipe, quadro ou demanda invisível", { code: "P0002", message: "NOT_FOUND: equipe não encontrada" }, "NOT_FOUND", /não existe ou não está visível/],
    ["validação da função", { code: "22023", message: "VALIDATION: a etapa informada não é uma etapa ativa deste quadro" }, "VALIDATION", /etapa informada/],
    ["responsável indisponível", { code: "P0001", message: "ASSIGNEE_UNAVAILABLE: a pessoa está ausente no prazo" }, "VALIDATION", /ausente/],
    ["permissão", { code: "42501", message: "PERMISSION_DENIED: autenticação necessária" }, "PERMISSION_DENIED", /autenticação/],
    ["regra de acesso do banco", { code: "42501", message: 'new row violates row-level security policy for table "demand_subtasks"' }, "PERMISSION_DENIED", /não tem permissão/],
    ["falha interna do banco", { code: "23502", message: 'null value in column "team_id" of relation "demands" violates not-null constraint' }, "DB_ERROR", /não conseguiu concluir/],
  ];
  for (const [label, e, code, text] of cases) {
    it(`${label} → ${code}, sem repetição e sem texto interno`, () => {
      const s = sc(writeError(e));
      expect(s.domain_code).toBe(code);
      expect(s.retryable).toBe(false);
      expect(s.detail).toMatch(text);
      expect(JSON.stringify(s)).not.toMatch(/schema cache|row-level|relation|violates|mcp_idempotent_write/);
    });
  }
  it("toda recusa diz que nada foi gravado; CONFLICT faz parte dos códigos publicados", () => {
    for (const [, e, code] of cases) if (code !== "DB_ERROR") expect(sc(writeError(e)).detail).toMatch(/Nada foi gravado|Nada foi alterado/);
    expect(ERROR_CODES).toContain("CONFLICT");
    expect(sc(writeError(cases[0][1])).guidance.join(" ")).toMatch(/chave nova/);
  });
});

describe("MCP-18 — comandos protegidos", () => {
  const inputs: Record<string, Record<string, unknown>> = {
    create_demand: { board_id: ID, title: "Demanda" },
    create_demand_with_subdemands: { parent: { board_id: ID, title: "Principal" }, subdemands: [{ title: "Sub" }] },
    create_demand_request: { team_id: TEAM, title: "Solicitação" },
    post_comment: { demand_id: ID, content: "Texto" },
    log_time_entry: { demand_id: ID, started_at: "2026-12-01T10:00:00+00:00", ended_at: "2026-12-01T11:00:00+00:00" },
    create_subtask: { demand_id: ID, title: "Item" },
    create_board: { team_id: TEAM, name: "Quadro" }, // MCP-22
    reschedule_demand: { demand_id: ID, new_due_date: "2099-03-01", reason: "Motivo fictício" }, // MCP-26
  };
  // Funções de conferência de papel (is_*, can_*, has_*) só leem: não contam como gravação.
  const writes = (calls: Array<[string, ...unknown[]]>) => calls.filter(([c]) => /\.(insert|update|upsert|delete)$/.test(c) || (/^rpc:/.test(c) && !/^rpc:(is|can|has)_/.test(c))).map(([c]) => c);
  /** MCP-22: create_board passa pela função protegida também sem chave (fila por nome na equipe). */
  const ALWAYS_PROTECTED_PATH = ["create_board"];
  /** MCP-30: post_comment é ação confirmada e sempre identificada — sem chave, a intenção é a própria confirmação. */
  const INTENT_FROM_CONFIRMATION = ["post_comment"];
  const run = (name: string, input: Record<string, unknown>) => callConfirmed(tools.get(name), input, fakeCtx);

  it("inventário: os comandos protegidos aceitam idempotency_key opcional e publicam o estado da proteção", () => {
    expect([...IDEMPOTENT_OPERATIONS].sort()).toEqual(Object.keys(inputs).sort());
    for (const name of IDEMPOTENT_OPERATIONS) {
      const t = tools.get(name);
      expect(t.inputSchema.idempotency_key?.isOptional(), name).toBe(true);
      expect(Object.keys(t.outputSchema), name).toContain("idempotency");
    }
    const others = [...tools.values()].filter((t) => t.inputSchema?.idempotency_key && !(IDEMPOTENT_OPERATIONS as readonly string[]).includes(t.name)).map((t) => t.name);
    expect(others).toEqual([]);
  });

  for (const name of IDEMPOTENT_OPERATIONS) {
    it(`${name} com chave: a única gravação é a função transacional`, async () => {
      const backend = fakeBackend((target) => target === "rpc/mcp_idempotent_write"
        ? { data: { replayed: true, result: { row: { id: ID, demand_id: ID }, demand: { id: ID }, board: { id: ID }, assignees: [], parent_id: ID, subdemand_ids: [] }, recorded_at: "2026-12-28T10:00:00Z", expires_at: "2027-01-04T10:00:00Z" }, error: null }
        : undefined);
      vi.mocked(sb).mockReturnValue(backend.client);
      const r = await run(name, { ...inputs[name], idempotency_key: KEY });
      expect(r.isError, JSON.stringify(sc(r))).toBeFalsy();
      expect(writes(backend.calls)).toEqual(["rpc:mcp_idempotent_write"]);
      const call = backend.calls.find(([c]) => c === "rpc:mcp_idempotent_write")![1] as any;
      expect(call).toMatchObject({ p_operation: name, p_idempotency_key: KEY });
      expect(call.p_request_hash).toBe(await requestHash(name, inputs[name]));
      // identidade e equipe nunca vão na linha: a função impõe as duas
      expect(JSON.stringify(call.p_args.row ?? {})).not.toMatch(/user_id|created_by|team_id/);
      expect(sc(r).idempotency).toMatchObject({ key: KEY, protected: true, replayed: true });
      expect(sc(r).warnings.join(" ")).not.toContain("Sem idempotency_key");
      if (name === "create_demand") expect(sc(r).effect).toBe("already_applied");
    });

    it(`${name} com chave e a função recusando por conflito: CONFLICT, sem outra gravação`, async () => {
      const backend = fakeBackend((target) => target === "rpc/mcp_idempotent_write"
        ? { data: null, error: { code: "P0001", message: "IDEMPOTENCY_CONFLICT: a chave já foi usada com outro conteúdo" } } : undefined);
      vi.mocked(sb).mockReturnValue(backend.client);
      const r = await run(name, { ...inputs[name], idempotency_key: KEY });
      expect(sc(r)).toMatchObject({ domain_code: "CONFLICT", retryable: false });
      expect(writes(backend.calls)).toEqual(["rpc:mcp_idempotent_write"]);
    });

    it(`${name} sem chave: ${INTENT_FROM_CONFIRMATION.includes(name) ? "a confirmação identifica a publicação; título antigo:" : ""} ${ALWAYS_PROTECTED_PATH.includes(name) ? "passa pela função transacional sem registrar chave" : "grava pelo caminho de antes"} e avisa que não há proteção`, async () => {
      if (INTENT_FROM_CONFIRMATION.includes(name)) {
        const backend = fakeBackend((target) => target === "rpc/mcp_idempotent_write" ? { data: { replayed: false, result: { row: { id: ID, demand_id: ID } }, recorded_at: "2026-12-28T10:00:00Z", expires_at: "2027-01-04T10:00:00Z" }, error: null } : undefined);
        vi.mocked(sb).mockReturnValue(backend.client);
        const r = await run(name, inputs[name]);
        expect(r.isError, JSON.stringify(sc(r))).toBeFalsy();
        expect(writes(backend.calls)).toEqual(["rpc:mcp_idempotent_write"]);
        const sent = backend.calls.find(([c]) => c === "rpc:mcp_idempotent_write")![1] as any;
        expect(sent.p_idempotency_key).toMatch(/^confirmed-[0-9a-f]{40}$/);
        expect(sc(r)).toMatchObject({ intent: "confirmation", idempotency: { protected: true, replayed: false } });
        return;
      }
      const viaFunction = ALWAYS_PROTECTED_PATH.includes(name);
      const backend = fakeBackend(viaFunction ? (target) => target === "rpc/mcp_idempotent_write" ? { data: { replayed: false, result: { board: { id: ID } } }, error: null } : undefined : undefined);
      vi.mocked(sb).mockReturnValue(backend.client);
      const r = await tools.get(name).handler(inputs[name], fakeCtx);
      expect(r.isError, JSON.stringify(sc(r))).toBeFalsy();
      if (viaFunction) {
        expect(writes(backend.calls)).toEqual(["rpc:mcp_idempotent_write"]);
        expect("p_idempotency_key" in (backend.calls.find(([c]) => c === "rpc:mcp_idempotent_write")![1] as object)).toBe(false);
      } else expect(writes(backend.calls)).not.toContain("rpc:mcp_idempotent_write");
      expect(writes(backend.calls)).toHaveLength(1);
      expect(sc(r).idempotency).toEqual({ key: null, protected: false, replayed: false, recorded_at: null, expires_at: null });
      expect(sc(r).warnings).toContain(NO_KEY_WARNING);
    });
  }

  it("criação composta com origem AEIOU e sem chave: vai pela função transacional, com a origem nos argumentos e sem chave", async () => {
    const backend = fakeBackend((target) => target === "rpc/mcp_idempotent_write" ? { data: { replayed: false, result: { parent_id: ID, subdemand_ids: [ID] } }, error: null } : undefined);
    vi.mocked(sb).mockReturnValue(backend.client);
    const origin = { pillar: "A", recommendation_id: "rec-ficticia-001" };
    const r = await tools.get("create_demand_with_subdemands").handler({ ...inputs.create_demand_with_subdemands, aeiou_origin: origin }, fakeCtx);
    const call = backend.calls.find(([c]) => c === "rpc:mcp_idempotent_write")![1] as any;
    expect(call.p_args.aeiou_origin).toEqual(origin);
    expect("p_idempotency_key" in call).toBe(false);
    expect(sc(r).idempotency.protected).toBe(false);
    expect(writes(backend.calls)).toEqual(["rpc:mcp_idempotent_write"]);
  });

  it("criação composta: equipe do quadro, etapa e prioridade do banco vão em todas as linhas; a equipe nunca vem da entrada", async () => {
    const backend = fakeBackend(); vi.mocked(sb).mockReturnValue(backend.client);
    await tools.get("create_demand_with_subdemands").handler({ parent: { board_id: ID, title: "Principal", priority: "urgent" }, subdemands: [{ title: "Sub", priority: "low" }] }, fakeCtx);
    const args = backend.calls.find(([c]) => c === "rpc:create_demand_with_subdemands")![1] as any;
    expect(args.p_parent).toMatchObject({ team_id: ID, status_id: ID, priority: "urgente" });
    expect(args.p_subdemands[0]).toMatchObject({ status_id: ID, priority: "baixa" });
  });

  it("criação simples: a origem AEIOU segue para a função com ou sem chave", async () => {
    const origin = { pillar: "E", recommendation_id: "rec-ficticia-002" };
    for (const key of [KEY, undefined]) {
      const backend = fakeBackend((target) => target === "rpc/mcp_idempotent_write" ? { data: { replayed: false, result: { demand: { id: ID }, assignees: [] } }, error: null } : undefined);
      vi.mocked(sb).mockReturnValue(backend.client);
      await tools.get("create_demand").handler({ ...inputs.create_demand, aeiou_origin: origin, ...(key ? { idempotency_key: key } : {}) }, fakeCtx);
      const rpc = backend.calls.find(([c]) => /^rpc:(mcp_idempotent_write|create_demand_with_assignees)$/.test(c))!;
      const demand = key ? (rpc[1] as any).p_args.demand : (rpc[1] as any).p_demand;
      expect(rpc[0]).toBe(key ? "rpc:mcp_idempotent_write" : "rpc:create_demand_with_assignees");
      expect(demand.aeiou_origin).toEqual(origin);
    }
  });

  it("demanda invisível com chave: recusa antes de chamar a função", async () => {
    for (const name of ["post_comment", "log_time_entry", "create_subtask"]) {
      const backend = fakeBackend((target, single) => (target === "demands" && single ? { data: null, error: null } : undefined));
      vi.mocked(sb).mockReturnValue(backend.client);
      const r = await run(name, { ...inputs[name], idempotency_key: KEY });
      expect(sc(r).domain_code, name).toBe("NOT_FOUND");
      expect(writes(backend.calls), name).toEqual([]);
    }
  });
});
