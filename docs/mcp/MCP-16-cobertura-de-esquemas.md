| Família | Ferramentas com contrato | Respostas de sucesso conferidas nas fontes |
|---|---|---|
| alteração | 18 | 32 |
| ação | 5 | 5 |
| criação | 18 | 23 |
| exclusão | 9 | 11 |
| indisponível | 4 | 0 |
| leitura | 20 | 20 |
| lista | 3 | 3 |
| página | 19 | 19 |
| resumo | 5 | 5 |
| **Total** | **102 de 102** | **119** |

| Ferramenta | Família | Chaves próprias (além do envelope) | Respostas de sucesso |
|---|---|---|---|
| whoami | leitura | profile | 1 |
| get_profile | leitura | profile | 1 |
| update_profile | ação | success, effect, profile | 1 |
| list_my_teams | lista | teams, count | 1 |
| get_team | leitura | team | 1 |
| list_team_members | página | members, count, returned_count, limit, has_more, next_cursor, total_count, viewer_role, emails | 1 |
| list_team_positions | página | performances, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| join_team_with_code | ação | success, effect, already_member, team_id, role, joined_at, result | 1 |
| get_plan_limits | leitura | state, in_force, subscription, limits, limits_source | 1 |
| list_boards | página | boards, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| get_board | leitura | board, access | 1 |
| create_board | criação | success, operation, board, statuses, statuses_count, effect, already_existed, idempotency | 1 |
| update_board | alteração | success, operation, effect, board | 2 |
| archive_board | indisponível | — | 0 |
| list_board_members | página | members, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| add_board_member | criação | success, operation, member, effect, already_member, board, person | 1 |
| update_board_member_role | alteração | success, operation, effect, member, previous_role, board, person | 1 |
| remove_board_member | exclusão | success, operation, deleted_id, effect, membership_id, removed_role, scope, board, person | 1 |
| list_board_statuses | lista | statuses, count | 1 |
| list_board_services | página | services, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| attach_service_to_board | criação | success, operation, attachment, effect, already_attached, limit_change, previous_monthly_limit, unlimited, board, service | 1 |
| list_demands | página | demands, count, returned_count, limit, has_more, next_cursor, total_count, reference | 1 |
| search_demands | página | demands, count, returned_count, limit, has_more, next_cursor, total_count, reference | 1 |
| get_demand | leitura | demand, assignees, responsible, assignees_status, reference | 1 |
| create_demand | criação | success, operation, effect, demand, assignees, responsible_user_id, idempotency | 1 |
| update_demand | alteração | success, operation, effect, demand, deadline | 3 |
| move_demand | alteração | success, operation, effect, demand, transition | 3 |
| assign_demand | alteração | success, operation, effect, assignee, previous_responsible_user_id, assignees | 1 |
| add_follower | criação | success, operation, effect, assignee, role, already_linked | 2 |
| remove_follower | exclusão | success, operation, deleted_id, effect, demand_id, responsible_user_id, remaining_people | 1 |
| add_dependency | criação | success, operation, effect, dependency, already_linked | 2 |
| archive_demand | alteração | success, operation, effect, demand, trash, restore | 3 |
| delete_demand | exclusão | success, operation, deleted_id, effect, mode, restorable_until | 3 |
| create_demand_with_subdemands | criação | success, operation, result, id_map, idempotency | 1 |
| reschedule_demand | alteração | success, operation, effect, result, idempotency | 3 |
| demand_deadline_history | leitura | demand, original_due_date, current_due_date, reschedule_count, event_count, unjustified_count, changes, history_status, checks, is_overdue, reference | 1 |
| list_subtasks | página | subtasks, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| create_subtask | criação | success, operation, subtask, idempotency | 2 |
| toggle_subtask | alteração | success, operation, effect, subtask | 3 |
| update_subtask | alteração | success, operation, effect, subtask | 2 |
| delete_subtask | exclusão | success, operation, deleted_id, effect, subtask, demand_id, deleted_count | 1 |
| list_comments | página | comments, count, returned_count, limit, has_more, next_cursor, total_count, channels, kind | 1 |
| post_comment | criação | success, operation, comment, destination, channel, audience, intent, idempotency | 1 |
| delete_comment | exclusão | success, operation, deleted_id, effect, comment, demand_id, deleted_count, attachments_kept | 1 |
| list_attachments | página | attachments, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| get_attachment_url | leitura | url, file_name, expires_in | 1 |
| delete_attachment | exclusão | success, operation, deleted_id, effect, steps, resumed, attachment | 1 |
| request_attachment_upload | leitura | upload_url, storage_path, file_name, content_type, file_size, instructions | 1 |
| confirm_attachment_upload | ação | success, attachment | 1 |
| start_demand_timer | criação | success, operation, timer, closed_previous | 1 |
| stop_demand_timer | alteração | success, operation, effect, stopped | 1 |
| get_active_timer | leitura | timer | 1 |
| list_time_entries | página | entries, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| log_time_entry | criação | success, operation, entry, idempotency | 2 |
| list_services | página | services, count, returned_count, limit, has_more, next_cursor, total_count, view, scope | 1 |
| get_service | leitura | service | 1 |
| create_service | indisponível | — | 0 |
| update_service | indisponível | — | 0 |
| delete_service | indisponível | — | 0 |
| list_notes | página | notes, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| get_note | leitura | note | 1 |
| create_note | criação | success, operation, note | 1 |
| update_note | alteração | success, operation, effect, note | 1 |
| archive_note | alteração | success, operation, effect, note | 1 |
| list_projects | página | projects, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| get_project | leitura | project | 1 |
| list_clients | página | clients, count, returned_count, limit, has_more, next_cursor, total_count, view, filters | 1 (acrescentada em 29/12/2026) |
| create_project | criação | success, operation, project | 1 |
| link_demand_to_project | criação | success, operation, link | 1 |
| list_demand_requests | página | requests, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| get_demand_request | leitura | request | 1 |
| create_demand_request | criação | success, operation, request, idempotency | 2 |
| respond_to_request | alteração | success, operation, effect, request_id, status, demand_created, request, parent_id, subdemand_ids, meeting | 3 |
| list_templates | página | templates, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| get_template | leitura | template | 1 |
| create_template | criação | success, operation, template | 1 |
| update_template | alteração | success, operation, effect, template | 1 |
| delete_template | exclusão | success, operation, deleted_id, effect | 1 |
| list_recurring_demands | página | recurring, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| get_recurring_demand | leitura | recurring | 1 |
| create_recurring_demand | criação | success, operation, recurring | 1 |
| update_recurring_demand | alteração | success, operation, effect, recurring | 1 |
| pause_recurring | alteração | success, operation, effect, recurring | 1 |
| resume_recurring | alteração | success, operation, effect, recurring | 1 |
| delete_recurring | exclusão | success, operation, deleted_id, effect | 1 |
| list_notifications | página | notifications, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| mark_notification_read | alteração | success, operation, effect, notification | 1 |
| mark_all_read | ação | success, updated | 1 |
| get_notification_preferences | leitura | preferences | 1 |
| update_notification_preferences | ação | success, updated | 1 |
| create_demand_share_token | criação | success, operation, effect, token, share_url | 1 |
| list_demand_share_tokens | página | tokens, count, returned_count, limit, has_more, next_cursor, total_count | 1 |
| revoke_demand_share_token | exclusão | success, operation, deleted_id, effect | 1 |
| board_summary_stats | resumo | board, timezone, today, scope, period, definitions, current, period_flow, monthly_limit | 1 |
| overdue_demands | resumo | overdue, count, total_count, truncated, returned_count, limit, has_more, next_cursor, deadline_history_available, reference | 1 |
| due_soon_demands | resumo | due_soon, count, total_count, truncated, returned_count, limit, has_more, next_cursor, reference | 1 |
| get_operational_snapshot | resumo | status, scope, period, reference, counts, coverage, by_status, by_stage, by_priority, capacity_by_user, capacity, alerts | 1 |
| risk_of_delay | lista | at_risk, count | 1 |
| user_productivity_stats | resumo | user_id, period, total_time_seconds, total_time_hours, delivered_count | 1 |
| ping | leitura | pong | 1 |
| get_server_version | leitura | name, version, docs_url, protocol | 1 |
| list_capabilities | leitura | domains, features, envelope, error_codes | 1 |
