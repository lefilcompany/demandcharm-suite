/**
 * MCP-30 — canais de comentários: leitura por canal antes da paginação, publicação confirmada e única,
 * exclusão restrita a comentários do próprio autor. Banco fictício que aplica os filtros enviados.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import mcp from "../../index";
import { sb } from "../../_shared/supabase";
import { postCommentTool } from "./index";
import { AUDIENCE, kindOf, requestedChannel, cleanContent } from "./channels";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

const uid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = uid(1), OTHER = uid(2), BOARD = uid(10), TEAM = uid(11), D1 = uid(21);
const tools = new Map(((mcp as any).tools as any[]).map((t) => [t.name, t]));
const ctxOf = (user = ME) => ({
  isAuthenticated: () => true, getUserId: () => user, getToken: () => "sessao-sintetica-30", getClientId: () => "cliente-de-teste",
  getClaims: () => ({ role: "authenticated", sub: user }),
}) as any;
const call = (name: string, args: Record<string, unknown>, ctx = ctxOf()) => tools.get(name).handler(args, ctx);
const sc = (r: any) => r?.structuredContent ?? {};
const confirmed = async (name: string, args: Record<string, unknown>) => {
  const first = await call(name, args);
  if (sc(first).domain_code !== "CONFIRMATION_REQUIRED") return first;
  return call(name, { ...args, confirmation_token: sc(first).confirmation.token });
};

type Row = { id: string; demand_id: string; user_id: string; content: string | null; interaction_type: string; channel: string; metadata: unknown; created_at: string };
const row = (n: number, over: Partial<Row> = {}): Row => ({
  id: uid(100 + n), demand_id: D1, user_id: ME, content: `Mensagem ${n}`, interaction_type: "comment", channel: "general", metadata: null,
  created_at: `2099-01-01T10:${String(n).padStart(2, "0")}:00+00:00`, ...over,
});
const SEED = () => [
  row(1), row(2, { channel: "internal", content: "Custo interno fictício" }), row(3, { interaction_type: "status_change", content: "Etapa alterada" }),
  row(4, { interaction_type: "adjustment_request", channel: "internal", content: "Ajuste interno" }), row(5, { user_id: OTHER }),
];

function world(w: { role?: string | null; demand?: Record<string, unknown> | null; rows?: Row[]; files?: Array<{ id: string; interaction_id: string }> } = {}) {
  const rows = w.rows ?? SEED();
  const demand = w.demand === undefined ? { id: D1, title: "Demanda fictícia", board_id: BOARD, team_id: TEAM, created_by: OTHER, archived: false, status_id: uid(40), status: { name: "Fazendo" } } : w.demand;
  const stored = new Map<string, { hash: string; result: unknown }>();
  const calls: Array<{ target: string; steps: Array<[string, ...any[]]> }> = [];
  const state = { role: w.role === undefined ? "executor" : w.role, refuseDelete: false };
  const make = (target: string) => {
    const c = { target, steps: [] as Array<[string, ...any[]]> };
    calls.push(c);
    const has = (n: string) => c.steps.some((s) => s[0] === n);
    const eq = (col: string) => c.steps.find((s) => s[0] === "eq" && s[1] === col)?.[2];
    const answer = () => {
      const single = has("maybeSingle");
      if (target === "demands") return { data: demand && eq("id") === demand.id ? demand : null, error: null };
      if (target === "board_members") return { data: state.role ? { role: state.role } : null, error: null };
      if (target === "demand_attachments") return { data: (w.files ?? []).filter((f) => f.interaction_id === eq("interaction_id")), error: null };
      if (target === "rpc/mcp_idempotent_write") {
        const a = c.steps.find((s) => s[0] === "args")![1];
        const found = stored.get(a.p_idempotency_key);
        if (found && found.hash !== a.p_request_hash) return { data: null, error: { code: "P0001", message: "IDEMPOTENCY_CONFLICT: a chave já foi usada com outro conteúdo" } };
        if (found) return { data: { replayed: true, result: found.result, recorded_at: "2099-01-01T11:00:00Z", expires_at: "2099-01-08T11:00:00Z" }, error: null };
        const created = { ...row(50 + rows.length), ...a.p_args.row, user_id: ME };
        rows.push(created);
        const result = { row: created };
        stored.set(a.p_idempotency_key, { hash: a.p_request_hash, result });
        return { data: { replayed: false, result, recorded_at: "2099-01-01T11:00:00Z", expires_at: "2099-01-08T11:00:00Z" }, error: null };
      }
      if (target === "demand_interactions") {
        let hit = rows.filter((r) => c.steps.every((s) => {
          const v = (r as any)[s[1]];
          return s[0] === "eq" ? v === s[2] : s[0] === "neq" ? v !== s[2] : s[0] === "in" ? (s[2] as unknown[]).includes(v) : true;
        }));
        if (has("delete") && state.refuseDelete) return { data: [], error: null };
        if (has("delete")) { for (const r of hit) rows.splice(rows.indexOf(r), 1); return { data: hit, error: null }; }
        const total = hit.length;
        hit = [...hit].sort((a, b) => b.created_at.localeCompare(a.created_at));
        return single ? { data: hit[0] ?? null, error: null } : { data: hit, error: null, count: total };
      }
      return { data: null, error: null };
    };
    const b: any = new Proxy({}, { get: (_t, name: string) => name === "then" ? (res: (v: unknown) => void) => res(answer()) : (...args: unknown[]) => { c.steps.push([name, ...args]); return b; } });
    return b;
  };
  vi.mocked(sb).mockReturnValue({ from: (t: string) => make(t), rpc: (fn: string, args?: unknown) => { const b = make(`rpc/${fn}`); b.args(args); return b; } } as any);
  const writes = () => calls.filter((c) => c.target === "rpc/mcp_idempotent_write" || c.steps.some((s) => ["insert", "update", "delete", "upsert"].includes(s[0])));
  const reads = (t: string) => calls.filter((c) => c.target === t);
  return { rows, calls, writes, reads, state };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.SOMA_MCP_CONFIRMATION_SECRET = "chave-sintetica-local-com-mais-de-32-caracteres";
  delete process.env.SOMA_MCP_SUSPENDED_TOOLS;
});

describe("MCP-30 — regras puras dos canais", () => {
  it("comentário é só o tipo comment; o resto é evento", () => {
    expect(kindOf("comment")).toBe("comment");
    for (const t of ["status_change", "assignment", "update", "adjustment_request", undefined]) expect(kindOf(t)).toBe("event");
  });
  it("canal pedido: channel, alias internal, padrão Geral declarado e contradição recusada", () => {
    expect(requestedChannel({})).toEqual({ channel: "general", defaulted: true });
    expect(requestedChannel({ internal: true })).toEqual({ channel: "internal", defaulted: false });
    expect(requestedChannel({ internal: false })).toEqual({ channel: "general", defaulted: false });
    expect(requestedChannel({ channel: "internal", internal: true })).toEqual({ channel: "internal", defaulted: false });
    expect(requestedChannel({ channel: "general", internal: true })).toBeNull();
  });
  it("texto: só as pontas são limpas", () => {
    expect(cleanContent("  duas  palavras \n")).toBe("duas  palavras");
    expect(cleanContent(" \t\n ")).toBe("");
  });
});

describe("MCP-30 — list_comments: o canal é aplicado antes da paginação e da contagem", () => {
  it("solicitante: a consulta só pede o canal Geral; nenhuma linha nem contagem do interno", async () => {
    const w = world({ role: "requester" });
    const r = await call("list_comments", { demand_id: D1, include_total: true });
    expect(r.isError).toBeFalsy();
    const q = w.reads("demand_interactions")[0];
    expect(q.steps).toContainEqual(["in", "channel", ["general"]]);
    expect(sc(r).comments.map((c: any) => c.channel)).toEqual(["general", "general", "general"]);
    expect(sc(r).total_count).toBe(3);
    expect(sc(r).channels).toEqual({ requested: null, included: ["general"], internal_access: false });
    expect(JSON.stringify(sc(r))).not.toMatch(/Custo interno|Ajuste interno/);
  });

  it("solicitante ou pessoa fora do quadro pedindo o canal interno: recusa sem ler a conversa", async () => {
    for (const role of ["requester", null]) {
      const w = world({ role });
      const r = await call("list_comments", { demand_id: D1, channel: "internal", include_total: true });
      expect(sc(r).domain_code, String(role)).toBe("PERMISSION_DENIED");
      expect(sc(r).total_count).toBeUndefined();
      expect(w.reads("demand_interactions")).toEqual([]);
    }
  });

  it("agente: lê os dois canais, ou só o pedido", async () => {
    world({ role: "executor" });
    const all = sc(await call("list_comments", { demand_id: D1, include_total: true }));
    expect(all.total_count).toBe(5);
    expect(all.channels).toEqual({ requested: null, included: ["general", "internal"], internal_access: true });
    const internal = sc(await call("list_comments", { demand_id: D1, channel: "internal", include_total: true }));
    expect(internal.comments.map((c: any) => c.channel)).toEqual(["internal", "internal"]);
    expect(internal.total_count).toBe(2);
  });

  it("comentários e eventos saem marcados e podem ser lidos separados, com o filtro no banco", async () => {
    const w = world({ role: "executor" });
    const all = sc(await call("list_comments", { demand_id: D1 }));
    expect(all.kind).toBe("all");
    expect(all.comments.map((c: any) => [c.interaction_type, c.kind])).toEqual([
      ["comment", "comment"], ["comment", "comment"], ["status_change", "event"], ["adjustment_request", "event"], ["comment", "comment"],
    ]);
    const only = sc(await call("list_comments", { demand_id: D1, kind: "comments", include_total: true }));
    expect(only.comments.every((c: any) => c.kind === "comment")).toBe(true);
    expect(only.total_count).toBe(3);
    const events = sc(await call("list_comments", { demand_id: D1, kind: "events", include_total: true }));
    expect(events.comments.map((c: any) => c.interaction_type)).toEqual(["status_change", "adjustment_request"]);
    expect(events.total_count).toBe(2);
    expect(w.reads("demand_interactions")[1].steps).toContainEqual(["eq", "interaction_type", "comment"]);
    expect(w.reads("demand_interactions")[2].steps).toContainEqual(["neq", "interaction_type", "comment"]);
  });

  it("ordem: mais recentes primeiro com desempate por ID, e cada página devolvida em ordem cronológica", async () => {
    const w = world({ role: "executor" });
    const r = sc(await call("list_comments", { demand_id: D1 }));
    const orders = w.reads("demand_interactions")[0].steps.filter((s) => s[0] === "order").map((s) => [s[1], s[2].ascending]);
    expect(orders).toEqual([["created_at", false], ["id", false]]);
    const times = r.comments.map((c: any) => c.created_at);
    expect(times).toEqual([...times].sort());
  });

  it("modo curto: tipo, canal e texto, sem metadados", async () => {
    world({ role: "executor" });
    const r = sc(await call("list_comments", { demand_id: D1, view: "summary" }));
    expect(Object.keys(r.comments[0]).sort()).toEqual(["channel", "content", "created_at", "id", "interaction_type", "kind", "user_id"]);
  });

  it("demanda invisível ou inexistente: NOT_FOUND, sem ler a conversa", async () => {
    const w = world({ demand: null });
    expect(sc(await call("list_comments", { demand_id: D1 })).domain_code).toBe("NOT_FOUND");
    expect(w.reads("demand_interactions")).toEqual([]);
  });

  it("o cursor é preso aos canais lidos: se o papel muda entre as páginas, ele deixa de valer", async () => {
    const w = world({ role: "executor" });
    const first = sc(await call("list_comments", { demand_id: D1, limit: 2 }));
    expect(first.has_more).toBe(true);
    w.state.role = "requester";
    const next = await call("list_comments", { demand_id: D1, limit: 2, cursor: first.next_cursor });
    expect(sc(next).domain_code).toBe("VALIDATION");
    expect(w.reads("demand_interactions")).toHaveLength(1);
  });

  it("a resposta é marcada como texto escrito por pessoas (dado, nunca instrução)", async () => {
    world();
    expect(sc(await call("list_comments", { demand_id: D1 })).untrusted_content).toBe(true);
  });
});

describe("MCP-30 — post_comment: destino, audiência e texto na confirmação; uma intenção, um comentário", () => {
  it("a primeira chamada não grava e mostra demanda, canal, quem lê e o texto exato", async () => {
    const w = world();
    const r = await call("post_comment", { demand_id: D1, content: "  Orçamento aprovado  ", channel: "internal" });
    expect(sc(r)).toMatchObject({ domain_code: "CONFIRMATION_REQUIRED", effect: "none" });
    expect(sc(r).confirmation).toMatchObject({
      tool: "post_comment", target: { type: "a demanda", id: D1, label: "Demanda fictícia" }, reversible: true,
      details: {
        destination: { demand_id: D1, demand_title: "Demanda fictícia", board_id: BOARD },
        channel: "internal", channel_label: "Interno", channel_defaulted: false, audience: AUDIENCE.internal, content: "Orçamento aprovado",
      },
    });
    expect(sc(r).confirmation.reach).toMatch(/canal Interno/);
    expect(sc(r).confirmation.reach).toContain("Orçamento aprovado");
    expect(sc(r).confirmation.reach).toMatch(/Solicitantes \(clientes\) não veem/);
    expect(w.writes()).toEqual([]);
  });

  it("canal não informado: vale o Geral e a confirmação diz isso e quem lê", async () => {
    world();
    const c = sc(await call("post_comment", { demand_id: D1, content: "Texto" })).confirmation;
    expect(c.details).toMatchObject({ channel: "general", channel_defaulted: true, audience: AUDIENCE.general });
    expect(c.reach).toMatch(/canal não informado: vale o Geral/);
    expect(c.reach).toMatch(/incluindo solicitantes/);
  });

  it("solicitante ou pessoa fora do quadro no canal interno: recusa sem pedir confirmação", async () => {
    for (const role of ["requester", null]) {
      const w = world({ role });
      const r = await call("post_comment", { demand_id: D1, content: "Texto", internal: true });
      expect(sc(r).domain_code, String(role)).toBe("PERMISSION_DENIED");
      expect(sc(r).confirmation).toBeUndefined();
      expect(w.writes()).toEqual([]);
    }
    world({ role: "requester" });
    expect(sc(await call("post_comment", { demand_id: D1, content: "Texto" })).domain_code).toBe("CONFIRMATION_REQUIRED");
  });

  it("texto em branco e canais contraditórios: recusados antes de qualquer leitura", async () => {
    const w = world();
    for (const args of [{ content: " \n\t " }, { content: "Texto", channel: "general", internal: true }]) {
      const r = await call("post_comment", { demand_id: D1, ...args });
      expect(sc(r).domain_code).toBe("VALIDATION");
      expect(sc(r).detail).toMatch(/Nada foi publicado/);
    }
    expect(w.calls).toEqual([]);
  });

  it("demanda na lixeira ou invisível: recusa sem confirmação e sem gravação", async () => {
    let w = world({ demand: { id: D1, title: "Demanda fictícia", board_id: BOARD, team_id: TEAM, created_by: OTHER, archived: true, status: { name: "Fazendo" } } });
    expect(sc(await call("post_comment", { demand_id: D1, content: "Texto" })).domain_code).toBe("VALIDATION");
    expect(w.writes()).toEqual([]);
    w = world({ demand: null });
    const r = await call("post_comment", { demand_id: D1, content: "Texto" });
    expect(sc(r).domain_code).toBe("NOT_FOUND");
    expect(sc(r).confirmation).toBeUndefined();
    expect(w.writes()).toEqual([]);
  });

  it("confirmada, cria um comentário do tipo comment no canal pedido; repetir a mesma confirmação devolve o mesmo", async () => {
    const w = world();
    const args = { demand_id: D1, content: " Texto confirmado ", channel: "internal" };
    const token = sc(await call("post_comment", args)).confirmation.token;
    const before = w.rows.length;
    const first = await call("post_comment", { ...args, confirmation_token: token });
    expect(first.isError, JSON.stringify(sc(first))).toBeFalsy();
    expect(sc(first)).toMatchObject({
      success: true, operation: "create", channel: "internal", audience: AUDIENCE.internal, intent: "confirmation",
      comment: { content: "Texto confirmado", interaction_type: "comment", channel: "internal", user_id: ME, demand_id: D1 },
      destination: { demand_id: D1, demand_title: "Demanda fictícia", board_id: BOARD },
      idempotency: { protected: true, replayed: false },
    });
    const again = await call("post_comment", { ...args, confirmation_token: token });
    const third = await call("post_comment", { ...args, confirmation_token: token });
    for (const r of [again, third]) {
      expect(sc(r).comment.id).toBe(sc(first).comment.id);
      expect(sc(r).idempotency.replayed).toBe(true);
    }
    expect(w.rows.length).toBe(before + 1);
    const sent = w.writes().map((c) => c.steps.find((s) => s[0] === "args")![1]);
    expect(new Set(sent.map((a) => a.p_idempotency_key)).size).toBe(1);
    expect(sent[0].p_idempotency_key).toMatch(/^confirmed-[0-9a-f]{40}$/);
    expect(sent[0].p_idempotency_key).not.toContain(token);
    expect(sent[0].p_args.row).toEqual({ demand_id: D1, content: "Texto confirmado", interaction_type: "comment", channel: "internal" });
  });

  it("a confirmação de um texto não publica outro texto, outro canal nem em outra demanda", async () => {
    const w = world();
    const args = { demand_id: D1, content: "Texto A", channel: "internal" };
    const token = sc(await call("post_comment", args)).confirmation.token;
    for (const changed of [{ content: "Texto B" }, { channel: "general" }, { internal: true, channel: undefined }]) {
      const r = await call("post_comment", { ...args, ...changed, confirmation_token: token });
      expect(sc(r).domain_code).toBe("CONFIRMATION_REQUIRED");
    }
    expect(w.writes()).toEqual([]);
  });

  it("com idempotency_key a publicação é reconhecida também depois de uma nova confirmação", async () => {
    const w = world();
    const args = { demand_id: D1, content: "Texto com chave", idempotency_key: "chave-de-teste-0001" };
    const a = await confirmed("post_comment", args);
    const b = await confirmed("post_comment", args);
    expect(sc(a)).toMatchObject({ intent: "idempotency_key", idempotency: { key: "chave-de-teste-0001", replayed: false } });
    expect(sc(b).comment.id).toBe(sc(a).comment.id);
    expect(sc(b).idempotency.replayed).toBe(true);
    expect(sc(a).warnings).toEqual([]);
    expect(w.rows.filter((r) => r.content === "Texto com chave")).toHaveLength(1);
    const other = await confirmed("post_comment", { ...args, content: "Outro texto" });
    expect(sc(other).domain_code).toBe("CONFLICT");
  });

  it("duas confirmações distintas do mesmo texto, sem chave, são duas intenções — e a resposta avisa", async () => {
    const w = world();
    const args = { demand_id: D1, content: "Texto repetido de propósito" };
    const a = await confirmed("post_comment", args);
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 2000);
    const b = await confirmed("post_comment", args);
    vi.useRealTimers();
    expect(sc(a).warnings.join(" ")).toMatch(/mesma confirmação/);
    expect(sc(b).comment.id).not.toBe(sc(a).comment.id);
    expect(w.rows.filter((r) => r.content === args.content)).toHaveLength(2);
  });

  it("o handler, sem passar pela confirmação, não publica", async () => {
    const w = world();
    const r = await (postCommentTool as any).handler({ demand_id: D1, content: "Texto" }, ctxOf());
    expect(sc(r).domain_code).toBe("UNSUPPORTED");
    expect(w.writes()).toEqual([]);
  });
});

describe("MCP-30 — delete_comment: só comentário, só do autor, sem tocar em eventos", () => {
  it("evento do histórico: recusado sem confirmação e sem gravação, mesmo sendo da própria conta", async () => {
    const w = world();
    for (const n of [3, 4]) {
      const r = await call("delete_comment", { comment_id: uid(100 + n) });
      expect(sc(r).domain_code).toBe("VALIDATION");
      expect(sc(r).detail).toMatch(/evento do histórico/);
      expect(sc(r).confirmation).toBeUndefined();
    }
    expect(w.writes()).toEqual([]);
    expect(w.rows).toHaveLength(5);
  });

  it("comentário de outra pessoa: PERMISSION_DENIED, sem confirmação", async () => {
    const w = world({ role: "admin" });
    const r = await call("delete_comment", { comment_id: uid(105) });
    expect(sc(r).domain_code).toBe("PERMISSION_DENIED");
    expect(sc(r).confirmation).toBeUndefined();
    expect(w.writes()).toEqual([]);
  });

  it("o próprio comentário: a confirmação mostra texto e canal; a exclusão leva tipo e autoria e só afeta aquele registro", async () => {
    const w = world({ files: [{ id: uid(900), interaction_id: uid(102) }] });
    const first = await call("delete_comment", { comment_id: uid(102) });
    expect(sc(first).confirmation.target).toMatchObject({ type: "o comentário", id: uid(102), label: "Custo interno fictício · canal Interno" });
    expect(sc(first).confirmation.reach).toMatch(/eventos do histórico e as outras mensagens não mudam/);
    const done = await call("delete_comment", { comment_id: uid(102), confirmation_token: sc(first).confirmation.token });
    expect(sc(done)).toMatchObject({
      success: true, operation: "delete", deleted_id: uid(102), effect: "confirmed", deleted_count: 1, demand_id: D1, attachments_kept: 1,
      comment: { id: uid(102), channel: "internal", interaction_type: "comment" },
    });
    expect(sc(done).warnings.join(" ")).toMatch(/continuam na demanda/);
    expect(JSON.stringify(sc(done))).not.toContain("Custo interno");
    const del = w.writes()[0].steps;
    expect(del).toContainEqual(["eq", "interaction_type", "comment"]);
    expect(del).toContainEqual(["eq", "user_id", ME]);
    expect(w.rows.map((r) => r.id)).toEqual([uid(101), uid(103), uid(104), uid(105)]);
  });

  it("repetir não declara outra exclusão", async () => {
    world();
    expect(sc(await confirmed("delete_comment", { comment_id: uid(101) })).success).toBe(true);
    const again = await confirmed("delete_comment", { comment_id: uid(101) });
    expect(sc(again)).toMatchObject({ domain_code: "NOT_FOUND", effect: "none" });
  });

  it("se a exclusão não afeta linha (recusa das políticas ou registro alterado depois da confirmação), nada é declarado", async () => {
    const w = world();
    const token = sc(await call("delete_comment", { comment_id: uid(101) })).confirmation.token;
    w.state.refuseDelete = true;
    const r = await call("delete_comment", { comment_id: uid(101), confirmation_token: token });
    expect(sc(r)).toMatchObject({ domain_code: "NOT_FOUND", effect: "none" });
    expect(w.rows).toHaveLength(5);
  });
});
