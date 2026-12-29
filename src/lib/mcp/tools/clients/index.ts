/**
 * Consulta de clientes do Painel Financeiro por segmento e por cidade/endereço.
 *
 * Clientes são dado do financeiro: só quem tem acesso financeiro na equipe os lê (política de
 * `finance_clients`). A ferramenta confere esse acesso antes de consultar, para que a falta de acesso
 * não pareça "nenhum cliente". Documento (CNPJ/CPF) e observações nunca saem por aqui.
 */
import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { openPage, filterValue, zPage, zView } from "../../_shared/pagination";
import { sb } from "../../_shared/supabase";
import { err, fromPgError, requireAuth } from "../../_shared/envelope";
import { zUuid } from "../../_shared/zod-common";
import { literalPattern } from "../demands/listing";

/** Projeções fechadas: `document` e `note` não entram em nenhuma delas. */
export const CLIENT_SUMMARY_COLS = "id, name, segment, address_city, address_state, is_active";
export const CLIENT_FULL_COLS =
  "id, name, segment, contract_kind, is_active, postal_code, address_street, address_number, address_complement, address_neighborhood, address_city, address_state";
/** Campos de endereço em que o filtro `address` procura. */
export const ADDRESS_COLS = ["address_street", "address_neighborhood", "address_complement", "address_city"] as const;

const text = (v: string | undefined) => { const t = v?.trim(); return t ? t : undefined; };
/** Igualdade sem diferenciar maiúsculas, com o texto tratado como literal. */
const equals = (column: string, value: string) => `${column}.imatch.${filterValue(`^${literalPattern(value)}$`)}`;
const contains = (column: string, value: string) => `${column}.imatch.${filterValue(literalPattern(value))}`;
export const addressFilter = (value: string) => ADDRESS_COLS.map((c) => contains(c, value)).join(",");

const zText = (max: number) => z.string().max(max).optional();

export const listClientsTool = defineTool({
  name: "list_clients",
  title: "List clients by segment, city or address",
  description: "List the team's clients (Painel Financeiro › Clientes), by name, filtered by segment and/or location. Filters combine with AND and run in the database: `segment` (exact name, case-insensitive; e.g. 'Varejo'), `without_segment: true` (clients with no segment), `city` (exact, case-insensitive), `state` (UF, e.g. 'SP'), `postal_code` (CEP or its first digits), `address` (text found in street, neighbourhood, complement or city) and `name` (text found in the client's name). Accents matter: 'Sao Paulo' does not match 'São Paulo'. Only active clients unless `include_inactive: true`. Requires financial access in the team; tax document and notes are never returned. view: 'summary' (default) returns name, segment, city and state; 'full' adds the complete address and contract type. Paginated: read `has_more` and send `next_cursor` as `cursor`, with the same filters.",
  inputSchema: {
    team_id: zUuid,
    segment: zText(120).describe("Exact segment name, case-insensitive."),
    without_segment: z.boolean().optional().describe("true = only clients with no segment. Cannot be combined with `segment`."),
    city: zText(120).describe("Exact city name, case-insensitive (accents matter)."),
    state: z.string().regex(/^[A-Za-z]{2}$/, "two letters (UF)").optional().describe("State (UF), two letters."),
    postal_code: z.string().max(12).optional().describe("CEP, or its first digits (at least 2)."),
    address: zText(200).describe("Text found in street, neighbourhood, complement or city."),
    name: zText(200).describe("Text found in the client's name."),
    include_inactive: z.boolean().optional().describe("Also list inactive clients. Default false."),
    ...zPage(), view: zView,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (input, ctx) => {
    const a = requireAuth(ctx); if (a) return a;
    const { team_id, limit, cursor, include_total } = input;
    const view = input.view ?? "summary";
    const segment = text(input.segment), city = text(input.city), address = text(input.address), name = text(input.name);
    const state = text(input.state)?.toUpperCase();
    const withoutSegment = input.without_segment === true;
    const includeInactive = input.include_inactive === true;
    if (segment && withoutSegment) return err("VALIDATION", "Informe `segment` ou `without_segment`, não os dois. Nada foi lido.");
    let cep: string | undefined;
    if (input.postal_code !== undefined) {
      cep = input.postal_code.replace(/\D/g, "");
      if (cep.length < 2 || cep.length > 8) return err("VALIDATION", "Informe o CEP com 8 números, ou pelo menos os 2 primeiros. Nada foi lido.");
    }

    const client = sb(ctx);
    const userId = ctx.getUserId();
    // A equipe é lida com as políticas da conta antes de qualquer função do banco.
    const team = await client.from("teams").select("id").eq("id", team_id).maybeSingle();
    if (team.error) return fromPgError(team.error);
    if (!team.data) return err("NOT_FOUND", "A equipe não existe ou não está visível para sua conta. Nada foi lido.");
    // Mesmas duas condições da política de leitura de clientes: sem acesso financeiro a resposta é recusa, não lista vazia.
    const structure = await client.rpc("can_read_finance_structure", { _user_id: userId, _team_id: team_id });
    if (structure.error) return fromPgError(structure.error);
    if (structure.data !== true) {
      const viewer = await client.rpc("has_finance_permission", { _user_id: userId, _permission: "finance.view_project", _team_id: team_id });
      if (viewer.error) return fromPgError(viewer.error);
      if (viewer.data !== true) {
        return err("PERMISSION_DENIED", "Os clientes fazem parte do Painel Financeiro e sua conta não tem acesso financeiro nesta equipe. Nada foi lido.", {
          recovery: ["Pedir ao dono da equipe ou ao gestor financeiro um perfil de acesso com leitura do financeiro"],
        });
      }
    }

    const filters = {
      segment: segment ?? null, without_segment: withoutSegment, city: city ?? null, state: state ?? null, postal_code: cep ?? null,
      address: address ?? null, name: name ?? null, include_inactive: includeInactive,
    };
    const opened = openPage({
      tool: "list_clients", table: "finance_clients", sort: { column: "name", ascending: true },
      userId, filters: { team_id, ...filters }, input: { limit, cursor, include_total }, defaultLimit: 50,
    });
    if ("error" in opened) return opened.error;
    const { page } = opened;

    // As linhas vêm com as políticas da conta; todos os filtros vão na consulta, antes da paginação e da contagem.
    const base = view === "full"
      ? client.from("finance_clients").select("id, name, segment, contract_kind, is_active, postal_code, address_street, address_number, address_complement, address_neighborhood, address_city, address_state", { count: page.countMode })
      : client.from("finance_clients").select("id, name, segment, address_city, address_state, is_active", { count: page.countMode });
    let q = base.eq("team_id", team_id);
    if (!includeInactive) q = q.eq("is_active", true);
    if (segment) q = q.or(equals("segment", segment));
    if (withoutSegment) q = q.is("segment", null);
    if (city) q = q.or(equals("address_city", city));
    if (state) q = q.or(equals("address_state", state));
    if (cep) q = q.like("postal_code", `${cep}%`);
    if (address) q = q.or(addressFilter(address));
    if (name) q = q.or(contains("name", name));
    const { data, error, count } = await page.apply(q);
    if (error) return fromPgError(error);
    return page.close("clients", data ?? [], { total: count, payload: { view, filters } });
  },
});
