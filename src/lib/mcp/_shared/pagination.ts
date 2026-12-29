/**
 * MCP-17 — paginação estável das listas.
 *
 * Contrato de entrada: `limit` (tamanho da página) e `cursor` (continuação devolvida pela página anterior).
 * Contrato de saída: `returned_count`, `limit`, `has_more`, `next_cursor` e, só quando pedido e confiável,
 * `total_count`. `count` continua saindo com o tamanho da página, para quem já lia esse campo.
 *
 * A leitura continua pela chave da última linha (campo de negócio + ID), nunca por posição: uma linha
 * criada ou removida entre duas páginas não desloca as demais, e empates no campo de negócio são
 * desfeitos pelo ID. Lê-se uma linha além da página para saber se há mais, sem contar.
 *
 * O cursor é opaco para o cliente, mas não é segredo nem autorização: guarda só a posição e a
 * impressão digital de ferramenta, conta, ordenação e filtros. Toda página é lida de novo com as
 * políticas da conta. Mudou um filtro, a ferramenta ou a conta: o cursor é recusado.
 *
 * A paginação do catálogo (`tools/list`) é do protocolo e não passa por aqui.
 */
import { z } from "zod";
import type { Row, TableName } from "./supabase";
import { err, ok, type EnvelopeExtras } from "./envelope";

export const MAX_PAGE = 200;
/** Padrão das listas que antes não tinham limite. */
export const DEFAULT_PAGE = 200;
const CURSOR_VERSION = 1;

const LIMIT_TEXT = "Page size. The response reports has_more and next_cursor when more rows exist.";
const CURSOR_TEXT = "Opaque continuation token: send next_cursor from the previous page, with the same filters. Omit for the first page.";

/** Campos de entrada de uma lista paginada. */
export function zPage(max = MAX_PAGE) {
  return {
    limit: z.number().int().min(1).max(max).optional().describe(LIMIT_TEXT),
    cursor: z.string().min(1).max(2048).optional().describe(CURSOR_TEXT),
    include_total: z.boolean().optional()
      .describe("Also count all rows matching the filters (first page only). total_count is omitted when the count is not reliable."),
  };
}
/** Projeção: `summary` traz só os campos para escolher um item; o detalhe vem da ferramenta get_* correspondente. */
export const zView = z.enum(["summary", "full"]).optional()
  .describe("summary = compact rows (ids, names, dates, state); full = every column, as before. Default: full during the transition.");
export type View = "summary" | "full";
export const DEFAULT_VIEW: View = "full";

/** Mantém só os campos da projeção resumida. */
export function project<T extends object, K extends keyof T>(row: T, view: View | undefined, summary: readonly K[]): T | Pick<T, K> {
  if ((view ?? DEFAULT_VIEW) === "full") return row;
  const out = {} as Pick<T, K>;
  for (const k of summary) if (k in row) out[k] = row[k];
  return out;
}

type SortValue = string | number | boolean | null;
type CursorBody = { v: number; f: string; k: [SortValue, string] };
type Sort = { column: string; ascending: boolean };

/** Impressão digital estável (FNV-1a de 64 bits em duas metades). Não é segurança: só detecta troca de filtros. */
function fingerprint(value: unknown): string {
  const text = stable(value);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x811c9dc5) >>> 0;
  }
  return h1.toString(36) + h2.toString(36);
}
export function stable(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}

const b64 = {
  encode: (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  decode: (text: string) => new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))),
};

function decodeCursor(cursor: string): CursorBody | null {
  try {
    const body = JSON.parse(b64.decode(cursor));
    const k = body?.k;
    const okValue = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);
    if (body?.v !== CURSOR_VERSION || typeof body.f !== "string" || !Array.isArray(k) || k.length !== 2 || !okValue(k[0]) || typeof k[1] !== "string" || !k[1]) return null;
    return body as CursorBody;
  } catch {
    return null;
  }
}

