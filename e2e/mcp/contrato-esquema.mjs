// MCP-15 — inventário das consultas do MCP lidas pelo compilador.
// Para cada .from/.select/.insert/.update/.upsert/.rpc das fontes em src/lib/mcp, resolve tabela, projeção e
// parâmetros com os tipos gerados do banco e aponta: projeção que o esquema recusa, texto de projeção que o
// compilador não consegue ler (dinâmico) e cliente sem esquema. Com --live confere cada projeção no banco
// (limit 0, sem sessão: nenhuma linha é lida) e, com --rpc-json, grava os parâmetros de função usados.
//   node e2e/mcp/contrato-esquema.mjs [--live] [--rpc-json=/tmp/rpc.json] [--json=/tmp/consultas.json]
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const dir = path.join(root, "src/lib/mcp");
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith(".typecheck.ts")) files.push(p);
  }
})(dir);

const cfg = ts.readConfigFile(path.join(root, "tsconfig.app.json"), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, root);
const program = ts.createProgram(files, { ...parsed.options, noEmit: true });
const checker = program.getTypeChecker();
const FMT = ts.TypeFormatFlags.NoTruncation;

const literal = (node) => {
  const t = checker.getTypeAtLocation(node);
  return t.isStringLiteral() ? t.value : null;
};
const typed = (node) => {
  // o cliente tipado carrega o esquema nos argumentos de tipo; o genérico cai em `any`
  const s = checker.typeToString(checker.getTypeAtLocation(node), undefined, FMT);
  return !/^(any|Postgrest\w+<any, any)/.test(s);
};
function chainRoot(node) {
  // desce a cadeia a.b().c() até o .from("t") ou .rpc("f")
  let cur = node;
  while (cur) {
    if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
      const name = cur.expression.name.text;
      if (name === "from" || name === "rpc") return { kind: name, target: cur.arguments[0] ? literal(cur.arguments[0]) : null, call: cur };
      cur = cur.expression.expression;
    } else if (ts.isPropertyAccessExpression(cur)) cur = cur.expression;
    else if (ts.isParenthesizedExpression(cur) || ts.isAwaitExpression(cur) || ts.isAsExpression(cur)) cur = cur.expression;
    else if (ts.isIdentifier(cur)) {
      const sym = checker.getSymbolAtLocation(cur);
      const decl = sym?.valueDeclaration;
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer) cur = decl.initializer; else return null;
    } else return null;
  }
  return null;
}

// Funções compartilhadas que recebem a projeção como texto: dentro delas a consulta é genérica,
// então a projeção é lida em cada chamada (e conferida no banco com --live).
const HELPERS = {
  applyState: (call) => {
    const obj = call.arguments[1];
    const prop = (n) => {
      const pa = ts.isObjectLiteralExpression(obj) && obj.properties.find((x) => ts.isPropertyAssignment(x) && x.name.getText() === n);
      return pa ? literal(pa.initializer) : undefined;
    };
    return { table: prop("table"), projection: prop("select") === undefined ? "*" : prop("select") };
  },
  readDemandRows: (call) => ({ table: "demands", projection: literal(call.arguments[2]) }),
};
const insideHelper = (node) => {
  for (let n = node; n; n = n.parent) if (ts.isFunctionDeclaration(n) && n.name && HELPERS[n.name.text]) return true;
  return false;
};

const out = { selects: [], writes: [], rpcs: [], problems: [] };
const where = (sf, node) => {
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
  return `${path.relative(root, sf.fileName)}:${line + 1}`;
};

