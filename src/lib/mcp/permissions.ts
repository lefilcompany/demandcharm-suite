/**
 * MCP-20 — permissões por operação e contexto.
 *
 * Um registro por ferramenta, com quatro perguntas respondidas no mesmo lugar:
 *  - `kind` e `scope`: que tipo de operação é e sobre o quê;
 *  - `mcp`: o que o servidor decide ANTES de qualquer gravação (`_shared/authorize.ts`);
 *  - `db`: o que decide o efeito no banco (política por linha ou função) — continua valendo sempre;
 *  - `confirm`: a ação é sensível e só roda com uma confirmação presa ao alvo, ao alcance e à conta.
 *
 * As anotações publicadas no catálogo (`hints`) são orientação para o cliente; nenhuma decisão do
 * servidor depende delas. `permissions.test.ts` confere que cada ferramenta tem registro e que as
 * anotações do arquivo da ferramenta são as daqui.
 */

export type Kind = "read" | "write" | "admin" | "batch" | "share" | "disabled";
export type Scope = "self" | "team" | "board" | "project" | "server";

/** Regras conferidas pelo servidor antes da gravação; `identity` = só a identidade (MCP-19) e as políticas da conta. */
export type McpRule =
  | "identity"        // identidade conferida; linhas e efeito pelas políticas da conta
  | "handler"         // a própria ferramenta confere (documentado em `roles`)
  | "board_manage"    // administrador ou coordenador do quadro, ou administrador/moderador da equipe
  | "member_add" | "member_role" | "member_remove"
  | "board_work"      // administrador, coordenador ou agente do quadro (solicitante não)
  | "board_member"    // qualquer integrante do quadro
  | "demand_edit"     // administrador, coordenador ou agente do quadro, quem criou a demanda ou responsável
  | "demand_work"     // administrador, coordenador ou agente do quadro da demanda
  | "owner"           // só quem criou o registro (comentário, anexo)
  | "visible"         // o alvo precisa estar visível para a conta
  | "team_member" | "team_manage"
  | "recurring_edit" | "recurring_delete";

export type Locator =
  | "board" | "parent_board" | "board_member" | "demand" | "subtask" | "comment" | "attachment"
  | "note" | "team" | "template" | "recurring";

export type Hints = { destructive: boolean; idempotent: boolean; openWorld: boolean };

export type Permission = {
  kind: Kind;
  scope: Scope;
  /** Quem pode, em palavras (coluna "esperado" da matriz). */
  roles: string;
  mcp: McpRule;
  /** Como o alvo é encontrado a partir dos argumentos (lido com as políticas da conta). */
  locate?: Locator;
  /** A regra de demanda entregue se aplica (demanda entregue não é editada nem vai para a lixeira). */
  deliveredLock?: true;
  /** O que decide o efeito no banco. */
  db: string;
  /** Ação sensível: exige confirmação presa ao alvo, ao alcance e à conta. */
  confirm?: true;
  /** A resposta traz texto escrito por pessoas (dado, nunca instrução). */
  userContent?: true;
  /** Anotações das escritas: destrutiva (apaga, retira ou sobrescreve), repetível sem novo efeito, alcança fora do SoMA+. */
  hints?: Hints;
};

const READ_DB = "políticas de leitura da conta";
const read = (scope: Scope, extra: Partial<Permission> = {}): Permission =>
  ({ kind: "read", scope, roles: "quem enxerga o recurso", mcp: "identity", db: READ_DB, ...extra });
const h = (destructive: boolean, idempotent: boolean, openWorld = false): Hints => ({ destructive, idempotent, openWorld });

const MANAGERS = "administrador ou coordenador do quadro; administrador ou moderador da equipe";
const WORKERS = "administrador, coordenador ou agente do quadro";
const EDITORS = `${WORKERS}; quem criou a demanda; responsável atual`;
const ANY_MEMBER = "qualquer integrante do quadro";

