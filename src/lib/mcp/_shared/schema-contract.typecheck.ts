/**
 * MCP-15 — exemplo controlado do vínculo com o esquema.
 *
 * Este arquivo não é importado por nenhuma ferramenta e nunca roda: só é compilado. Cada linha
 * marcada com `@ts-expect-error` contém um erro de contrato de propósito. Se o cliente voltar a
 * ser genérico, o compilador deixa de ver o erro e a própria marca passa a falhar a compilação
 * ("Unused '@ts-expect-error' directive"). As linhas sem marca são o uso válido, que precisa compilar.
 */
import type { Db, Insert, RpcArgs, Update } from "./supabase";
import { applyState } from "./effect";

export async function schemaContractExamples(client: Db) {
  // ---- válidos
  await client.from("demands").update({ title: "ok" }).eq("id", "x").select("id, title");
  await client.rpc("reschedule_demand", { p_demand_id: "x", p_new_due_date: "2026-01-01", p_reason: "ok" });
  await client.rpc("set_demand_responsible", { p_demand_id: "x", p_user_id: "y" });
  const row = await client.from("demands").select("id, board:boards(id, name)").maybeSingle();
  void row.data?.board?.name;
  const insert: Insert<"demand_share_tokens"> = { demand_id: "x", token: "t", created_by: "u" };
  const update: Update<"demands"> = { archived: true };
  const args: RpcArgs<"attachment_object_state"> = { p_attachment_id: "x" };
  await applyState(client, { table: "notes", match: { id: "x" }, patch: { archived: true }, isApplied: (r) => r.archived, resource: "a nota" });
  void [insert, update, args];

  // ---- campo de gravação inexistente
  // @ts-expect-error coluna que não existe em demands
  await client.from("demands").update({ titulo: "x" });
  // @ts-expect-error coluna que não existe em demand_share_tokens
  await client.from("demand_share_tokens").insert({ demand_id: "x", token: "t", created_by: "u", secret: "s" });
  // @ts-expect-error campo obrigatório ausente (next_run_date)
  await client.from("recurring_demands").insert({ team_id: "t", board_id: "b", status_id: "s", title: "x", frequency: "daily", start_date: "2026-01-01", created_by: "u" });
  // @ts-expect-error campo de gravação inexistente no tipo Update
  const badUpdate: Update<"demands"> = { prazo: "2026-01-01" };

  // ---- parâmetro, nome de função e tabela inexistentes
  // @ts-expect-error parâmetro que a função não tem
  await client.rpc("reschedule_demand", { p_demand_id: "x", p_new_due_date: "2026-01-01", p_motivo: "x" });
  // @ts-expect-error parâmetro inexistente em função ainda pendente de instalação
  await client.rpc("set_demand_responsible", { p_demand_id: "x", p_responsavel: "y" });
  // @ts-expect-error função que não existe
  await client.rpc("funcao_que_nao_existe", {});
  // @ts-expect-error tabela que não existe
  client.from("demandas");

  // ---- filtro, projeção e relação
  // @ts-expect-error coluna de filtro inexistente
  await client.from("demands").select("id").eq("quadro_id", "x");
  const wrongColumn = await client.from("plans").select("id, max_team_members").maybeSingle();
  // @ts-expect-error a projeção pediu coluna inexistente: o resultado não tem os campos
  void wrongColumn.data?.id;
  const wrongRelation = await client.from("demands").select("id, quadro:quadros(id)").maybeSingle();
  // @ts-expect-error a projeção pediu relação inexistente
  void wrongRelation.data?.quadro?.id;

  // ---- função compartilhada
  // @ts-expect-error campo gravado inexistente em applyState
  await applyState(client, { table: "notes", match: { id: "x" }, patch: { arquivada: true }, isApplied: (r) => r.archived, resource: "a nota" });
  // @ts-expect-error coluna de filtro inexistente em applyState
  await applyState(client, { table: "notes", match: { nota_id: "x" }, patch: { archived: true }, isApplied: (r) => r.archived, resource: "a nota" });
  void badUpdate;
}
