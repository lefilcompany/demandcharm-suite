-- MCP-21 — estrutura das tabelas de perfil, equipe, vínculo, plano e assinatura para o banco local de teste.
-- Colunas, obrigatoriedade e valores padrão copiados do catálogo do banco; sem dados. Não é migração e nunca é aplicado no SoMA+.
create type public.team_role as enum ('admin', 'moderator', 'requester', 'executor');
create type public.app_role as enum ('admin', 'member');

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
create table public.teams (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null,
  "description" text,
  "access_code" text not null unique,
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
  "team_id" uuid not null references public.teams(id) on delete cascade,
  "user_id" uuid not null references public.profiles(id) on delete cascade,
  "joined_at" timestamp with time zone default now() not null,
  "position_id" uuid,
  "role" public.team_role default 'requester'::public.team_role not null,
  "member_kind" text default 'internal'::text not null,
  constraint team_members_team_id_user_id_key unique (team_id, user_id)
);
create table public.plans (id uuid primary key default gen_random_uuid(), name text not null, slug text not null, description text, price_cents integer not null default 0, billing_period text not null default 'monthly'::text, max_teams integer default 1, max_boards integer default 1, max_members integer default 3, max_demands_per_month integer default 30, max_services integer default 5, max_notes integer default 0, features jsonb default '{}'::jsonb, is_active boolean default true, sort_order integer default 0, created_at timestamp with time zone default now(), currency text not null default 'BRL'::text, price_cents_monthly integer not null default 0, price_cents_yearly integer not null default 0, promo_price_cents_monthly integer, promo_price_cents_yearly integer);
create table public.subscriptions (id uuid primary key default gen_random_uuid(), team_id uuid not null unique references public.teams(id) on delete cascade, plan_id uuid not null references public.plans(id), status text not null default 'active'::text, current_period_start timestamp with time zone not null default now(), current_period_end timestamp with time zone, stripe_subscription_id text, stripe_customer_id text, cancel_at_period_end boolean default false, trial_ends_at timestamp with time zone, created_at timestamp with time zone default now(), updated_at timestamp with time zone default now());
create table public.user_roles (id uuid primary key default gen_random_uuid(), user_id uuid not null, role public.app_role not null default 'member'::public.app_role, created_at timestamp with time zone not null default now());
