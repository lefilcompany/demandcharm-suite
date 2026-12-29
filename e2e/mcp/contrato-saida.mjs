// MCP-16 — cobertura dos contratos de saída, lida pelo compilador.
// Para cada ferramenta registrada, lista as chaves de primeiro nível de toda resposta de sucesso
// (ok/okList/okCreated/okUpdated/okDeleted), com a forma de cada valor. A comparação com os contratos
// declarados em src/lib/mcp/contracts.ts é feita por src/lib/mcp/contracts.test.ts a partir do --json.
//   node e2e/mcp/contrato-saida.mjs [--json=/tmp/saida.json]
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const dir = path.join(root, "src/lib/mcp/tools");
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

const ADDED = {
  ok: [], okList: ["count"], okCreated: ["success", "operation"],
  okUpdated: ["success", "operation", "effect"], okDeleted: ["success", "operation", "deleted_id", "effect"],
};
const PAGE_KEYS = ["count", "returned_count", "limit", "has_more", "next_cursor", "total_count"];
const ENVELOPE = ["source", "generated_at", "open_url", "warnings", "request_id"];

/** Forma do valor, como o compilador a vê: string, number, boolean, array, object, null, any (combinadas com |). */
function kindOf(t) {
  const out = new Set();
  for (const m of t.isUnion() ? t.types : [t]) {
    const f = m.flags;
    if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) out.add("any");
    else if (f & ts.TypeFlags.Null) out.add("null");
    else if (f & ts.TypeFlags.Undefined) out.add("undefined");
    else if (f & ts.TypeFlags.StringLike) out.add("string");
    else if (f & ts.TypeFlags.NumberLike) out.add("number");
    else if (f & ts.TypeFlags.BooleanLike) out.add("boolean");
    else if (checker.isArrayType(m) || checker.isTupleType(m)) out.add("array");
    else out.add("object");
  }
  return [...out].sort().join("|");
}
const kinds = (tool, key, t) => { ((tool.kinds ??= Object.create(null))[key] ??= new Set()).add(kindOf(t)); };
let CURRENT = null;

/** Chaves possíveis de um objeto passado como resposta; `open` = não dá para enumerar. */
function keysOf(node) {
  const keys = new Set(); let open = false;
  const fromType = (t) => {
    for (const m of t.isUnion() ? t.types : [t]) {
      if (m.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) continue;
      if (m.flags & ts.TypeFlags.Any || checker.getIndexTypeOfType(m, ts.IndexKind.String)) { open = true; continue; }
      for (const p of m.getProperties()) { keys.add(p.name); if (CURRENT) kinds(CURRENT, p.name, checker.getTypeOfSymbolAtLocation(p, node)); }
    }
  };
  if (ts.isObjectLiteralExpression(node)) {
    for (const p of node.properties) {
      if (ts.isSpreadAssignment(p)) {
        const inner = keysOf(ts.isParenthesizedExpression(p.expression) ? p.expression.expression : p.expression);
        inner.keys.forEach((k) => keys.add(k)); open ||= inner.open;
      } else if (p.name && ts.isComputedPropertyName(p.name)) {
        const t = checker.getTypeAtLocation(p.name.expression);
        if (t.isStringLiteral()) keys.add(t.value); else open = true;
      } else if (p.name) {
        const k = p.name.getText().replace(/^["']|["']$/g, "");
        keys.add(k);
        if (CURRENT) kinds(CURRENT, k, checker.getTypeAtLocation(ts.isShorthandPropertyAssignment(p) ? p.name : p.initializer));
      }
    }
  } else if (ts.isConditionalExpression(node)) {
    for (const b of [node.whenTrue, node.whenFalse]) { const r = keysOf(b); r.keys.forEach((k) => keys.add(k)); open ||= r.open; }
  } else if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) return keysOf(node.expression);
  else fromType(checker.getTypeAtLocation(node));
  return { keys, open };
}

const tools = {};
for (const sf of program.getSourceFiles()) {
  if (!files.includes(path.normalize(sf.fileName))) continue;
  const family = path.basename(path.dirname(sf.fileName));
  (function visit(node, tool) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "defineTool") {
      const obj = node.arguments[0];
      const nameProp = obj.properties.find((p) => p.name?.getText() === "name");
      const name = nameProp.initializer.text;
      tool = tools[name] = { family, file: path.relative(root, sf.fileName), successes: [], open: [], raw: [] };
    }
    // MCP-17: lista paginada — `page.close("chave", linhas)` monta a resposta com os campos de paginação.
    if (tool && ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "close"
      && /\bPage\b/.test(checker.typeToString(checker.getTypeAtLocation(node.expression.expression)))) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const keys = new Set(PAGE_KEYS);
      const t = checker.getTypeAtLocation(node.arguments[0]);
      if (t.isStringLiteral()) keys.add(t.value); else tool.open.push(line);
      // MCP-21: `payload` acrescenta chaves de primeiro nível à página; entram no inventário como as demais.
      const opts = node.arguments[2];
      const payload = opts && ts.isObjectLiteralExpression(opts) ? opts.properties.find((p) => p.name?.getText() === "payload") : undefined;
      if (payload) { const extra = keysOf(payload.initializer); extra.keys.forEach((k) => keys.add(k)); if (extra.open) tool.open.push(line); }
      else if (opts && !ts.isObjectLiteralExpression(opts)) tool.open.push(line);
      tool.successes.push({ fn: "page.close", line, keys: [...keys] });
    }
    if (tool && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text in ADDED) {
      const fn = node.expression.text;
      const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const keys = new Set(ADDED[fn]); let open = false; CURRENT = tool;
      if (fn === "okList") {
        const t = checker.getTypeAtLocation(node.arguments[0]);
        if (t.isStringLiteral()) keys.add(t.value); else open = true;
      } else {
        const payload = fn === "okDeleted" ? node.arguments[2] : node.arguments[0];
        if (payload) { const r = keysOf(payload); r.keys.forEach((k) => keys.add(k)); open = r.open; }
      }
      CURRENT = null;
      tool.successes.push({ fn, line, keys: [...keys] });
      if (open) tool.open.push(line);
    }
    // resposta montada à mão dentro do handler (fora do envelope)
    if (tool && ts.isReturnStatement(node) && node.expression) {
      let e = node.expression; while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
      if (ts.isObjectLiteralExpression(e) && e.properties.some((p) => p.name?.getText() === "content")) {
        tool.raw.push(sf.getLineAndCharacterOfPosition(node.getStart()).line + 1);
      }
    }
    ts.forEachChild(node, (c) => visit(c, tool));
  })(sf, null);
}

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1];


for (const t of Object.values(tools)) if (t.kinds) t.kinds = Object.fromEntries(Object.entries(t.kinds).map(([k, v]) => [k, [...v].join(" , ")]));
if (arg("json")) fs.writeFileSync(arg("json"), JSON.stringify(tools, null, 1));
const problems = [];
for (const [name, t] of Object.entries(tools).sort()) {
  if (t.open.length) problems.push(`${name}: resposta com chaves abertas (${t.file}:${t.open.join(",")})`);
  if (t.raw.length) problems.push(`${name}: resposta montada fora do envelope (${t.file}:${t.raw.join(",")})`);
}
console.log(`ferramentas ${Object.keys(tools).length} · respostas de sucesso ${Object.values(tools).reduce((n, t) => n + t.successes.length, 0)}`);
for (const p of problems) console.log("  " + p);
console.log(problems.length ? `\n${problems.length} divergência(s)` : "\nsem divergências");
process.exit(problems.length ? 1 : 0);