export const PERMISSIONS: Readonly<Record<string, Permission>> = {
  // ── sessão ──
  whoami: read("self"),
  get_profile: read("self"),
  update_profile: { kind: "write", scope: "self", roles: "a própria conta", mcp: "identity", db: "profiles: só o próprio perfil", hints: h(true, true) },

  // ── equipes ──
  list_my_teams: read("self"),
  get_team: read("team"),
  list_team_members: read("team", { roles: "integrante da equipe; e-mails só para administrador ou moderador da equipe, a pedido", mcp: "handler" }),
  list_team_positions: read("team"),
  join_team_with_code: { kind: "admin", scope: "self", roles: "a própria conta, com um código válido", mcp: "identity", db: "função join_team_with_code (papel imposto pelo banco; vínculo único por equipe e conta)", hints: h(false, true) },
  get_plan_limits: read("team", { roles: "quem enxerga a equipe", mcp: "handler" }),

  // ── quadros ──
  list_boards: read("team"),
  get_board: read("board", { roles: "integrante do quadro; administrador ou moderador da equipe" }),
  create_board: { kind: "admin", scope: "team", roles: "administrador ou moderador da equipe", mcp: "team_manage", locate: "team", db: "função create_board_with_services (a mesma da tela): is_team_admin_or_moderator; nome único na equipe; limite de quadros do plano", hints: h(false, false) },
  update_board: { kind: "admin", scope: "board", roles: MANAGERS, mcp: "board_manage", locate: "board", db: "boards (alteração): is_board_admin_or_moderator; a gravação é condicionada à versão (updated_at)", hints: h(true, true) },
  archive_board: { kind: "disabled", scope: "board", roles: "ninguém (o produto não arquiva quadros)", mcp: "handler", db: "nenhuma gravação", hints: h(true, true) },
  list_board_members: read("board"),
  add_board_member: { kind: "admin", scope: "board", roles: `${MANAGERS}; só inclui quem ainda não participa e é da equipe do quadro — nunca troca papel`, mcp: "member_add", locate: "board_member", db: "board_members (inserção): is_board_admin_or_moderator ou is_team_admin_or_moderator_for_board; vínculo único por quadro e pessoa", confirm: true, hints: h(false, true) },
  update_board_member_role: { kind: "admin", scope: "board", roles: "administrador do quadro; administrador ou moderador da equipe; nunca o próprio papel; o quadro mantém ao menos um administrador", mcp: "member_role", locate: "board_member", db: "board_members (alteração): is_board_admin_or_moderator ou is_team_admin_or_moderator_for_board; rebaixar administrador só pela função mcp_change_board_member", confirm: true, hints: h(true, true) },
  remove_board_member: { kind: "admin", scope: "board", roles: `${MANAGERS}; retirar um administrador exige administrador do quadro ou gestão da equipe; nunca a si mesmo; o quadro mantém ao menos um administrador`, mcp: "member_remove", locate: "board_member", db: "board_members (exclusão): is_board_admin_or_moderator ou is_team_admin_or_moderator_for_board; retirar administrador só pela função mcp_change_board_member", confirm: true, hints: h(true, true) },
  list_board_statuses: read("board"),
  list_board_services: read("board"),
  attach_service_to_board: { kind: "admin", scope: "board", roles: MANAGERS, mcp: "board_manage", locate: "board", db: "board_services (inserção/alteração): is_board_admin_or_moderator; limite 0 = sem limite; gestão da equipe fora do quadro não grava", hints: h(true, true) },

  // ── demandas ──
  list_demands: read("board", { userContent: true }),
  search_demands: read("team", { userContent: true }),
  get_demand: read("board", { userContent: true }),
  create_demand: { kind: "write", scope: "board", roles: WORKERS, mcp: "board_work", locate: "board", db: "função create_demand_with_assignees (SECURITY INVOKER) + demands (inserção): integrante do quadro", hints: h(false, false) },
  update_demand: { kind: "write", scope: "board", roles: EDITORS, mcp: "demand_edit", locate: "demand", deliveredLock: true, db: "demands (alteração): integrante do quadro; prazo só pela função reschedule_demand", hints: h(true, true) },
  move_demand: { kind: "write", scope: "board", roles: WORKERS, mcp: "demand_work", locate: "demand", deliveredLock: true, db: "demands (alteração): integrante do quadro; gatilho mantém a etapa ativa do quadro", hints: h(false, true) },
  assign_demand: { kind: "write", scope: "board", roles: EDITORS, mcp: "identity", db: "função set_demand_responsible (SECURITY INVOKER) + demand_assignees: can_manage_demand_assignees", hints: h(true, true) },
  add_follower: { kind: "write", scope: "board", roles: EDITORS, mcp: "identity", db: "demand_assignees: can_manage_demand_assignees", hints: h(false, true) },
  remove_follower: { kind: "write", scope: "board", roles: EDITORS, mcp: "identity", db: "demand_assignees: can_manage_demand_assignees", hints: h(true, true) },
  add_dependency: { kind: "write", scope: "board", roles: EDITORS, mcp: "demand_edit", locate: "demand", deliveredLock: true, db: "demand_dependencies: integrante do quadro da demanda", hints: h(false, true) },
  archive_demand: { kind: "write", scope: "board", roles: ANY_MEMBER, mcp: "board_member", locate: "demand", deliveredLock: true, db: "demands (alteração): integrante do quadro", confirm: true, hints: h(true, true) },
  delete_demand: { kind: "write", scope: "board", roles: `${ANY_MEMBER}; definitiva só a partir da lixeira`, mcp: "board_member", locate: "demand", deliveredLock: true, db: "demands (alteração/exclusão): integrante do quadro; exclusão só de demanda na lixeira", confirm: true, hints: h(true, true) },
  create_demand_with_subdemands: { kind: "batch", scope: "board", roles: WORKERS, mcp: "board_work", locate: "parent_board", db: "função create_demand_with_subdemands / mcp_idempotent_write + demands (inserção): integrante do quadro", hints: h(false, false) },
  reschedule_demand: { kind: "write", scope: "board", roles: EDITORS, mcp: "demand_edit", locate: "demand", deliveredLock: true, db: "função reschedule_demand (confere participação no quadro)", hints: h(false, false) },
  demand_deadline_history: read("board", { userContent: true }),

  // ── subtarefas ──
  list_subtasks: read("board", { userContent: true }),
  create_subtask: { kind: "write", scope: "board", roles: EDITORS, mcp: "demand_edit", locate: "demand", deliveredLock: true, db: "demand_subtasks: integrante da equipe da demanda", hints: h(false, false) },
  toggle_subtask: { kind: "write", scope: "board", roles: EDITORS, mcp: "demand_edit", locate: "subtask", deliveredLock: true, db: "demand_subtasks: integrante da equipe da demanda", hints: h(false, true) },
  update_subtask: { kind: "write", scope: "board", roles: EDITORS, mcp: "demand_edit", locate: "subtask", deliveredLock: true, db: "demand_subtasks: integrante da equipe da demanda", hints: h(true, true) },
  delete_subtask: { kind: "write", scope: "board", roles: EDITORS, mcp: "demand_edit", locate: "subtask", deliveredLock: true, db: "demand_subtasks: integrante da equipe da demanda", confirm: true, hints: h(true, true) },

  // ── comentários ──
  list_comments: read("board", { userContent: true }),
  post_comment: { kind: "write", scope: "board", roles: "quem enxerga a demanda e o canal (interno: administrador, coordenador ou agente do quadro)", mcp: "visible", locate: "demand", db: "demand_interactions (inserção): integrante da equipe + can_view_demand_channel", confirm: true, hints: h(false, false) },
  delete_comment: { kind: "write", scope: "board", roles: "só quem escreveu o comentário; eventos do histórico não são excluídos", mcp: "owner", locate: "comment", db: "demand_interactions (exclusão): só o próprio registro do tipo comentário", confirm: true, hints: h(true, true) },

  // ── anexos ──
  list_attachments: read("board", { userContent: true }),
  get_attachment_url: { kind: "share", scope: "board", roles: "quem enxerga a demanda", mcp: "identity", db: `${READ_DB} + regras do armazenamento` },
  delete_attachment: { kind: "write", scope: "board", roles: "só quem enviou o anexo", mcp: "owner", locate: "attachment", db: "demand_attachments (exclusão): só quem enviou; arquivo pelas regras do armazenamento", confirm: true, hints: h(true, true) },
  request_attachment_upload: { kind: "write", scope: "board", roles: "integrante da equipe que enxerga a demanda", mcp: "identity", db: "demand_attachments (inserção): integrante da equipe; regras do armazenamento", hints: h(false, false, true) },
  confirm_attachment_upload: { kind: "write", scope: "board", roles: "integrante da equipe que enxerga a demanda", mcp: "identity", db: "demand_attachments (inserção): integrante da equipe", hints: h(false, true) },

  // ── tempo ──
  start_demand_timer: { kind: "write", scope: "board", roles: WORKERS, mcp: "demand_work", locate: "demand", deliveredLock: true, db: "demand_time_entries: só os próprios lançamentos, em demanda da equipe", hints: h(false, false) },
  stop_demand_timer: { kind: "write", scope: "self", roles: "a própria conta (só os próprios cronômetros)", mcp: "identity", db: "demand_time_entries: só os próprios lançamentos", hints: h(false, true) },
  get_active_timer: read("self"),
  list_time_entries: read("board"),
  log_time_entry: { kind: "write", scope: "board", roles: WORKERS, mcp: "demand_work", locate: "demand", db: "demand_time_entries: só os próprios lançamentos, em demanda da equipe", hints: h(false, false) },

  // ── serviços (catálogo fixo: as três gravações nunca escrevem) ──
  list_services: read("team"),
  get_service: read("team"),
  create_service: { kind: "disabled", scope: "team", roles: "ninguém (catálogo fixo)", mcp: "handler", db: "nenhuma gravação" },
  update_service: { kind: "disabled", scope: "team", roles: "ninguém (catálogo fixo)", mcp: "handler", db: "nenhuma gravação" },
  delete_service: { kind: "disabled", scope: "team", roles: "ninguém (catálogo fixo)", mcp: "handler", db: "nenhuma gravação" },

  // ── notas ──
  list_notes: read("team", { userContent: true }),
  get_note: read("team", { userContent: true }),
  create_note: { kind: "write", scope: "team", roles: "integrante da equipe", mcp: "identity", db: "notes (inserção): is_team_member e autor = a própria conta", hints: h(false, false) },
  update_note: { kind: "write", scope: "team", roles: "quem criou a nota ou recebeu acesso de edição", mcp: "identity", db: "notes (alteração): can_edit_note", hints: h(true, true) },
  archive_note: { kind: "write", scope: "team", roles: "quem criou a nota ou recebeu acesso de edição", mcp: "visible", locate: "note", db: "notes (alteração): can_edit_note", confirm: true, hints: h(true, true) },

  // ── projetos ──
  list_projects: read("project"),
  get_project: read("project"),
  create_project: { kind: "write", scope: "project", roles: "integrante da equipe com o perfil de acesso de edição de projetos", mcp: "identity", db: "projects (inserção): is_team_member + has_module_permission('projects.edit')", hints: h(false, false) },
  link_demand_to_project: { kind: "write", scope: "project", roles: "quem pode editar o projeto", mcp: "identity", db: "project_demands: has_project_edit_access", hints: h(false, true) },

  // ── clientes (financeiro) ──
  list_clients: { kind: "read", scope: "team", roles: "quem tem acesso financeiro na equipe (leitura da estrutura financeira ou de projetos no financeiro)", mcp: "handler", db: "finance_clients (leitura): can_read_finance_structure ou has_finance_permission finance.view_project", userContent: true },

  // ── solicitações ──
  list_demand_requests: read("team", { userContent: true }),
  get_demand_request: read("team", { userContent: true }),
  create_demand_request: { kind: "write", scope: "team", roles: "integrante da equipe", mcp: "team_member", locate: "team", db: "demand_requests (inserção): autor = a própria conta", hints: h(false, false) },
  respond_to_request: { kind: "admin", scope: "board", roles: "aprovadores: administrador ou coordenador do quadro; administrador ou moderador da equipe", mcp: "handler", db: "função approve_demand_request; demand_requests (alteração): aprovadores", hints: h(true, true, true) },

  // ── modelos ──
  list_templates: read("team", { userContent: true }),
  get_template: read("team", { userContent: true }),
  create_template: { kind: "admin", scope: "team", roles: "administrador ou moderador da equipe", mcp: "team_manage", locate: "team", db: "demand_templates: is_team_admin_or_moderator", hints: h(false, false) },
  update_template: { kind: "admin", scope: "team", roles: "administrador ou moderador da equipe", mcp: "team_manage", locate: "template", db: "demand_templates: is_team_admin_or_moderator", hints: h(true, true) },
  delete_template: { kind: "admin", scope: "team", roles: "administrador ou moderador da equipe", mcp: "team_manage", locate: "template", db: "demand_templates: is_team_admin_or_moderator", confirm: true, hints: h(true, true) },

  // ── recorrências ──
  list_recurring_demands: read("team", { userContent: true }),
  get_recurring_demand: read("team", { userContent: true }),
  create_recurring_demand: { kind: "write", scope: "board", roles: WORKERS, mcp: "board_work", locate: "board", db: "recurring_demands (inserção): integrante do quadro e autor = a própria conta", hints: h(false, false) },
  update_recurring_demand: { kind: "write", scope: "board", roles: `${WORKERS}; quem criou a recorrência`, mcp: "recurring_edit", locate: "recurring", db: "recurring_demands (alteração): integrante do quadro ou quem criou", hints: h(true, true) },
  pause_recurring: { kind: "write", scope: "board", roles: `${WORKERS}; quem criou a recorrência`, mcp: "recurring_edit", locate: "recurring", db: "recurring_demands (alteração): integrante do quadro ou quem criou", hints: h(false, true) },
  resume_recurring: { kind: "write", scope: "board", roles: `${WORKERS}; quem criou a recorrência`, mcp: "recurring_edit", locate: "recurring", db: "recurring_demands (alteração): integrante do quadro ou quem criou", hints: h(false, true) },
  delete_recurring: { kind: "write", scope: "board", roles: "quem criou a recorrência; administrador ou coordenador do quadro", mcp: "recurring_delete", locate: "recurring", db: "recurring_demands (exclusão): quem criou ou is_board_admin_or_moderator", confirm: true, hints: h(true, true) },

  // ── avisos ──
  list_notifications: read("self", { userContent: true }),
  mark_notification_read: { kind: "write", scope: "self", roles: "a própria conta", mcp: "identity", db: "notifications: só os próprios avisos", hints: h(false, true) },
  mark_all_read: { kind: "batch", scope: "self", roles: "a própria conta (todos os próprios avisos)", mcp: "identity", db: "notifications: só os próprios avisos", hints: h(false, true) },
  get_notification_preferences: read("self"),
  update_notification_preferences: { kind: "write", scope: "self", roles: "a própria conta", mcp: "identity", db: "user_preferences: só as próprias preferências", hints: h(true, true) },

  // ── compartilhamento ──
  create_demand_share_token: { kind: "share", scope: "board", roles: `${ANY_MEMBER}; ingresso automático só administrador ou coordenador do quadro`, mcp: "board_member", locate: "demand", db: "demand_share_tokens (inserção): integrante do quadro e autor = a própria conta", confirm: true, hints: h(false, false, true) },
  list_demand_share_tokens: read("board"),
  revoke_demand_share_token: { kind: "share", scope: "board", roles: ANY_MEMBER, mcp: "identity", db: "demand_share_tokens (alteração): integrante do quadro", hints: h(true, true) },

  // ── análises ──
  board_summary_stats: read("board", { mcp: "handler", roles: "quem enxerga o quadro (lido com as políticas da conta antes do resumo)" }),
  overdue_demands: read("board", { mcp: "handler", roles: "quem enxerga o quadro (lido com as políticas da conta antes do resumo)", userContent: true }),
  due_soon_demands: read("board", { mcp: "handler", roles: "quem enxerga o quadro (lido com as políticas da conta antes do resumo)", userContent: true }),
  get_operational_snapshot: read("board", { mcp: "handler", roles: "quem enxerga o quadro (lido com as políticas da conta antes do resumo)" }),
  risk_of_delay: read("board", { userContent: true }),
  user_productivity_stats: read("team"),

  // ── servidor ──
  ping: read("server", { roles: "qualquer conta conectada", db: "não consulta dados" }),
  get_server_version: read("server", { roles: "qualquer conta conectada", db: "não consulta dados" }),
  list_capabilities: read("server", { roles: "qualquer conta conectada", db: "não consulta dados" }),
};

export function permissionFor(name: string): Permission | undefined {
  return PERMISSIONS[name];
}

/** Ferramentas anotadas como escrita (as 52 do catálogo, incluída archive_board, que está indisponível). */
export const WRITE_TOOLS = Object.keys(PERMISSIONS).filter((n) => PERMISSIONS[n].hints !== undefined);
/** Ações sensíveis: só rodam com confirmação presa ao alvo, ao alcance e à conta. */
export const CONFIRMED_TOOLS = Object.keys(PERMISSIONS).filter((n) => PERMISSIONS[n].confirm === true);