/** Valor dentro de um filtro `or`: texto sempre entre aspas (datas e nomes têm vírgula, ponto, parênteses, dois-pontos). */
export function filterValue(v: Exclude<SortValue, null>): string {
  return typeof v === "string" ? `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : String(v);
}

/** Linhas depois de (valor, id) na ordem pedida, com nulos no fim. */
function afterFilter(sort: Sort, [value, id]: [SortValue, string]): string {
  const op = sort.ascending ? "gt" : "lt";
  const tie = `id.${op}.${filterValue(id)}`;
  if (value === null) return `and(${sort.column}.is.null,${tie})`;
  const v = filterValue(value);
  return `${sort.column}.${op}.${v},and(${sort.column}.eq.${v},${tie}),${sort.column}.is.null`;
}

type Pageable<Q> = {
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): Q;
  limit(count: number): Q;
  or(filters: string): Q;
};

export type PageInput = { limit?: number; cursor?: string; include_total?: boolean };

export type Page = {
  /** Tamanho da página pedido. */
  size: number;
  /** Filtro de continuação (sintaxe `or` da API de dados); null na primeira página. */
  after: string | null;
  /** Pedir a contagem completa nesta leitura (só na primeira página, quando `include_total`). */
  countMode: "exact" | undefined;
  /** Ordena por campo de negócio + ID, continua do cursor e lê uma linha além da página. */
  apply<Q extends Pageable<Q>>(query: Q): Q;
  /** Monta a resposta: corta a linha extra, calcula `has_more` e o próximo cursor. */
  close<R extends object, O>(key: string, rows: R[], opts?: {
    map?: (row: R) => O; extras?: EnvelopeExtras; total?: number | null; reverse?: boolean;
    /** Chaves de primeiro nível a mais na resposta (precisam estar no contrato da ferramenta). */
    payload?: Record<string, unknown>;
  }): ReturnType<typeof ok>;
  /** Cursor para continuar depois de uma linha (para listas que montam a própria resposta). */
  cursorAfter(row: object): string;
};

const BAD_CURSOR = (detail: string) => err("VALIDATION", detail, {
  recovery: ["Repetir a consulta sem cursor, a partir da primeira página", "Manter os mesmos filtros entre as páginas"],
});

/**
 * Abre uma página. `filters` são todos os argumentos que mudam o conjunto ou a ordem das linhas
 * (nunca `limit`, `cursor`, `view` ou `include_total`): entram na impressão digital do cursor.
 */
export function openPage<T extends TableName>(spec: {
  tool: string;
  /** Tabela da coluna de ordenação: o nome da coluna é conferido com o esquema. */
  table: T;
  sort: { column: keyof Row<T> & string; ascending: boolean };
  userId: string | null | undefined;
  filters: Record<string, unknown>;
  input: PageInput;
  defaultLimit?: number;
}): { error: ReturnType<typeof err> } | { page: Page } {
  return openPageOn({ ...spec, sort: spec.sort });
}

/** Igual a `openPage`, para leituras que não vêm de uma tabela (função de banco). */
export function openPageOn(spec: {
  tool: string; sort: Sort; userId: string | null | undefined; filters: Record<string, unknown>; input: PageInput; defaultLimit?: number;
}): { error: ReturnType<typeof err> } | { page: Page } {
  const { sort, input } = spec;
  const size = input.limit ?? spec.defaultLimit ?? DEFAULT_PAGE;
  const print = fingerprint({ t: spec.tool, u: spec.userId ?? null, s: sort, f: spec.filters });
  let after: string | null = null;
  if (input.cursor !== undefined) {
    const body = decodeCursor(input.cursor);
    if (!body) return { error: BAD_CURSOR("O cursor informado não é válido. Use o next_cursor devolvido pela página anterior, sem alterar.") };
    if (body.f !== print) {
      return { error: BAD_CURSOR("O cursor pertence a outra consulta: ferramenta, conta ou filtros mudaram desde a página anterior. Nada foi lido.") };
    }
    after = afterFilter(sort, body.k);
  }
  const cursorAfter = (row: object): string => {
    const r = row as Record<string, unknown>;
    const value = r[sort.column]; const id = r.id;
    if (value === undefined || typeof id !== "string") throw new Error(`pagination: row without "${sort.column}" or "id" (tool ${spec.tool})`);
    return b64.encode(JSON.stringify({ v: CURSOR_VERSION, f: print, k: [value as SortValue, id] } satisfies CursorBody));
  };
  const page: Page = {
    size,
    after,
    countMode: input.include_total && after === null ? "exact" : undefined,
    apply(query) {
      let q = query.order(sort.column, { ascending: sort.ascending, nullsFirst: false })
        .order("id", { ascending: sort.ascending })
        .limit(size + 1);
      if (after) q = q.or(after);
      return q;
    },
    cursorAfter,
    close(key, rows, opts = {}) {
      const has_more = rows.length > size;
      const kept = has_more ? rows.slice(0, size) : rows;
      const next_cursor = has_more ? cursorAfter(kept[kept.length - 1]) : null;
      const items: unknown[] = opts.map ? kept.map(opts.map) : kept;
      if (opts.reverse) items.reverse();
      const warnings = [...(opts.extras?.warnings ?? [])];
      // Quem ainda não envia cursor continua recebendo a primeira página, agora com o aviso de que há mais.
      if (has_more && input.cursor === undefined) warnings.push(`Há mais itens além destes ${kept.length}: continue com cursor = next_cursor, mantendo os mesmos filtros.`);
      return okPage(key, items, {
        ...(opts.payload ?? {}),
        limit: size, has_more, next_cursor,
        // Total só quando foi contado nesta leitura, sem o corte da continuação.
        ...(page.countMode && typeof opts.total === "number" ? { total_count: opts.total } : {}),
      }, { ...opts.extras, warnings });
    },
  };
  return { page };
}

/** Resposta de lista paginada. `count` (tamanho da página) é mantido para clientes anteriores ao cursor. */
export function okPage(
  key: string,
  items: unknown[],
  paging: { limit: number; has_more: boolean; next_cursor: string | null; total_count?: number } & Record<string, unknown>,
  extras: EnvelopeExtras = {},
) {
  return ok({ [key]: items, count: items.length, returned_count: items.length, ...paging }, extras);
}
