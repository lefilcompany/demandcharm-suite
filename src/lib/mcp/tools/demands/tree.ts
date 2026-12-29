/**
 * MCP-28 — árvore de demandas: criação composta e dependências.
 *
 * Convenção de índices de `create_demand_with_subdemands` (a mesma da função do aplicativo):
 *  - a demanda principal (`parent`) não tem índice e não entra em `dependencies`; ela é sempre a origem da árvore;
 *  - as subdemandas são numeradas a partir de 1, na ordem em que aparecem em `subdemands`: a primeira é 1, a última é N;
 *  - cada dependência diz "a subdemanda `demand_index` depende da subdemanda `depends_on_index`"; 0 não é índice.
 *
 * O que o banco faz sozinho e o que ele não faz (catálogo lido em 29/12/2026):
 *  - a função composta é uma transação só: qualquer erro desfaz principal, subdemandas e dependências;
 *  - ela recusa índice fora de 1..N, mas com texto técnico, e não confere ciclo entre subdemandas;
 *  - `demand_dependencies` recusa a demanda que depende de si mesma e o par repetido, mas não confere ciclo nem
 *    o acesso de quem grava à demanda da qual a outra passa a depender (a política só olha a demanda dependente);
 *  - a função composta roda com privilégio próprio: um serviço de outra equipe informado por ID seria gravado.
 * Por isso as recusas abaixo acontecem antes de qualquer gravação.
 */
import { err } from "../../_shared/envelope";

export const INDEX_CONVENTION =
  "`dependencies` uses 1-based positions of `subdemands` (first subdemand = 1, last = N). The parent has no index and cannot be " +
  "part of a dependency. `{ demand_index: 2, depends_on_index: 1 }` means the 2nd subdemand depends on the 1st.";

export type IndexEdge = { demand_index: number; depends_on_index: number };
export type Edge = { demand_id: string; depends_on_demand_id: string };

const NOTHING = "Nada foi criado.";
const planError = (message: string, recovery: string[] = []) =>
  err("VALIDATION", `${message} ${NOTHING}`, { recovery: [...recovery, "Subdemandas são numeradas a partir de 1, na ordem de `subdemands`; a demanda principal não tem índice"] });

/** Caminho de `from` até `to` seguindo "depende de"; null quando não há. */
export function dependencyPath<T extends string | number>(edges: Array<[T, T]>, from: T, to: T): T[] | null {
  const next = new Map<T, T[]>();
  for (const [a, b] of edges) next.set(a, [...(next.get(a) ?? []), b]);
  const seen = new Set<T>([from]);
  const queue: T[][] = [[from]];
  while (queue.length) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    if (last === to) return path;
    for (const n of next.get(last) ?? []) if (!seen.has(n)) { seen.add(n); queue.push([...path, n]); }
  }
  return null;
}

/** Confere as dependências de um pedido composto antes de qualquer gravação. null = pedido válido. */
export function checkPlan(subCount: number, dependencies: IndexEdge[]) {
  if (dependencies.length && subCount === 0) return planError("O pedido tem dependências, mas nenhuma subdemanda: a demanda principal não entra em dependências.");
  const seen = new Set<string>();
  const accepted: Array<[number, number]> = [];
  for (const [i, d] of dependencies.entries()) {
    const at = `dependencies[${i}]`;
    for (const [field, value] of [["demand_index", d.demand_index], ["depends_on_index", d.depends_on_index]] as const) {
      if (!Number.isInteger(value) || value < 1 || value > subCount) {
        return planError(`${at}.${field} = ${value} está fora do intervalo: o pedido tem ${subCount} subdemanda(s), numeradas de 1 a ${subCount}.`);
      }
    }
    if (d.demand_index === d.depends_on_index) return planError(`${at}: a subdemanda ${d.demand_index} não pode depender de si mesma.`);
    const key = `${d.demand_index}>${d.depends_on_index}`;
    if (seen.has(key)) return planError(`${at} repete a dependência ${d.demand_index} → ${d.depends_on_index}.`, ["Enviar cada dependência uma única vez"]);
    seen.add(key);
    // a nova ligação fecha um ciclo quando já existe caminho de volta
    const back = dependencyPath(accepted, d.depends_on_index, d.demand_index);
    if (back) {
      return planError(`${at} fecha um ciclo entre as subdemandas ${[d.demand_index, ...back].join(" → ")}: nenhuma delas poderia começar.`, ["Retirar uma das dependências do ciclo"]);
    }
    accepted.push([d.demand_index, d.depends_on_index]);
  }
  return null;
}

/** Mapa do pedido para os IDs criados. Os títulos vêm do pedido; os IDs, do banco. */
export function idMap(
  created: { parent_id: string; subdemand_ids?: unknown },
  subdemands: Array<{ title?: string }>,
  dependencies: IndexEdge[],
) {
  const ids = Array.isArray(created.subdemand_ids) ? created.subdemand_ids.filter((v): v is string => typeof v === "string") : [];
  return {
    complete: ids.length === subdemands.length,
    parent: { id: created.parent_id },
    subdemands: ids.map((id, i) => ({ index: i + 1, id, title: subdemands[i]?.title ?? null })),
    dependencies: dependencies.map((d) => ({
      demand_index: d.demand_index, depends_on_index: d.depends_on_index,
      demand_id: ids[d.demand_index - 1] ?? null, depends_on_demand_id: ids[d.depends_on_index - 1] ?? null,
    })),
  };
}

// ───────────────────────────────────────────── add_dependency
const UNCHANGED = "Nenhuma dependência foi gravada.";
export const depError = (message: string, recovery: string[] = []) => err("VALIDATION", `${message} ${UNCHANGED}`, recovery.length ? { recovery } : undefined);

export const selfDependency = () => depError("Uma demanda não pode depender de si mesma.");
export const otherBoard = () => depError("As duas demandas precisam estar no mesmo quadro.", ["Consultar as demandas com get_demand e conferir o quadro de cada uma"]);
export const trashedEnd = () => depError("Uma das demandas está na lixeira e não recebe dependências.", ["Restaurar a demanda pela Lixeira do quadro, na tela do SoMA+"]);
export const ownParent = () => depError("Uma subdemanda não depende da própria demanda principal: a principal só é entregue depois das subdemandas.");
export const cycleRefusal = (steps: number) =>
  depError(`Esta dependência fecharia um ciclo: a outra demanda já depende desta, direta ou indiretamente (${steps} ligação(ões)). Nenhuma das duas poderia começar.`,
    ["Consultar as dependências existentes na tela do SoMA+ e retirar a ligação contrária antes de repetir"]);
export const unverifiableChain = () =>
  depError("A cadeia de dependências é grande demais para ser conferida com segurança por aqui.", ["Usar a interface do SoMA+"]);
export const raceRefusal = () =>
  err("CONFLICT", `Outra alteração simultânea criou a ligação contrária; esta dependência fecharia um ciclo e foi desfeita. ${UNCHANGED}`, {
    recovery: ["Consultar as dependências atuais antes de repetir"],
  });

export const MAX_CHAIN = 2000;