for (const sf of program.getSourceFiles()) {
  if (!files.includes(path.normalize(sf.fileName))) continue;
  (function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && HELPERS[node.expression.text]) {
      const at = where(sf, node);
      const h = HELPERS[node.expression.text](node);
      if (!h.table || h.projection === null) out.problems.push({ at, kind: "projeção dinâmica", detail: node.expression.text });
      else out.selects.push({ at, table: h.table, projection: h.projection, via: node.expression.text });
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && !insideHelper(node)) {
      const name = node.expression.name.text;
      const at = where(sf, node);
      const recv = checker.typeToString(checker.getTypeAtLocation(node.expression.expression), undefined, FMT);
      const isDb = /Postgrest|SupabaseClient|^Db$/.test(recv);
      if (name === "from" && /SupabaseClient|^Db$/.test(recv)) {
        if (!typed(node)) out.problems.push({ at, kind: "cliente sem esquema", detail: node.arguments[0]?.getText() });
      } else if (name === "select" && (isDb || recv === "any")) {
        const r = chainRoot(node.expression.expression);
        const arg = node.arguments[0];
        const projection = arg ? literal(arg) : "*";
        const result = checker.typeToString(checker.getTypeAtLocation(node), undefined, FMT);
        if (recv === "any") out.problems.push({ at, kind: "consulta sem tipo", detail: node.getText().slice(0, 80) });
        else if (projection === null) out.problems.push({ at, kind: "projeção dinâmica", detail: arg.getText().slice(0, 80) });
        else {
          if (/SelectQueryError|GenericStringError|error: true/.test(result)) {
            const m = result.match(/SelectQueryError<"([^"]+)">/);
            out.problems.push({ at, kind: "projeção recusada pelo esquema", detail: m ? m[1] : projection.slice(0, 80) });
          }
          if (r?.kind === "from" && r.target) out.selects.push({ at, table: r.target, projection });
          else if (r?.kind === "rpc") { /* projeção sobre retorno de função: coberta pelo tipo */ }
          else out.problems.push({ at, kind: "tabela não resolvida", detail: node.getText().slice(0, 80) });
        }
      } else if ((name === "insert" || name === "update" || name === "upsert") && isDb) {
        const r = chainRoot(node.expression.expression);
        const t = checker.getTypeAtLocation(node.arguments[0]);
        const el = checker.getIndexTypeOfType(t, ts.IndexKind.Number) ?? t;
        const keys = el.getProperties().map((p) => p.name);
        const open = !!checker.getIndexTypeOfType(el, ts.IndexKind.String);
        out.writes.push({ at, table: r?.target ?? null, op: name, keys, open });
        if (open) out.problems.push({ at, kind: "gravação com chaves abertas", detail: `${name} em ${r?.target}` });
      } else if (name === "rpc" && /SupabaseClient|^Db$/.test(recv)) {
        const fn = node.arguments[0] ? literal(node.arguments[0]) : null;
        const args = node.arguments[1] ? checker.getTypeAtLocation(node.arguments[1]).getProperties().map((p) => p.name) : [];
        if (!fn) out.problems.push({ at, kind: "função dinâmica", detail: node.arguments[0]?.getText() });
        else out.rpcs.push({ at, fn, args });
        if (!typed(node)) out.problems.push({ at, kind: "cliente sem esquema", detail: fn });
      }
    }
    ts.forEachChild(node, visit);
  })(sf);
}

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1];
if (arg("json")) fs.writeFileSync(arg("json"), JSON.stringify(out, null, 1));
if (arg("rpc-json")) {
  const by = {};
  for (const r of out.rpcs) { by[r.fn] ??= new Set(); r.args.forEach((a) => by[r.fn].add(a)); }
  fs.writeFileSync(arg("rpc-json"), JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, [...v].sort()])), null, 1));
}

console.log(`arquivos ${files.length} · projeções ${out.selects.length} · gravações ${out.writes.length} · funções ${out.rpcs.length} (${new Set(out.rpcs.map((r) => r.fn)).size} distintas)`);
const byKind = {};
for (const p of out.problems) (byKind[p.kind] ??= []).push(p);
for (const [k, list] of Object.entries(byKind)) {
  console.log(`\n${k}: ${list.length}`);
  for (const p of list) console.log(`  ${p.at}  ${p.detail ?? ""}`);
}
let failed = out.problems.length;

if (process.argv.includes("--live")) {
  const env = Object.fromEntries(fs.readFileSync(path.join(root, ".env"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")]; }));
  const url = env.VITE_SUPABASE_URL, key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const uniq = new Map();
  for (const s of out.selects) uniq.set(`${s.table}|${s.projection}`, s);
  let okN = 0, bad = 0;
  for (const s of uniq.values()) {
    const q = new URL(`${url}/rest/v1/${s.table}`);
    q.searchParams.set("select", s.projection.replace(/\s+/g, ""));
    q.searchParams.set("limit", "0");
    const res = await fetch(q, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    let code = null;
    if (!res.ok) { try { code = (await res.json()).code; } catch { code = String(res.status); } }
    // 42501 = sem sessão não lê a tabela; a projeção já foi analisada pelo banco antes dessa recusa
    if (res.ok || code === "42501") okN++;
    else { bad++; console.log(`  RECUSADA ${s.at} ${s.table} [${code}] ${s.projection.slice(0, 70)}`); }
  }
  // Controles: o banco precisa recusar uma coluna e uma relação inexistentes pelo mesmo caminho.
  for (const [table, projection, expected] of [["demands", "id,coluna_que_nao_existe", "42703"], ["demands", "id,relacao_que_nao_existe(id)", "PGRST200"]]) {
    const q = new URL(`${url}/rest/v1/${table}`); q.searchParams.set("select", projection); q.searchParams.set("limit", "0");
    const res = await fetch(q, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    const code = res.ok ? "aceita" : (await res.json()).code;
    console.log(`  controle ${projection}: ${code} (esperado ${expected})`);
    if (code !== expected) { bad++; }
  }
  console.log(`\nbanco: ${uniq.size} projeções distintas · aceitas ${okN} · recusadas ${bad}`);
  failed += bad;
}
process.exit(failed ? 1 : 0);
