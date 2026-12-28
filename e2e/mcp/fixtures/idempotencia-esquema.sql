-- MCP-18 — estrutura (colunas, obrigatoriedade e valores padrão simples) das tabelas gravadas pelos comandos protegidos,
-- para o banco local de teste. Gerado a partir do catálogo do banco; sem dados, sem regras de acesso, sem gatilhos. Não é migração.

create table public.teams (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null,
  "description" text,
  "access_code" text not null,
  "created_by" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "scope_description" text,
  "contract_start_date" date,
  "contract_end_date" date,
  "monthly_demand_limit" integer default 0,
  "active" boolean default true
);
create table public.team_members (
  "id" uuid primary key default gen_random_uuid(),
  "team_id" uuid not null,
  "user_id" uuid not null,
  "joined_at" timestamp with time zone default now() not null,
  "position_id" uuid,
  "role" text default 'requester'::text not null,
  "member_kind" text default 'internal'::text not null
);
create table public.profiles (
  "id" uuid primary key default gen_random_uuid(),
  "full_name" text not null,
  "avatar_url" text,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "bio" text,
  "job_title" text,
  "location" text,
  "website" text,
  "linkedin_url" text,
  "github_url" text,
  "banner_url" text,
  "trial_ends_at" timestamp with time zone default (now() + '10 days'::interval),
  "phone" text,
  "state" text,
  "city" text,
  "email" text,
  "is_demand_history_public" boolean default false not null,
  "profile_visibility" jsonb default '{}'::jsonb not null,
  "banner_gradient" text,
  "whatsapp_phone" text,
  "whatsapp_verified_at" timestamp with time zone,
  "default_whatsapp_board_id" uuid,
  "needs_password_reset" boolean default false not null,
  "timezone" text
);
create table public.boards (
  "id" uuid primary key default gen_random_uuid(),
  "team_id" uuid not null,
  "name" text not null,
  "description" text,
  "is_default" boolean default false,
  "monthly_demand_limit" integer default 0,
  "created_by" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "whatsapp_enabled" boolean default false not null,
  "kanban_cleared_at" timestamp with time zone
);
create table public.board_members (
  "id" uuid primary key default gen_random_uuid(),
  "board_id" uuid not null,
  "user_id" uuid not null,
  "role" text default 'requester'::text not null,
  "added_by" uuid,
  "joined_at" timestamp with time zone default now() not null
);
create table public.board_statuses (
  "id" uuid primary key default gen_random_uuid(),
  "board_id" uuid not null,
  "status_id" uuid not null,
  "position" integer default 0 not null,
  "is_active" boolean default true not null,
  "created_at" timestamp with time zone default now() not null,
  "adjustment_type" text default 'none'::text,
  "visible_to_roles" text[]
);
create table public.demand_statuses (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null,
  "color" text default '#6B7280'::text not null,
  "is_system" boolean default false,
  "created_at" timestamp with time zone default now() not null,
  "board_id" uuid
);
create table public.demands (
  "id" uuid primary key default gen_random_uuid(),
  "title" text not null,
  "description" text,
  "team_id" uuid not null,
  "status_id" uuid not null,
  "priority" text default 'média'::text,
  "due_date" timestamp with time zone,
  "assigned_to" uuid,
  "created_by" uuid not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "archived" boolean default false not null,
  "archived_at" timestamp with time zone,
  "service_id" uuid,
  "time_in_progress_seconds" integer default 0,
  "last_started_at" timestamp with time zone,
  "board_id" uuid not null,
  "delivered_at" timestamp with time zone,
  "board_sequence_number" integer,
  "meet_link" text,
  "status_changed_at" timestamp with time zone default now(),
  "status_changed_by" uuid,
  "parent_demand_id" uuid,
  "subdemand_sort_order" integer,
  "recurring_demand_id" uuid,
  "is_overdue" boolean default false not null,
  "aeiou_origin" jsonb,
  "original_due_date" timestamp with time zone,
  "trash_expires_at" timestamp with time zone,
  "effort_points" integer default 5 not null
);
create table public.demand_assignees (
  "id" uuid primary key default gen_random_uuid(),
  "demand_id" uuid not null,
  "user_id" uuid not null,
  "assigned_at" timestamp with time zone default now(),
  "is_primary" boolean default false not null
);
create table public.demand_dependencies (
  "id" uuid primary key default gen_random_uuid(),
  "demand_id" uuid not null,
  "depends_on_demand_id" uuid not null,
  "created_at" timestamp with time zone default now()
);
create table public.demand_requests (
  "id" uuid primary key default gen_random_uuid(),
  "team_id" uuid not null,
  "created_by" uuid not null,
  "title" text not null,
  "description" text,
  "priority" text default 'média'::text,
  "service_id" uuid,
  "status" text default 'pending'::text not null,
  "rejection_reason" text,
  "responded_by" uuid,
  "responded_at" timestamp with time zone,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null,
  "board_id" uuid,
  "payment_required" boolean default true,
  "payment_status" text default 'not_required'::text,
  "subdemands_plan" jsonb default '[]'::jsonb not null,
  "approved_demand_id" uuid,
  "meeting_plan" jsonb
);
create table public.demand_interactions (
  "id" uuid primary key default gen_random_uuid(),
  "demand_id" uuid not null,
  "user_id" uuid not null,
  "interaction_type" text not null,
  "content" text,
  "metadata" jsonb,
  "created_at" timestamp with time zone default now() not null,
  "channel" text default 'general'::text not null
);
create table public.demand_time_entries (
  "id" uuid primary key default gen_random_uuid(),
  "demand_id" uuid not null,
  "user_id" uuid not null,
  "started_at" timestamp with time zone default now() not null,
  "ended_at" timestamp with time zone,
  "duration_seconds" integer default 0,
  "created_at" timestamp with time zone default now() not null
);
create table public.demand_subtasks (
  "id" uuid primary key default gen_random_uuid(),
  "demand_id" uuid not null,
  "title" text not null,
  "completed" boolean default false not null,
  "sort_order" integer default 0 not null,
  "created_at" timestamp with time zone default now() not null,
  "updated_at" timestamp with time zone default now() not null
);
