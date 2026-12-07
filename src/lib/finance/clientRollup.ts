// Groups project finance by the project's client; each project has at most one client, so every
// revenue/cost/allocation counts once. Projects without a (valid) client go to NO_CLIENT, always last.
import { projectResult, type ProjectMonth } from "./projectRollup";

export interface ClientProjectInput { project_id: string; name: string; months: ProjectMonth[]; client_id: string | null; active: boolean; proBono?: boolean }
export interface ClientInfo { id: string; name: string; is_active?: boolean }

export const NO_CLIENT = "__none__";

export function rollupByClient(projects: ClientProjectInput[], clients: ClientInfo[]) {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const groups = new Map<string, ClientProjectInput[]>();
  projects.forEach((p) => {
    const k = p.client_id && byId.has(p.client_id) ? p.client_id : NO_CLIENT;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  });
  const named = [...groups.keys()].filter((k) => k !== NO_CLIENT)
    .sort((a, b) => byId.get(a)!.name.localeCompare(byId.get(b)!.name, "pt-BR"));
  const order = [...named, ...(groups.has(NO_CLIENT) ? [NO_CLIENT] : [])];
  return order.map((id) => {
    const list = groups.get(id) ?? [];
    const r = projectResult(list.flatMap((p) => p.months), { proBono: list.length > 0 && list.every((p) => p.proBono) });
    return {
      id, name: byId.get(id)?.name ?? "Sem cliente", none: id === NO_CLIENT,
      projectCount: list.length, activeCount: list.filter((p) => p.active).length,
      r, projects: list.map((p) => ({ ...p, r: projectResult(p.months, { proBono: p.proBono }) })),
    };
  });
}

export type ClientGroup = ReturnType<typeof rollupByClient>[number];

const c = (v: number) => Math.round(v * 100);
/** Sum of client groups vs. the team total from the same projects. Differences in cents. */
export function reconcileClients(groups: ClientGroup[], projects: ClientProjectInput[]) {
  const team = projectResult(projects.flatMap((p) => p.months));
  const sum = (f: (g: ClientGroup) => number) => groups.reduce((a, g) => a + f(g), 0);
  const total = { gross: sum((g) => g.r.gross), netRevenue: sum((g) => g.r.netRevenue), result: sum((g) => g.r.result) };
  const diff = { gross: (c(total.gross) - c(team.gross)) / 100, netRevenue: (c(total.netRevenue) - c(team.netRevenue)) / 100, result: (c(total.result) - c(team.result)) / 100 };
  return { total, team, diff, ok: diff.gross === 0 && diff.netRevenue === 0 && diff.result === 0 };
}
