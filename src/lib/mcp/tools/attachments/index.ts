import { defineTool } from "@lovable.dev/mcp-js";
import { openPage, zPage } from "../../_shared/pagination";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { ok, okDeleted, err, fromPgError, requireAuth, type ErrorCode } from "../../_shared/envelope";
import { affectedRow, noEffect } from "../../_shared/effect";
import { zUuid } from "../../_shared/zod-common";

export const listAttachmentsTool = defineTool({
  name: "list_attachments",
  title: "List attachments",
  description: "List file attachments on a demand (metadata only), newest first. Paginated: read `has_more` and send `next_cursor` as `cursor` (same filters) for the next page.",
  inputSchema: { demand_id: zUuid, ...zPage() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ demand_id, limit, cursor, include_total }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const opened = openPage({
      tool: "list_attachments", table: "demand_attachments", sort: { column: "created_at", ascending: false },
      userId: ctx.getUserId(), filters: { demand_id }, input: { limit, cursor, include_total },
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;
    let q = sb(ctx).from("demand_attachments").select("id, demand_id, file_name, file_path, file_size, file_type, uploaded_by, created_at", { count: page.countMode }).eq("demand_id", demand_id);
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("attachments", data ?? [], { total: count });
  },
});

export const getAttachmentUrlTool = defineTool({
  name: "get_attachment_url",
  title: "Get attachment download URL",
  description: "Generate a short-lived signed URL to download an attachment.",
  inputSchema: { attachment_id: zUuid, expires_in_seconds: z.number().int().min(60).max(3600).optional() },
  annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false },
  handler: async ({ attachment_id, expires_in_seconds }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const { data: att, error } = await client.from("demand_attachments").select("file_path, file_name").eq("id", attachment_id).maybeSingle();
    if (error) return fromPgError(error);
    if (!att) return err("NOT_FOUND", "Attachment not found");
    const { data: signed, error: sErr } = await client.storage.from("demand-attachments").createSignedUrl(att.file_path, expires_in_seconds ?? 600);
    if (sErr) return err("DB_ERROR", sErr.message);
    return ok({ url: signed.signedUrl, file_name: att.file_name, expires_in: expires_in_seconds ?? 600 });
  },
});

const BUCKET = "demand-attachments";
type ObjectStep = "removed" | "already_absent" | "kept_shared" | "pending" | "unverified";

/**
 * Estado real do arquivo de um anexo, pela função de banco attachment_object_state
 * (docs/mcp/sql/MCP-13-*.sql). Ela só responde a quem enviou o anexo e é a única fonte
 * confiável: pelas regras do armazenamento, uma remoção recusada volta sem erro e um arquivo
 * invisível parece inexistente. Sem a função, nada é removido.
 */
async function objectState(client: ReturnType<typeof sb>, attachmentId: string) {
  const { data, error } = await client.rpc("attachment_object_state", { p_attachment_id: attachmentId });
  if (error) return { error };
  const d = data as { object_exists?: unknown; other_references?: unknown } | null;
  if (!d || typeof d.object_exists !== "boolean") return { state: null };
  return { state: { exists: d.object_exists, others: Number(d.other_references ?? 0) } };
}

/** Recusa ou pendência com o que já foi concluído e como retomar; o registro do anexo é sempre mantido. */
function stageFailure(
  code: ErrorCode,
  detail: string,
  x: { attachmentId: string; failedStep: "object_check" | "object" | "record"; object: ObjectStep; effect: "none" | "partial" | "unverified" },
) {
  // Só a pendência de retomada (parte concluída) pede repetição; falha de conferência não induz nova tentativa.
  const resumable = code === "PARTIAL_RESULT";
  const out = err(code, detail, resumable ? {
    retryable: true,
    recovery: ["Repetir delete_attachment com o mesmo attachment_id", "Conferir o anexo com list_attachments"],
    hint: "O registro do anexo foi mantido para permitir a retomada. Repetir a mesma chamada é seguro: ela confere o estado antes de agir.",
  } : {
    recovery: ["Conferir o anexo com list_attachments", "Informar o request_id ao suporte do SoMA+"],
    hint: "O registro do anexo foi mantido. Não repita a mesma chamada automaticamente.",
  });
  return {
    ...out,
    structuredContent: {
      ...out.structuredContent,
      effect: x.effect,
      attachment_id: x.attachmentId,
      failed_step: x.failedStep,
      steps: { object: x.object, record: "pending" as const },
      resume: { tool: "delete_attachment", arguments: { attachment_id: x.attachmentId }, safe_to_retry: true },
    },
  };
}

function stateFailure(e: { code?: string; message?: string }, attachmentId: string, object: ObjectStep) {
  if (e.code === "PGRST202" || e.code === "42883") {
    const out = err("UNSUPPORTED", "A função de conferência do arquivo (attachment_object_state) não está instalada no banco; sem ela a exclusão não é feita.");
    return { ...out, structuredContent: { ...out.structuredContent, effect: "none" as const } };
  }
  return object === "unverified"
    ? stageFailure("PARTIAL_RESULT", "A remoção foi enviada ao armazenamento, mas o estado do arquivo não pôde ser conferido. O registro foi mantido.", { attachmentId, failedStep: "object_check", object, effect: "unverified" })
    : stageFailure("DB_ERROR", "Não foi possível conferir o estado do arquivo. Nada foi removido.", { attachmentId, failedStep: "object_check", object, effect: "none" });
}

