-- MCP-17 — estrutura (só nomes e tipos de coluna) das tabelas lidas pelas listas do MCP, para o banco local de teste.
-- Gerado a partir do catálogo do banco; sem dados, sem regras de acesso, sem valores padrão. Não é migração.

create table public.demands (
  "id" uuid primary key,
  "title" text,
  "description" text,
  "team_id" uuid,
  "status_id" uuid,
  "priority" text,
  "due_date" timestamp with time zone,
  "assigned_to" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "archived" boolean,
  "archived_at" timestamp with time zone,
  "service_id" uuid,
  "time_in_progress_seconds" integer,
  "last_started_at" timestamp with time zone,
  "board_id" uuid,
  "delivered_at" timestamp with time zone,
  "board_sequence_number" integer,
  "meet_link" text,
  "status_changed_at" timestamp with time zone,
  "status_changed_by" uuid,
  "parent_demand_id" uuid,
  "subdemand_sort_order" integer,
  "recurring_demand_id" uuid,
  "is_overdue" boolean,
  "aeiou_origin" jsonb,
  "original_due_date" timestamp with time zone,
  "trash_expires_at" timestamp with time zone,
  "effort_points" integer
);
create table public.demand_time_entries (
  "id" uuid primary key,
  "demand_id" uuid,
  "user_id" uuid,
  "started_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  "duration_seconds" integer,
  "created_at" timestamp with time zone
);
create table public.demand_templates (
  "id" uuid primary key,
  "team_id" uuid,
  "name" text,
  "title_template" text,
  "description_template" text,
  "priority" text,
  "service_id" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "board_id" uuid
);
create table public.team_members (
  "id" uuid primary key,
  "team_id" uuid,
  "user_id" uuid,
  "joined_at" timestamp with time zone,
  "position_id" uuid,
  "role" text,
  "member_kind" text
);
create table public.profiles (
  "id" uuid primary key,
  "full_name" text,
  "avatar_url" text,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "bio" text,
  "job_title" text,
  "location" text,
  "website" text,
  "linkedin_url" text,
  "github_url" text,
  "banner_url" text,
  "trial_ends_at" timestamp with time zone,
  "phone" text,
  "state" text,
  "city" text,
  "email" text,
  "is_demand_history_public" boolean,
  "profile_visibility" jsonb,
  "banner_gradient" text,
  "whatsapp_phone" text,
  "whatsapp_verified_at" timestamp with time zone,
  "default_whatsapp_board_id" uuid,
  "needs_password_reset" boolean,
  "timezone" text
);
create table public.team_performances (
  "id" uuid primary key,
  "team_id" uuid,
  "name" text,
  "description" text,
  "color" text,
  "text_color" text,
  "created_by" uuid,
  "created_at" timestamp with time zone,
  "legacy_position_id" uuid
);
create table public.team_performance_members (
  "performance_id" uuid,
  "team_member_id" uuid,
  "added_by" uuid,
  "added_at" timestamp with time zone
);
create table public.demand_subtasks (
  "id" uuid primary key,
  "demand_id" uuid,
  "title" text,
  "completed" boolean,
  "sort_order" integer,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone
);
create table public.services (
  "id" uuid primary key,
  "team_id" uuid,
  "name" text,
  "description" text,
  "estimated_hours" integer,
  "created_by" uuid,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "board_id" uuid,
  "price_cents" integer,
  "parent_id" uuid,
  "is_folder" boolean,
  "is_catalog" boolean,
  "is_active" boolean,
  "hours_min" numeric,
  "hours_max" numeric,
  "hours_unit" text,
  "sort_order" integer,
  "catalog_key" text,
  "behavior" text
);
create table public.demand_requests (
  "id" uuid primary key,
  "team_id" uuid,
  "created_by" uuid,
  "title" text,
  "description" text,
  "priority" text,
  "service_id" uuid,
  "status" text,
  "rejection_reason" text,
  "responded_by" uuid,
  "responded_at" timestamp with time zone,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "board_id" uuid,
  "payment_required" boolean,
  "payment_status" text,
  "subdemands_plan" jsonb,
  "approved_demand_id" uuid,
  "meeting_plan" jsonb
);
create table public.recurring_demands (
  "id" uuid primary key,
  "team_id" uuid,
  "board_id" uuid,
  "created_by" uuid,
  "title" text,
  "description" text,
  "priority" text,
  "status_id" uuid,
  "service_id" uuid,
  "assignee_ids" uuid[],
  "frequency" text,
  "weekdays" integer[],
  "day_of_month" integer,
  "start_date" date,
  "end_date" date,
  "is_active" boolean,
  "last_generated_at" timestamp with time zone,
  "next_run_date" date,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone
);
create table public.projects (
  "id" uuid primary key,
  "name" text,
  "color" text,
  "team_id" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "board_id" uuid,
  "finance_enabled" boolean,
  "integration_key" uuid,
  "unit_external_id" text,
  "status" text,
  "source_scenario_id" uuid,
  "performance_id" uuid,
  "finance_preset_id" uuid,
  "is_pro_bono" boolean,
  "pro_bono_reason" text,
  "marketing_budget" numeric,
  "marketing_budget_source" text,
  "contract_type_id" uuid,
  "client_id" uuid,
  "validity_start" date,
  "validity_end" date
);
create table public.notifications (
  "id" uuid primary key,
  "user_id" uuid,
  "title" text,
  "message" text,
  "type" text,
  "read" boolean,
  "link" text,
  "created_at" timestamp with time zone
);
create table public.notes (
  "id" uuid primary key,
  "team_id" uuid,
  "created_by" uuid,
  "title" text,
  "content" text,
  "icon" text,
  "cover_url" text,
  "is_public" boolean,
  "archived" boolean,
  "parent_id" uuid,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "tags" text[]
);
create table public.demand_interactions (
  "id" uuid primary key,
  "demand_id" uuid,
  "user_id" uuid,
  "interaction_type" text,
  "content" text,
  "metadata" jsonb,
  "created_at" timestamp with time zone,
  "channel" text
);
create table public.demand_attachments (
  "id" uuid primary key,
  "demand_id" uuid,
  "file_name" text,
  "file_path" text,
  "file_type" text,
  "file_size" integer,
  "uploaded_by" uuid,
  "created_at" timestamp with time zone,
  "interaction_id" uuid
);
create table public.board_services (
  "id" uuid primary key,
  "board_id" uuid,
  "service_id" uuid,
  "monthly_limit" integer,
  "created_at" timestamp with time zone
);
create table public.boards (
  "id" uuid primary key,
  "team_id" uuid,
  "name" text,
  "description" text,
  "is_default" boolean,
  "monthly_demand_limit" integer,
  "created_by" uuid,
  "created_at" timestamp with time zone,
  "updated_at" timestamp with time zone,
  "whatsapp_enabled" boolean,
  "kanban_cleared_at" timestamp with time zone
);
create table public.board_members (
  "id" uuid primary key,
  "board_id" uuid,
  "user_id" uuid,
  "role" text,
  "added_by" uuid,
  "joined_at" timestamp with time zone
);
create table public.demand_share_tokens (
  "id" uuid primary key,
  "demand_id" uuid,
  "token" text,
  "created_by" uuid,
  "created_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "is_active" boolean,
  "auto_join_board" boolean
);

