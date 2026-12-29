# MCP-20 — Inventário de permissões

101 ferramentas; 52 anotadas como escrita. Esperado no MCP e predicado do banco em colunas separadas. A matriz observada local cobre 20 operações, não o catálogo integral.

| Ferramenta | Tipo / contexto | Regra MCP | Quem pode (esperado) | Banco (efeito) | Confirmação | Anotações D/I/O |
|---|---|---|---|---|---|---|
| whoami | read/self | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_profile | read/self | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| update_profile | write/self | identity | a própria conta | profiles: só o próprio perfil | não | sim/sim/não |
| list_my_teams | read/self | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_team | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| list_team_members | read/team | handler | integrante da equipe; e-mails só para administrador ou moderador da equipe, a pedido | políticas de leitura da conta | não | leitura/indisponível |
| list_team_positions | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| join_team_with_code | admin/self | identity | a própria conta, com um código válido | função join_team_with_code (papel imposto pelo banco; vínculo único por equipe e conta) | não | não/sim/não |
| get_plan_limits | read/team | handler | quem enxerga a equipe | políticas de leitura da conta | não | leitura/indisponível |
| list_boards | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_board | read/board | identity | integrante do quadro; administrador ou moderador da equipe | políticas de leitura da conta | não | leitura/indisponível |
| create_board | admin/team | team_manage | administrador ou moderador da equipe | função create_board_with_services (a mesma da tela): is_team_admin_or_moderator; nome único na equipe; limite de quadros do plano | não | não/não/não |
| update_board | admin/board | board_manage | administrador ou coordenador do quadro; administrador ou moderador da equipe | boards (alteração): is_board_admin_or_moderator; a gravação é condicionada à versão (updated_at) | não | sim/sim/não |
| archive_board | disabled/board | handler | ninguém (o produto não arquiva quadros) | nenhuma gravação | não | sim/sim/não |
| list_board_members | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| add_board_member | admin/board | member_add | administrador ou coordenador do quadro; administrador ou moderador da equipe; só inclui quem ainda não participa e é da equipe do quadro — nunca troca papel (MCP-23) | board_members (inserção): is_board_admin_or_moderator ou is_team_admin_or_moderator_for_board; vínculo único por quadro e pessoa | sim | não/sim/não |
| update_board_member_role | admin/board | member_role | administrador do quadro; administrador ou moderador da equipe; nunca o próprio papel; o quadro mantém ao menos um administrador (MCP-23) | board_members (alteração): is_board_admin_or_moderator ou is_team_admin_or_moderator_for_board; rebaixar administrador só pela função mcp_change_board_member | sim | sim/sim/não |
| remove_board_member | admin/board | member_remove | administrador ou coordenador do quadro; administrador ou moderador da equipe; retirar um administrador exige administrador do quadro ou gestão da equipe; nunca a si mesmo; o quadro mantém ao menos um administrador (MCP-23) | board_members (exclusão): is_board_admin_or_moderator ou is_team_admin_or_moderator_for_board; retirar administrador só pela função mcp_change_board_member | sim | sim/sim/não |
| list_board_statuses | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| list_board_services | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| attach_service_to_board | admin/board | board_manage | administrador ou coordenador do quadro; administrador ou moderador da equipe | board_services (inserção/alteração): is_board_admin_or_moderator; limite 0 = sem limite; gestão da equipe fora do quadro não grava (MCP-24) | não | sim/sim/não |
| list_demands | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| search_demands | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_demand | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| create_demand | write/board | board_work | administrador, coordenador ou agente do quadro | função create_demand_with_assignees (SECURITY INVOKER) + demands (inserção): integrante do quadro | não | não/não/não |
| update_demand | write/board | demand_edit | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | demands (alteração): integrante do quadro; prazo só pela função reschedule_demand | não | sim/sim/não |
| move_demand | write/board | demand_work | administrador, coordenador ou agente do quadro | demands (alteração): integrante do quadro; gatilho mantém a etapa ativa do quadro | não | não/sim/não |
| assign_demand | write/board | identity | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | função set_demand_responsible (SECURITY INVOKER) + demand_assignees: can_manage_demand_assignees | não | sim/sim/não |
| add_follower | write/board | identity | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | demand_assignees: can_manage_demand_assignees | não | não/sim/não |
| remove_follower | write/board | identity | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | demand_assignees: can_manage_demand_assignees | não | sim/sim/não |
| add_dependency | write/board | demand_edit | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | demand_dependencies: integrante do quadro da demanda | não | não/sim/não |
| archive_demand | write/board | board_member | qualquer integrante do quadro | demands (alteração): integrante do quadro | sim | sim/sim/não |
| delete_demand | write/board | board_member | qualquer integrante do quadro; definitiva só a partir da lixeira | demands (alteração/exclusão): integrante do quadro; exclusão só de demanda na lixeira | sim | sim/sim/não |
| create_demand_with_subdemands | batch/board | board_work | administrador, coordenador ou agente do quadro | função create_demand_with_subdemands / mcp_idempotent_write + demands (inserção): integrante do quadro | não | não/não/não |
| reschedule_demand | write/board | demand_edit | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | função reschedule_demand (confere participação no quadro) | não | não/não/não |
| demand_deadline_history | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| list_subtasks | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| create_subtask | write/board | demand_edit | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | demand_subtasks: integrante da equipe da demanda | não | não/não/não |
| toggle_subtask | write/board | demand_edit | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | demand_subtasks: integrante da equipe da demanda | não | não/sim/não |
| update_subtask | write/board | demand_edit | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | demand_subtasks: integrante da equipe da demanda | não | sim/sim/não |
| delete_subtask | write/board | demand_edit | administrador, coordenador ou agente do quadro; quem criou a demanda; responsável atual | demand_subtasks: integrante da equipe da demanda | sim | sim/sim/não |
| list_comments | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| post_comment | write/board | identity | quem enxerga a demanda e o canal (interno ou público) | demand_interactions (inserção): integrante da equipe + can_view_demand_channel | não | não/não/não |
| delete_comment | write/board | owner | só quem escreveu o comentário | demand_interactions (exclusão): só o próprio comentário | sim | sim/sim/não |
| list_attachments | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_attachment_url | share/board | identity | quem enxerga a demanda | políticas de leitura da conta + regras do armazenamento | não | leitura/indisponível |
| delete_attachment | write/board | owner | só quem enviou o anexo | demand_attachments (exclusão): só quem enviou; arquivo pelas regras do armazenamento | sim | sim/sim/não |
| request_attachment_upload | write/board | identity | integrante da equipe que enxerga a demanda | demand_attachments (inserção): integrante da equipe; regras do armazenamento | não | não/não/sim |
| confirm_attachment_upload | write/board | identity | integrante da equipe que enxerga a demanda | demand_attachments (inserção): integrante da equipe | não | não/sim/não |
| start_demand_timer | write/board | demand_work | administrador, coordenador ou agente do quadro | demand_time_entries: só os próprios lançamentos, em demanda da equipe | não | não/não/não |
| stop_demand_timer | write/self | identity | a própria conta (só os próprios cronômetros) | demand_time_entries: só os próprios lançamentos | não | não/sim/não |
| get_active_timer | read/self | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| list_time_entries | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| log_time_entry | write/board | demand_work | administrador, coordenador ou agente do quadro | demand_time_entries: só os próprios lançamentos, em demanda da equipe | não | não/não/não |
| list_services | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_service | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| create_service | disabled/team | handler | ninguém (catálogo fixo) | nenhuma gravação | não | leitura/indisponível |
| update_service | disabled/team | handler | ninguém (catálogo fixo) | nenhuma gravação | não | leitura/indisponível |
| delete_service | disabled/team | handler | ninguém (catálogo fixo) | nenhuma gravação | não | leitura/indisponível |
| list_notes | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_note | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| create_note | write/team | identity | integrante da equipe | notes (inserção): is_team_member e autor = a própria conta | não | não/não/não |
| update_note | write/team | identity | quem criou a nota ou recebeu acesso de edição | notes (alteração): can_edit_note | não | sim/sim/não |
| archive_note | write/team | visible | quem criou a nota ou recebeu acesso de edição | notes (alteração): can_edit_note | sim | sim/sim/não |
| list_projects | read/project | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_project | read/project | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| list_clients | read/team | handler | quem tem acesso financeiro na equipe | finance_clients (leitura): can_read_finance_structure ou has_finance_permission finance.view_project | não | leitura/indisponível |
| create_project | write/project | identity | integrante da equipe com o perfil de acesso de edição de projetos | projects (inserção): is_team_member + has_module_permission('projects.edit') | não | não/não/não |
| link_demand_to_project | write/project | identity | quem pode editar o projeto | project_demands: has_project_edit_access | não | não/sim/não |
| list_demand_requests | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_demand_request | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| create_demand_request | write/team | team_member | integrante da equipe | demand_requests (inserção): autor = a própria conta | não | não/não/não |
| respond_to_request | admin/board | handler | aprovadores: administrador ou coordenador do quadro; administrador ou moderador da equipe | função approve_demand_request; demand_requests (alteração): aprovadores | não | sim/sim/sim |
| list_templates | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_template | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| create_template | admin/team | team_manage | administrador ou moderador da equipe | demand_templates: is_team_admin_or_moderator | não | não/não/não |
| update_template | admin/team | team_manage | administrador ou moderador da equipe | demand_templates: is_team_admin_or_moderator | não | sim/sim/não |
| delete_template | admin/team | team_manage | administrador ou moderador da equipe | demand_templates: is_team_admin_or_moderator | sim | sim/sim/não |
| list_recurring_demands | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| get_recurring_demand | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| create_recurring_demand | write/board | board_work | administrador, coordenador ou agente do quadro | recurring_demands (inserção): integrante do quadro e autor = a própria conta | não | não/não/não |
| update_recurring_demand | write/board | recurring_edit | administrador, coordenador ou agente do quadro; quem criou a recorrência | recurring_demands (alteração): integrante do quadro ou quem criou | não | sim/sim/não |
| pause_recurring | write/board | recurring_edit | administrador, coordenador ou agente do quadro; quem criou a recorrência | recurring_demands (alteração): integrante do quadro ou quem criou | não | não/sim/não |
| resume_recurring | write/board | recurring_edit | administrador, coordenador ou agente do quadro; quem criou a recorrência | recurring_demands (alteração): integrante do quadro ou quem criou | não | não/sim/não |
| delete_recurring | write/board | recurring_delete | quem criou a recorrência; administrador ou coordenador do quadro | recurring_demands (exclusão): quem criou ou is_board_admin_or_moderator | sim | sim/sim/não |
| list_notifications | read/self | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| mark_notification_read | write/self | identity | a própria conta | notifications: só os próprios avisos | não | não/sim/não |
| mark_all_read | batch/self | identity | a própria conta (todos os próprios avisos) | notifications: só os próprios avisos | não | não/sim/não |
| get_notification_preferences | read/self | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| update_notification_preferences | write/self | identity | a própria conta | user_preferences: só as próprias preferências | não | sim/sim/não |
| create_demand_share_token | share/board | board_member | qualquer integrante do quadro; ingresso automático só administrador ou coordenador do quadro | demand_share_tokens (inserção): integrante do quadro e autor = a própria conta | sim | não/não/sim |
| list_demand_share_tokens | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| revoke_demand_share_token | share/board | identity | qualquer integrante do quadro | demand_share_tokens (alteração): integrante do quadro | não | sim/sim/não |
| board_summary_stats | read/board | handler | quem enxerga o quadro (lido com as políticas da conta antes do resumo) | políticas de leitura da conta | não | leitura/indisponível |
| overdue_demands | read/board | handler | quem enxerga o quadro (lido com as políticas da conta antes do resumo) | políticas de leitura da conta | não | leitura/indisponível |
| due_soon_demands | read/board | handler | quem enxerga o quadro (lido com as políticas da conta antes do resumo) | políticas de leitura da conta | não | leitura/indisponível |
| get_operational_snapshot | read/board | handler | quem enxerga o quadro (lido com as políticas da conta antes do resumo) | políticas de leitura da conta | não | leitura/indisponível |
| risk_of_delay | read/board | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| user_productivity_stats | read/team | identity | quem enxerga o recurso | políticas de leitura da conta | não | leitura/indisponível |
| ping | read/server | identity | qualquer conta conectada | não consulta dados | não | leitura/indisponível |
| get_server_version | read/server | identity | qualquer conta conectada | não consulta dados | não | leitura/indisponível |
| list_capabilities | read/server | identity | qualquer conta conectada | não consulta dados | não | leitura/indisponível |