export const deleteAttachmentTool = defineTool({
  name: "delete_attachment",
  title: "Delete attachment",
  description: "Delete an attachment in two verified steps: remove the stored file, then the database record. Only the uploader can delete. On failure the record is kept and the response says which step completed (`steps`) and how to resume; repeating the same call is safe. A file still used by another record is kept.",
  inputSchema: { attachment_id: zUuid },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ attachment_id }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);

    // Alvo: lido com as políticas da conta; invisível e inexistente recebem a mesma recusa.
    const read = await client.from("demand_attachments")
      .select("id, demand_id, file_name, file_path, uploaded_by").eq("id", attachment_id).maybeSingle();
    if (read.error) return fromPgError(read.error);
    const att = read.data;
    if (!att) return noEffect("o anexo");

    // Permissão: a mesma do banco e do armazenamento — só quem enviou exclui.
    if (att.uploaded_by !== ctx.getUserId()) {
      const out = err("PERMISSION_DENIED", "Só quem enviou o anexo pode excluí-lo.", {
        recovery: ["Pedir a exclusão a quem enviou o anexo"], hint: "Nenhum dado foi alterado. Não repita a chamada automaticamente.",
      });
      return { ...out, structuredContent: { ...out.structuredContent, effect: "none" as const } };
    }

    const before = await objectState(client, attachment_id);
    if (before.error) return stateFailure(before.error, attachment_id, "pending");
    if (!before.state) return noEffect("o anexo");

    // Etapa 1 — arquivo. Só é pedido ao armazenamento quando existe e nenhum outro registro o usa.
    let object: ObjectStep;
    const warnings: string[] = [];
    if (before.state.others > 0) {
      object = "kept_shared";
      warnings.push("O arquivo foi mantido no armazenamento porque outro registro (solicitação ou anexo) ainda o usa; só o registro deste anexo foi excluído.");
    } else if (!before.state.exists) {
      object = "already_absent";
      warnings.push("O arquivo já não estava no armazenamento (etapa concluída em uma tentativa anterior ou arquivo ausente); o registro foi reconciliado.");
    } else {
      let failure: string | null = null;
      try {
        const removal = await client.storage.from(BUCKET).remove([att.file_path]);
        if (removal.error) failure = removal.error.message || "erro do armazenamento";
      } catch (e) {
        failure = e instanceof Error ? e.message : "falha de comunicação com o armazenamento";
      }
      if (failure) {
        return stageFailure("DB_ERROR", `O armazenamento não removeu o arquivo (${failure}). O anexo continua disponível.`, { attachmentId: attachment_id, failedStep: "object", object: "pending", effect: "none" });
      }
      // A resposta do armazenamento não basta: uma remoção recusada pelas regras volta sem erro.
      const after = await objectState(client, attachment_id);
      if (after.error || !after.state) return stateFailure(after.error ?? {}, attachment_id, "unverified");
      if (after.state.exists) {
        return stageFailure("PERMISSION_DENIED", "O armazenamento respondeu sem erro, mas o arquivo continua lá: a remoção não é permitida para esta conta. O anexo continua disponível.", { attachmentId: attachment_id, failedStep: "object", object: "pending", effect: "none" });
      }
      object = "removed";
    }

    // Etapa 2 — registro, conferido pela linha que volta.
    const del = await client.from("demand_attachments").delete().eq("id", attachment_id).select("id");
    const row = del.error ? null : affectedRow(del.data);
    if (!row) {
      if (object === "kept_shared") return del.error ? fromPgError(del.error) : noEffect("o anexo");
      return stageFailure(
        "PARTIAL_RESULT",
        "O arquivo não está mais no armazenamento, mas o registro do anexo não foi excluído. O registro fica como pendência: a próxima chamada só conclui a exclusão do registro.",
        { attachmentId: attachment_id, failedStep: "record", object, effect: "partial" },
      );
    }
    return okDeleted(attachment_id, { warnings }, {
      steps: { object, record: "deleted" },
      resumed: object === "already_absent",
      attachment: { id: att.id, demand_id: att.demand_id, file_name: att.file_name },
    });
  },
});

export const requestAttachmentUploadTool = defineTool({
  name: "request_attachment_upload",
  title: "Request attachment upload URL",
  description: "Reserve an attachment record and return a short-lived signed upload URL. After PUT, call `confirm_attachment_upload`.",
  inputSchema: {
    demand_id: zUuid,
    file_name: z.string().min(1).max(400),
    content_type: z.string().min(1).max(200),
    file_size: z.number().int().min(0).max(50 * 1024 * 1024),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  handler: async ({ demand_id, file_name, content_type, file_size }, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const client = sb(ctx);
    const path = `${ctx.getUserId()}/${demand_id}/${crypto.randomUUID()}-${file_name}`;
    const { data: signed, error: sErr } = await client.storage.from("demand-attachments").createSignedUploadUrl(path);
    if (sErr) return err("DB_ERROR", sErr.message);
    return ok({
      upload_url: signed.signedUrl,
      storage_path: path,
      file_name, content_type, file_size,
      instructions: "PUT the file bytes to `upload_url`, then call `confirm_attachment_upload` with the returned storage_path.",
    });
  },
});

export const confirmAttachmentUploadTool = defineTool({
  name: "confirm_attachment_upload",
  title: "Confirm attachment upload",
  description: "Persist a completed upload as a demand_attachments record.",
  inputSchema: {
    demand_id: zUuid,
    storage_path: z.string().min(1),
    file_name: z.string().min(1),
    content_type: z.string().min(1),
    file_size: z.number().int().min(0),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { data, error } = await sb(ctx).from("demand_attachments").insert({
      demand_id: input.demand_id,
      file_path: input.storage_path,
      file_name: input.file_name,
      file_type: input.content_type,
      file_size: input.file_size,
      uploaded_by: ctx.getUserId(),
    }).select().maybeSingle();
    if (error) return fromPgError(error);
    return ok({ success: true, attachment: data });
  },
});
