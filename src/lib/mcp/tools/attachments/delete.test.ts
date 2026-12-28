import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteAttachmentTool } from "./index";
import { sb } from "../../_shared/supabase";
import { RESTRICTED_TOOLS } from "../../_shared/restrictions";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/**
 * MCP-13 — exclusão de anexos recuperável.
 *
 * Banco e armazenamento em memória com as regras do produto: só quem enviou o anexo exclui o
 * registro; a função attachment_object_state diz, só para quem enviou, se o arquivo ainda existe
 * e quantos outros registros usam o mesmo caminho. Cada falha pode ser ligada e desligada para
 * exercitar a retomada.
 */

const USER = "10000000-0000-4000-8000-000000000131";
const OTHER_USER = "10000000-0000-4000-8000-000000000132";
const DEMAND = "d0000013-0000-4000-8000-000000000001";
const MINE = "a0000013-0000-4000-8000-000000000001";
const NEIGHBOUR = "a0000013-0000-4000-8000-000000000002";
const THEIRS = "a0000013-0000-4000-8000-000000000003";
const INVISIBLE = "a0000013-0000-4000-8000-000000000004";
const MISSING = "a0000013-0000-4000-8000-000000000404";
const path = (id: string, owner = USER) => `${owner}/${DEMAND}/${id}-arquivo.txt`;

const ctx = { isAuthenticated: () => true, getUserId: () => USER, getToken: () => "token-sintetico" } as any;
const run = (id: string = MINE) => deleteAttachmentTool.handler({ attachment_id: id }, ctx) as Promise<any>;

type Opts = {
  storageError?: boolean; storageThrows?: boolean; storageNoop?: boolean;
  deleteError?: boolean; deleteNoRow?: boolean; readError?: boolean;
  noFunction?: boolean; stateErrorOnCall?: number;
};

function mockDb(opts: Opts = {}) {
  const attachments = [
    { id: MINE, demand_id: DEMAND, file_name: "arquivo.txt", file_path: path(MINE), uploaded_by: USER, visible: true },
    { id: NEIGHBOUR, demand_id: DEMAND, file_name: "vizinho.txt", file_path: path(NEIGHBOUR), uploaded_by: USER, visible: true },
    { id: THEIRS, demand_id: DEMAND, file_name: "de-outra-pessoa.txt", file_path: path(THEIRS, OTHER_USER), uploaded_by: OTHER_USER, visible: true },
    { id: INVISIBLE, demand_id: DEMAND, file_name: "outra-equipe.txt", file_path: path(INVISIBLE, OTHER_USER), uploaded_by: OTHER_USER, visible: false },
  ];
  const requestRefs: string[] = [];
  const objects = new Set(attachments.map((a) => a.file_path));
  const log: string[] = [];
  let stateCalls = 0;

  const resolve = (table: string, steps: any[][]) => {
    if (table !== "demand_attachments") throw new Error(`Tabela não prevista: ${table}`);
    const id = steps.find(([k, c]) => k === "eq" && c === "id")?.[1 + 1];
    const single = steps.some(([k]) => k === "maybeSingle");
    if (steps.some(([k]) => ["update", "insert", "upsert"].includes(k))) throw new Error("Gravação não prevista");
    if (steps.some(([k]) => k === "delete")) {
      log.push("delete");
      if (!id) throw new Error("Exclusão sem alvo");
      if (opts.deleteError) return { data: null, error: { code: "XX000", message: "falha simulada do banco" } };
      const i = attachments.findIndex((a) => a.id === id && a.visible && a.uploaded_by === USER);
      if (opts.deleteNoRow || i < 0) return { data: single ? null : [], error: null };
      const [gone] = attachments.splice(i, 1);
      return { data: single ? { id: gone.id } : [{ id: gone.id }], error: null };
    }
    log.push("read");
    if (opts.readError) return { data: null, error: { code: "XX000", message: "falha simulada da leitura" } };
    const rows = attachments.filter((a) => a.visible && (!id || a.id === id)).map(({ visible: _v, ...r }) => r);
    return { data: single ? rows[0] ?? null : rows, error: null };
  };
  const from = (table: string) => {
    const steps: any[][] = [];
    const chain: any = new Proxy({}, {
      get(_t, key) {
        if (key === "then") return (res: any, rej: any) => Promise.resolve().then(() => resolve(table, steps)).then(res, rej);
        return (...a: any[]) => { steps.push([key, ...a]); return chain; };
      },
    });
    return chain;
  };
  const rpc = async (name: string, args: any) => {
    if (name !== "attachment_object_state") throw new Error(`Função não prevista: ${name}`);
    log.push("state");
    stateCalls += 1;
    if (opts.noFunction) return { data: null, error: { code: "PGRST202", message: "Could not find the function public.attachment_object_state" } };
    if (opts.stateErrorOnCall === stateCalls) return { data: null, error: { code: "XX000", message: "falha simulada da conferência" } };
    const a = attachments.find((x) => x.id === args.p_attachment_id && x.uploaded_by === USER);
    if (!a) return { data: null, error: null };
    const others = attachments.filter((x) => x.file_path === a.file_path && x.id !== a.id).length + requestRefs.filter((p) => p === a.file_path).length;
    return { data: { object_exists: objects.has(a.file_path), other_references: others }, error: null };
  };
  const storage = {
    from: (bucket: string) => ({
      remove: async (paths: string[]) => {
        if (bucket !== "demand-attachments") throw new Error(`Bucket não previsto: ${bucket}`);
        log.push(`remove:${paths.join(",")}`);
        if (opts.storageThrows) throw new Error("rede indisponível (simulado)");
        if (opts.storageError) return { data: null, error: { message: "falha simulada do armazenamento" } };
        if (opts.storageNoop) return { data: [], error: null };
        const removed = paths.filter((p) => objects.delete(p));
        return { data: removed.map((name) => ({ name })), error: null };
      },
    }),
  };
  vi.mocked(sb).mockReturnValue({ from, rpc, storage } as any);
  const has = (id: string) => attachments.some((a) => a.id === id);
  return { attachments, objects, requestRefs, log, opts, has };
}

