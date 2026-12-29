/**
 * MCP-01 — matriz de papéis e isolamento entre equipes, com dados sintéticos.
 *
 * Executa os handlers das fontes (src/lib/mcp) localmente, com a sessão de cada
 * conta de teste, contra as duas equipes fictícias. Só faz leituras e chamadas
 * às rotas travadas (que não tocam no banco). Nada é gravado.
 *
 * Uso (na raiz do projeto), depois de criar o ambiente descrito em
 * docs/mcp/MCP-01-referencia.md:
 *   SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... \
 *   bun e2e/mcp/papeis.ts /caminho/ambiente.json
 *
 * ambiente.json (fora do repositório, contém sessões temporárias):
 *   { "teamA": id, "teamB": id, "boardA": id, "boardB": id,
 *     "demandsA": [idExecutor, idSolicitante], "demandsB": [id],
 *     "users": { "adminA"|"moderatorA"|"executorA"|"requesterA"|"adminB": { "id", "token" } } }
 */
import { readFileSync } from "node:fs";
import mcp from "../../src/lib/mcp/index";
import { RESTRICTED_TOOLS } from "../../src/lib/mcp/_shared/restrictions";

type User = { id: string; token: string };
const env = JSON.parse(readFileSync(process.argv[2], "utf8"));
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));
const ctx = (u: User) => ({ isAuthenticated: () => true, getUserId: () => u.id, getToken: () => u.token, getClientId: () => 'cliente-de-teste', getClaims: () => ({ role: 'authenticated' }) });
const call = async (u: User, name: string, input: Record<string, unknown> = {}) =>
  (tools.get(name) as any).handler(input, ctx(u));

let failed = 0;
const rows: string[] = [];
function check(label: string, pass: boolean, detail = "") {
  if (!pass) failed++;
  rows.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`);
}
/** Observação que não é critério desta issue: registra o estado para as issues seguintes. */
function note(label: string, detail: string) { rows.push(`info | ${label} | ${detail}`); }
const code = (r: any) => (r?.isError ? r.structuredContent?.error_code ?? "ERRO" : "OK");
const ids = (r: any, key: string) => ((r?.structuredContent?.[key] ?? []) as any[]).map((x) => x.id).sort();

const A = ["adminA", "moderatorA", "executorA", "requesterA"] as const;

for (const role of A) {
  const u: User = env.users[role];
  const who = await call(u, "whoami");
  check(`${role} | whoami responde com a própria conta`, !who.isError && JSON.stringify(who.structuredContent).includes(u.id));

  const teams = await call(u, "list_my_teams");
  const teamIds = ((teams.structuredContent?.teams ?? []) as any[]).map((t) => t.team_id);
  check(`${role} | list_my_teams mostra só a equipe A`, JSON.stringify(teamIds) === JSON.stringify([env.teamA]), `equipes=${teamIds.length}`);

  const own = await call(u, "list_demands", { board_id: env.boardA });
  const expected = role === "requesterA" ? [env.demandsA[1]] : [...env.demandsA].sort();
  check(`${role} | list_demands do quadro A segue a regra do papel`, JSON.stringify(ids(own, "demands")) === JSON.stringify(expected), `visíveis=${ids(own, "demands").length}`);

  const other = await call(u, "list_demands", { board_id: env.boardB });
  check(`${role} | não lê demandas da equipe B`, ids(other, "demands").length === 0, code(other));
  const otherDemand = await call(u, "get_demand", { demand_id: env.demandsB[0] });
  check(`${role} | get_demand da equipe B não devolve a demanda`, otherDemand.isError === true, code(otherDemand));
  const otherTeam = await call(u, "get_team", { team_id: env.teamB });
  check(`${role} | get_team da equipe B não devolve a equipe`, otherTeam.isError === true, code(otherTeam));

  for (const name of ["list_boards", "list_board_statuses", "list_board_members", "get_board", "board_summary_stats"]) {
    const input = name === "list_boards" ? { team_id: env.teamA } : { board_id: env.boardA };
    note(`${role} | ${name} (descoberta, linha de base)`, code(await call(u, name, input)));
  }
}

const b: User = env.users.adminB;
const bTeams = await call(b, "list_my_teams");
check("adminB | list_my_teams mostra só a equipe B", JSON.stringify(((bTeams.structuredContent?.teams ?? []) as any[]).map((t) => t.team_id)) === JSON.stringify([env.teamB]));
const bOther = await call(b, "list_demands", { board_id: env.boardA });
check("adminB | não lê demandas da equipe A", ids(bOther, "demands").length === 0, code(bOther));
const bOwn = await call(b, "list_demands", { board_id: env.boardB });
check("adminB | lê a demanda do próprio quadro", JSON.stringify(ids(bOwn, "demands")) === JSON.stringify(env.demandsB));

for (const name of Object.keys(RESTRICTED_TOOLS)) {
  const r = await call(env.users.adminA, name, {});
  check(`trava | ${name} recusada para o administrador`, code(r) === "UNSUPPORTED");
}

console.log(rows.join("\n"));
console.log(`\n${rows.length} linhas, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);
