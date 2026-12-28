import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_PAGE, filterValue, openPage, openPageOn, project, zPage, type Page } from "./pagination";

const USER = "10000000-0000-4000-8000-000000000001";
type RowT = { id: string; at: string | number | null; name: string };
const sc = (r: any) => r.structuredContent;

/** Lê o filtro de continuação gerado e devolve a posição (valor, id) — independente do código testado. */
function positionOf(after: string, col: string, op: "gt" | "lt"): [string | number | null, string] {
  const unquote = (v: string) => (v.startsWith('"') ? v.slice(1, -1).replace(/\\(["\\])/g, "$1") : Number(v));
  if (after.startsWith("and(")) {
    const m = new RegExp(`^and\\(${col}\\.is\\.null,id\\.${op}\\.(".*")\\)$`, "s").exec(after)!;
    return [null, unquote(m[1]) as string];
  }
  const suffix = `,${col}.is.null`; const prefix = `${col}.${op}.`; const mid = `,and(${col}.eq.`;
  expect(after.startsWith(prefix) && after.endsWith(suffix)).toBe(true);
  const rest = after.slice(prefix.length, -suffix.length);
  const idAt = rest.lastIndexOf(`,id.${op}."`);
  const head = rest.slice(0, idAt);
  const v = head.slice(0, (head.length - mid.length) / 2);
  expect(head).toBe(v + mid + v);
  return [unquote(v), unquote(rest.slice(idAt + `,id.${op}.`.length, -1)) as string];
}

/** Banco em memória com a ordenação do Postgres: campo, nulos no fim, ID no desempate. */
function fakeTable(rows: RowT[], ascending: boolean) {
  const cmp = (a: RowT, b: RowT) => {
    if (a.at === null || b.at === null) return a.at === b.at ? 0 : a.at === null ? 1 : -1;
    return (a.at < b.at ? -1 : a.at > b.at ? 1 : 0) * (ascending ? 1 : -1);
  };
  const sorted = [...rows].sort((a, b) => cmp(a, b) || (a.id < b.id ? -1 : 1) * (ascending ? 1 : -1));
  const state = { after: null as string | null, limit: Infinity, orders: [] as string[] };
  const q = {
    order(column: string, o?: { ascending?: boolean; nullsFirst?: boolean }) { state.orders.push(`${column}:${o?.ascending}:${o?.nullsFirst ?? "-"}`); return q; },
    limit(n: number) { state.limit = n; return q; },
    or(f: string) { state.after = f; return q; },
    run(): RowT[] {
      let out = sorted;
      if (state.after) {
        const [v, id] = positionOf(state.after, "at", ascending ? "gt" : "lt");
        const at = sorted.findIndex((r) => r.id === id && r.at === v);
        // a posição pode ser de uma linha que já saiu: vale a primeira linha depois dela na ordem
        out = at >= 0 ? sorted.slice(at + 1) : sorted.filter((r) => cmp(r, { id, at: v, name: "" }) > 0 || (cmp(r, { id, at: v, name: "" }) === 0 && (ascending ? r.id > id : r.id < id)));
      }
      return out.slice(0, state.limit);
    },
    state,
  };
  return { q, sorted };
}

function open(input: { limit?: number; cursor?: string; include_total?: boolean }, filters: Record<string, unknown> = { board_id: "b1" }, ascending = false, tool = "list_demands", userId = USER) {
  return openPageOn({ tool, sort: { column: "at", ascending }, userId, filters, input, defaultLimit: 50 });
}
const pageOf = (o: ReturnType<typeof open>): Page => { if ("error" in o) throw new Error(sc(o.error).detail); return o.page; };

function walk(rows: RowT[], ascending: boolean, limit: number) {
  const seen: string[] = []; const sizes: number[] = []; let cursor: string | undefined;
  const t = fakeTable(rows, ascending);
  for (let n = 0; n < 5000; n++) {
    const page = pageOf(open({ limit, cursor }, { board_id: "b1" }, ascending));
    const table = fakeTable(rows, ascending);
    const r = sc(page.close("demands", page.apply(table.q).run()));
    expect(table.q.state.orders).toEqual([`at:${ascending}:false`, `id:${ascending}:-`]);
    expect(table.q.state.limit).toBe(limit + 1);
    seen.push(...r.demands.map((d: RowT) => d.id)); sizes.push(r.demands.length);
    expect(r.count).toBe(r.demands.length); expect(r.returned_count).toBe(r.demands.length); expect(r.limit).toBe(limit);
    if (!r.has_more) { expect(r.next_cursor).toBeNull(); break; }
    expect(r.demands.length).toBe(limit);
    cursor = r.next_cursor;
  }
  return { seen, sizes, expected: t.sorted.map((r) => r.id) };
}

// massa fixa: 1.003 linhas, 37 valores distintos (empates), 40 nulos, textos com vírgula, aspas, parênteses e barra
const TEXTS = ['ação', 'Zebra', 'a,b', 'Relatório (v2), "final"', 'barra \\ invertida', '100%', "aspas 'simples'"];
const stamp = (i: number) => `2026-01-${String(1 + (i % 28)).padStart(2, "0")}T10:00:00.${String(100000 + (i % 3)).padStart(6, "0")}+00:00`;
const id = (i: number) => `00000000-0000-4000-8000-${String((i * 7919) % 100000).padStart(12, "0")}`;
const mass = (n: number, kind: "time" | "text" | "number"): RowT[] => Array.from({ length: n }, (_, i) => ({
  id: id(i), name: `linha ${i}`,
  at: i % 25 === 24 ? null : kind === "time" ? stamp(i % 37) : kind === "text" ? TEXTS[i % TEXTS.length] : i % 5,
}));

describe("MCP-17 — paginação por posição", () => {
  for (const kind of ["time", "text", "number"] as const) {
    for (const ascending of [true, false]) {
      for (const limit of [1, 7, 50, 200]) {
        if (limit === 1 && kind !== "time") continue;
        it(`1.003 linhas (${kind}, ${ascending ? "crescente" : "decrescente"}, limit ${limit}): mesma sequência, sem perda nem repetição`, () => {
          const w = walk(mass(1003, kind), ascending, limit);
          expect(w.seen).toEqual(w.expected);
          expect(new Set(w.seen).size).toBe(1003);
          expect(w.sizes.length).toBe(Math.ceil(1003 / limit));
        });
      }
    }
  }

  it("página final exata: 1.000 linhas em páginas de 200 terminam na 5ª, cheia, com has_more falso e sem cursor", () => {
    const w = walk(mass(1000, "time"), false, 200);
    expect(w.sizes).toEqual([200, 200, 200, 200, 200]);
    expect(w.seen).toEqual(w.expected);
  });

  it("lista vazia e lista menor que a página: uma página só, sem cursor", () => {
    for (const n of [0, 3]) {
      const page = pageOf(open({ limit: 10 }));
      const r = sc(page.close("demands", page.apply(fakeTable(mass(n, "time"), false).q).run()));
      expect([r.count, r.returned_count, r.has_more, r.next_cursor, r.partial]).toEqual([n, n, false, null, false]);
    }
  });

  it("filtro de continuação: texto sempre entre aspas e com escape; número sem aspas; nulo vira is.null", () => {
    expect(filterValue('a,b ("x") \\')).toBe('"a,b (\\"x\\") \\\\"');
    expect(filterValue(5)).toBe("5");
    const rows = [{ id: "i-2", at: 'Relatório (v2), "final"', name: "" }, { id: "i-1", at: null, name: "" }];
    const page = pageOf(open({ limit: 1 }, {}, true));
    const first = sc(page.close("demands", rows));
    const next = pageOf(open({ limit: 1, cursor: first.next_cursor }, {}, true));
    expect(next.after).toBe('at.gt."Relatório (v2), \\"final\\"",and(at.eq."Relatório (v2), \\"final\\"",id.gt."i-2"),at.is.null');
    const afterNull = pageOf(open({ limit: 1, cursor: pageOf(open({}, {}, true)).cursorAfter(rows[1]) }, {}, true));
    expect(afterNull.after).toBe('and(at.is.null,id.gt."i-1")');
    const desc = pageOf(open({ cursor: pageOf(open({}, {}, false)).cursorAfter({ id: "i-9", at: 3 }) }, {}, false));
    expect(desc.after).toBe('at.lt.3,and(at.eq.3,id.lt."i-9"),at.is.null');
  });
});

describe("MCP-17 — cursor preso à consulta", () => {
  const cursor = pageOf(open({})).cursorAfter({ id: "i-1", at: "2026-01-01T00:00:00+00:00" });
  const refused = (o: ReturnType<typeof open>) => {
    expect("error" in o).toBe(true);
    const s = sc((o as any).error);
    expect([s.domain_code, s.retryable, (o as any).error.isError]).toEqual(["VALIDATION", false, true]);
    expect(s.guidance.join(" ")).toMatch(/sem cursor/);
    return s.detail as string;
  };

  it("mesma consulta: aceito, com qualquer tamanho de página", () => {
    expect("page" in open({ cursor })).toBe(true);
    expect("page" in open({ cursor, limit: 3, include_total: true })).toBe(true);
  });
  it("filtro alterado, acrescentado ou removido: recusado", () => {
    expect(refused(open({ cursor }, { board_id: "b2" }))).toMatch(/outra consulta/);
    refused(open({ cursor }, { board_id: "b1", priority: "high" }));
    refused(open({ cursor }, {}));
  });
  it("filtro não informado é igual a filtro ausente, em qualquer ordem de chaves", () => {
    expect("page" in open({ cursor }, { status_id: undefined, board_id: "b1" })).toBe(true);
    const two = pageOf(open({}, { a: 1, b: 2 })).cursorAfter({ id: "x", at: 1 });
    expect("page" in open({ cursor: two }, { b: 2, a: 1 })).toBe(true);
  });
  it("outra ferramenta, outra ordenação ou outra conta: recusado", () => {
    refused(open({ cursor }, { board_id: "b1" }, false, "search_demands"));
    refused(open({ cursor }, { board_id: "b1" }, true));
    refused(open({ cursor }, { board_id: "b1" }, false, "list_demands", "10000000-0000-4000-8000-000000000002"));
  });
  it("cursor adulterado, truncado, de outra versão ou texto qualquer: recusado sem ler nada", () => {
    for (const bad of ["x", "não é cursor", cursor.slice(0, 10), btoa(JSON.stringify({ v: 99, f: "a", k: [1, "b"] })), btoa(JSON.stringify({ v: 1, f: "a", k: [{}, "b"] })), btoa("[]")]) {
      expect(refused(open({ cursor: bad }))).toMatch(/não é válido|outra consulta/);
    }
  });
  it("o cursor não carrega dados da linha além da posição (valor de ordenação e ID)", () => {
    const body = JSON.parse(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")));
    expect(Object.keys(body).sort()).toEqual(["f", "k", "v"]);
    expect(body.k).toEqual(["2026-01-01T00:00:00+00:00", "i-1"]);
    expect(JSON.stringify(body)).not.toContain("b1");
    expect(JSON.stringify(body)).not.toContain(USER);
  });
  it("linha sem a coluna de ordenação ou sem ID é erro de programação, não cursor errado", () => {
    expect(() => pageOf(open({})).cursorAfter({ id: "i-1" })).toThrow(/pagination/);
    expect(() => pageOf(open({})).cursorAfter({ at: 1 })).toThrow(/pagination/);
  });
});

describe("MCP-17 — resposta, total e cliente anterior", () => {
  const rows = mass(60, "time");
  it("cliente sem cursor nem limit: recebe a primeira página no tamanho de antes, com `count`, e um aviso de que há mais", () => {
    const page = pageOf(open({}));
    const r = sc(page.close("demands", page.apply(fakeTable(rows, false).q).run()));
    expect(r.demands.length).toBe(50);
    expect(r.count).toBe(50);
    expect(r.has_more).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/next_cursor/);
    expect(r.partial).toBe(false);
  });
  it("quem já usa cursor não recebe o aviso repetido", () => {
    const first = pageOf(open({ limit: 10 }));
    const c = sc(first.close("demands", first.apply(fakeTable(rows, false).q).run())).next_cursor;
    const page = pageOf(open({ limit: 10, cursor: c }));
    const r = sc(page.close("demands", page.apply(fakeTable(rows, false).q).run()));
    expect(r.has_more).toBe(true);
    expect(r.warnings).toEqual([]);
  });
  it("lista antes sem limite usa o padrão de 200", () => {
    const o = openPage({ tool: "list_projects", table: "projects", sort: { column: "name", ascending: true }, userId: USER, filters: {}, input: {} });
    expect(pageOf(o).size).toBe(DEFAULT_PAGE);
  });
  it("total_count só sai quando foi pedido, na primeira página, e a contagem veio como número", () => {
    const close = (input: Parameters<typeof open>[0], total: number | null | undefined) => {
      const page = pageOf(open(input));
      return { page, r: sc(page.close("demands", rows.slice(0, 5), { total })) };
    };
    expect(close({ include_total: true }, 60).r.total_count).toBe(60);
    expect(close({ include_total: true }, 60).page.countMode).toBe("exact");
    expect("total_count" in close({}, 60).r).toBe(false);
    expect(close({}, 60).page.countMode).toBeUndefined();
    expect("total_count" in close({ include_total: true }, null).r).toBe(false);
    expect("total_count" in close({ include_total: true }, undefined).r).toBe(false);
    const cursor = pageOf(open({})).cursorAfter(rows[0]);
    const later = close({ include_total: true, cursor }, 55);
    expect(later.page.countMode).toBeUndefined();
    expect("total_count" in later.r).toBe(false);
  });
  it("mapa e ordem cronológica: o cursor vem da última linha lida, não da última exibida", () => {
    const page = pageOf(open({ limit: 3 }));
    const read = fakeTable(rows, false).sorted.slice(0, 4);
    const r = sc(page.close("comments", read, { map: (x) => ({ id: x.id }), reverse: true }));
    expect(r.comments.map((x: any) => x.id)).toEqual([read[2].id, read[1].id, read[0].id]);
    expect(pageOf(open({ limit: 3, cursor: r.next_cursor })).after).toContain(read[2].id);
  });
  it("projeção resumida mantém só os campos pedidos; a completa devolve a linha como veio", () => {
    const row = { id: "1", title: "Título", description: "Texto longo", created_at: "2026-01-01" };
    expect(project(row, "summary", ["id", "title"])).toEqual({ id: "1", title: "Título" });
    expect(project(row, "full", ["id", "title"])).toBe(row);
    expect(project(row, undefined, ["id", "title"])).toBe(row);
  });
  it("entrada: limit dentro da faixa, cursor de tamanho limitado, tudo opcional", () => {
    const schema = z.object(zPage(100));
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ limit: 100, cursor: "abc", include_total: true }).success).toBe(true);
    for (const bad of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { cursor: "" }, { cursor: "x".repeat(2049) }]) expect(schema.safeParse(bad).success).toBe(false);
  });
});