const removals = (log: string[]) => log.filter((l) => l.startsWith("remove:"));
const strip = (r: any) => { const { generated_at: _g, ...rest } = r.structuredContent ?? {}; return { isError: r.isError === true, text: r.content?.[0]?.text, ...rest }; };

afterEach(() => vi.clearAllMocks());

describe("MCP-13 — delete_attachment", () => {
  it("segue suspensa enquanto a migração da função de conferência não é instalada", () => {
    expect(RESTRICTED_TOOLS.delete_attachment?.issue).toBe("MCP-13");
    expect(RESTRICTED_TOOLS.delete_attachment?.reason).toMatch(/docs\/mcp\/sql\/MCP-13/);
  });

  it("remove o arquivo, confere que ele saiu e só então exclui o registro", async () => {
    const db = mockDb();
    const r = await run();
    expect(r.isError).not.toBe(true);
    expect(db.log).toEqual(["read", "state", `remove:${path(MINE)}`, "state", "delete"]);
    expect(r.structuredContent).toMatchObject({
      success: true, operation: "delete", deleted_id: MINE, effect: "confirmed",
      steps: { object: "removed", record: "deleted" }, resumed: false,
    });
    expect(db.has(MINE)).toBe(false);
    expect(db.objects.has(path(MINE))).toBe(false);
    // Nenhum outro arquivo ou registro foi tocado.
    expect(db.objects.has(path(NEIGHBOUR))).toBe(true);
    expect(db.has(NEIGHBOUR)).toBe(true);
  });

  for (const [label, key] of [["devolve erro", "storageError"], ["lança exceção", "storageThrows"]] as const) {
    it(`etapa 1 falha (armazenamento ${label}): nada é excluído, a resposta permite retomar e a retomada conclui`, async () => {
      const db = mockDb({ [key]: true });
      const r = await run();
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toMatchObject({
        success: false, effect: "none", attachment_id: MINE, failed_step: "object",
        steps: { object: "pending", record: "pending" },
        resume: { tool: "delete_attachment", arguments: { attachment_id: MINE }, safe_to_retry: true },
      });
      expect(db.log).not.toContain("delete");
      expect(db.has(MINE)).toBe(true);
      expect(db.objects.has(path(MINE))).toBe(true);

      db.opts[key] = false;
      const again = await run();
      expect(again.structuredContent).toMatchObject({ success: true, effect: "confirmed", steps: { object: "removed", record: "deleted" } });
      expect(db.has(MINE)).toBe(false);
      expect(db.objects.has(path(MINE))).toBe(false);
    });
  }

  it("armazenamento responde sem erro mas não remove (regra de leitura ausente): não confirma e mantém o registro", async () => {
    const db = mockDb({ storageNoop: true });
    const r = await run();
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, effect: "none", failed_step: "object", steps: { object: "pending", record: "pending" } });
    expect(db.log).not.toContain("delete");
    expect(db.has(MINE)).toBe(true);
  });

  it("etapa 2 falha (banco, depois de o arquivo sair): registra a etapa concluída e a nova tentativa reconcilia sem tocar em outro arquivo", async () => {
    const db = mockDb({ deleteError: true });
    const r = await run();
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      success: false, error_code: "PARTIAL_RESULT", effect: "partial", attachment_id: MINE, failed_step: "record",
      steps: { object: "removed", record: "pending" },
      resume: { tool: "delete_attachment", arguments: { attachment_id: MINE }, safe_to_retry: true },
    });
    expect(db.objects.has(path(MINE))).toBe(false);
    expect(db.has(MINE)).toBe(true);

    db.opts.deleteError = false;
    db.log.length = 0;
    const again = await run();
    expect(again.structuredContent).toMatchObject({
      success: true, deleted_id: MINE, effect: "confirmed", steps: { object: "already_absent", record: "deleted" }, resumed: true,
    });
    expect(again.structuredContent.warnings.join(" ")).toMatch(/já não estava/);
    // A retomada não pede nenhuma remoção ao armazenamento.
    expect(removals(db.log)).toEqual([]);
    expect(db.has(MINE)).toBe(false);
    expect(db.objects.has(path(NEIGHBOUR))).toBe(true);
    expect(db.objects.has(path(THEIRS, OTHER_USER))).toBe(true);
    expect(db.has(NEIGHBOUR)).toBe(true);
  });

  it("etapa 2 sem linha afetada depois de o arquivo sair também vira pendência, nunca sucesso", async () => {
    const db = mockDb({ deleteNoRow: true });
    const r = await run();
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "PARTIAL_RESULT", effect: "partial", steps: { object: "removed", record: "pending" } });
    expect(db.has(MINE)).toBe(true);
  });

  it("conferência falha depois da remoção: não exclui o registro às cegas e a retomada reconcilia", async () => {
    const db = mockDb({ stateErrorOnCall: 2 });
    const r = await run();
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "PARTIAL_RESULT", effect: "unverified", failed_step: "object_check", steps: { object: "unverified", record: "pending" } });
    expect(db.log).not.toContain("delete");
    expect(db.has(MINE)).toBe(true);

    const again = await run();
    expect(again.structuredContent).toMatchObject({ success: true, steps: { object: "already_absent", record: "deleted" }, resumed: true });
    expect(removals(db.log)).toHaveLength(1);
  });

  it("arquivo usado por uma solicitação: exclui só o registro, mantém o arquivo e avisa", async () => {
    const db = mockDb();
    db.requestRefs.push(path(MINE));
    const r = await run();
    expect(r.structuredContent).toMatchObject({ success: true, effect: "confirmed", steps: { object: "kept_shared", record: "deleted" } });
    expect(r.structuredContent.warnings.join(" ")).toMatch(/mantido/);
    expect(removals(db.log)).toEqual([]);
    expect(db.objects.has(path(MINE))).toBe(true);
    expect(db.has(MINE)).toBe(false);
  });

  it("arquivo usado por outro registro de anexo: o arquivo do outro não é apagado", async () => {
    const db = mockDb();
    db.attachments.find((a) => a.id === NEIGHBOUR)!.file_path = path(MINE);
    const r = await run();
    expect(r.structuredContent).toMatchObject({ success: true, steps: { object: "kept_shared", record: "deleted" } });
    expect(removals(db.log)).toEqual([]);
    expect(db.objects.has(path(MINE))).toBe(true);
    expect(db.has(NEIGHBOUR)).toBe(true);
  });

  it("anexo enviado por outra pessoa: recusa sem conferir nem tocar no armazenamento", async () => {
    const db = mockDb();
    const r = await run(THEIRS);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "PERMISSION_DENIED", effect: "none" });
    expect(db.log).toEqual(["read"]);
    expect(db.has(THEIRS)).toBe(true);
  });

  it("anexo invisível e anexo inexistente recebem a mesma recusa, sem tocar em nada", async () => {
    const db = mockDb();
    const hidden = await run(INVISIBLE);
    const absent = await run(MISSING);
    expect(hidden.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(strip(hidden)).toEqual(strip(absent));
    expect(db.log).toEqual(["read", "read"]);
    expect(db.attachments).toHaveLength(4);
    expect(db.objects.size).toBe(4);
  });

  it("função de conferência não instalada: recusa antes de qualquer remoção", async () => {
    const db = mockDb({ noFunction: true });
    const r = await run();
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "UNSUPPORTED", effect: "none" });
    expect(db.log).toEqual(["read", "state"]);
    expect(db.has(MINE)).toBe(true);
    expect(db.objects.has(path(MINE))).toBe(true);
  });

  it("conferência inicial falha: nada é removido", async () => {
    const db = mockDb({ stateErrorOnCall: 1 });
    const r = await run();
    expect(r.structuredContent).toMatchObject({ success: false, effect: "none", failed_step: "object_check" });
    expect(db.log).toEqual(["read", "state"]);
  });

  it("falha da leitura do anexo aparece como erro", async () => {
    const db = mockDb({ readError: true });
    const r = await run();
    expect(r.isError).toBe(true);
    expect(db.log).toEqual(["read"]);
  });

  it("repetir depois de concluir registra uma única remoção", async () => {
    const db = mockDb();
    await run();
    const again = await run();
    expect(again.structuredContent).toMatchObject({ success: false, error_code: "NOT_FOUND", effect: "none" });
    expect(removals(db.log)).toHaveLength(1);
    expect(db.log.filter((l) => l === "delete")).toHaveLength(1);
  });

  it("sem autenticação nada é consultado", async () => {
    const db = mockDb();
    const r: any = await deleteAttachmentTool.handler({ attachment_id: MINE }, { isAuthenticated: () => false, getUserId: () => null } as any);
    expect(r.structuredContent).toMatchObject({ success: false, error_code: "PERMISSION_DENIED" });
    expect(db.log).toEqual([]);
  });
});
