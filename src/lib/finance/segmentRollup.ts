import { rollupByClient, type ClientInfo, type ClientProjectInput } from "./clientRollup";

export interface SegmentClientInfo extends ClientInfo { segment?: string | null }
/** Classification only: never changes the project/month financial values. */
export function rollupBySegment(projects: ClientProjectInput[], clients: SegmentClientInfo[]) {
  const byClient = new Map(clients.map(c => [c.id, c]));
  const segments = new Map<string, ClientInfo>();
  const classified = projects.map(p => {
    const name = byClient.get(p.client_id ?? "")?.segment?.trim().replace(/\s+/g, " ") ?? "";
    const id = name ? `segment:${name.toLocaleLowerCase("pt-BR")}` : null;
    if (id && !segments.has(id)) segments.set(id, { id, name });
    return { ...p, client_id: id };
  });
  return rollupByClient(classified, [...segments.values()]).map(g => ({ ...g, name: g.none ? "Sem segmento" : g.name }));
}