alter table public.board_members add constraint board_members_added_by_fkey foreign key ("added_by") references public.profiles ("id");
alter table public.board_members add constraint board_members_board_id_fkey foreign key ("board_id") references public.boards ("id");
alter table public.board_members add constraint board_members_user_id_fkey foreign key ("user_id") references public.profiles ("id");
alter table public.board_services add constraint board_services_board_id_fkey foreign key ("board_id") references public.boards ("id");
alter table public.board_services add constraint board_services_service_id_fkey foreign key ("service_id") references public.services ("id");
alter table public.demand_attachments add constraint demand_attachments_demand_id_fkey foreign key ("demand_id") references public.demands ("id");
alter table public.demand_attachments add constraint demand_attachments_interaction_id_fkey foreign key ("interaction_id") references public.demand_interactions ("id");
alter table public.demand_attachments add constraint demand_attachments_uploaded_by_fkey foreign key ("uploaded_by") references public.profiles ("id");
alter table public.demand_interactions add constraint demand_interactions_demand_id_fkey foreign key ("demand_id") references public.demands ("id");
alter table public.demand_interactions add constraint demand_interactions_user_id_fkey foreign key ("user_id") references public.profiles ("id");
alter table public.demand_requests add constraint demand_requests_approved_demand_id_fkey foreign key ("approved_demand_id") references public.demands ("id");
alter table public.demand_requests add constraint demand_requests_board_id_fkey foreign key ("board_id") references public.boards ("id");
alter table public.demand_requests add constraint demand_requests_created_by_fkey foreign key ("created_by") references public.profiles ("id");
alter table public.demand_requests add constraint demand_requests_responded_by_fkey foreign key ("responded_by") references public.profiles ("id");
alter table public.demand_requests add constraint demand_requests_service_id_fkey foreign key ("service_id") references public.services ("id");
alter table public.demand_share_tokens add constraint demand_share_tokens_demand_id_fkey foreign key ("demand_id") references public.demands ("id");
alter table public.demand_subtasks add constraint demand_subtasks_demand_id_fkey foreign key ("demand_id") references public.demands ("id");
alter table public.demand_templates add constraint demand_templates_board_id_fkey foreign key ("board_id") references public.boards ("id");
alter table public.demand_templates add constraint demand_templates_created_by_fkey foreign key ("created_by") references public.profiles ("id");
alter table public.demand_templates add constraint demand_templates_service_id_fkey foreign key ("service_id") references public.services ("id");
alter table public.demand_time_entries add constraint demand_time_entries_demand_id_fkey foreign key ("demand_id") references public.demands ("id");
alter table public.demands add constraint demands_assigned_to_fkey foreign key ("assigned_to") references public.profiles ("id");
alter table public.demands add constraint demands_board_id_fkey foreign key ("board_id") references public.boards ("id");
alter table public.demands add constraint demands_created_by_fkey foreign key ("created_by") references public.profiles ("id");
alter table public.demands add constraint demands_parent_demand_id_fkey foreign key ("parent_demand_id") references public.demands ("id");
alter table public.demands add constraint demands_recurring_demand_id_fkey foreign key ("recurring_demand_id") references public.recurring_demands ("id");
alter table public.demands add constraint demands_service_id_fkey foreign key ("service_id") references public.services ("id");
alter table public.demands add constraint demands_status_changed_by_fkey foreign key ("status_changed_by") references public.profiles ("id");
alter table public.notes add constraint notes_created_by_fkey foreign key ("created_by") references public.profiles ("id");
alter table public.notes add constraint notes_parent_id_fkey foreign key ("parent_id") references public.notes ("id");
alter table public.profiles add constraint profiles_default_whatsapp_board_id_fkey foreign key ("default_whatsapp_board_id") references public.boards ("id");
alter table public.projects add constraint projects_board_id_fkey foreign key ("board_id") references public.boards ("id");
alter table public.projects add constraint projects_created_by_fkey foreign key ("created_by") references public.profiles ("id");
alter table public.projects add constraint projects_performance_id_fkey foreign key ("performance_id") references public.team_performances ("id");
alter table public.recurring_demands add constraint recurring_demands_board_id_fkey foreign key ("board_id") references public.boards ("id");
alter table public.recurring_demands add constraint recurring_demands_service_id_fkey foreign key ("service_id") references public.services ("id");
alter table public.services add constraint services_board_id_fkey foreign key ("board_id") references public.boards ("id");
alter table public.services add constraint services_parent_id_fkey foreign key ("parent_id") references public.services ("id");
alter table public.team_members add constraint team_members_user_id_fkey foreign key ("user_id") references public.profiles ("id");
alter table public.team_performance_members add constraint team_performance_members_performance_id_fkey foreign key ("performance_id") references public.team_performances ("id");
alter table public.team_performance_members add constraint team_performance_members_team_member_id_fkey foreign key ("team_member_id") references public.team_members ("id");
