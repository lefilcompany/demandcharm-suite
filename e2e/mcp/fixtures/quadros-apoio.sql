-- MCP-22 — apoio do banco local de teste para quadros. Carregar depois de permissoes-esquema.sql (só a estrutura).
-- Não é migração e nunca é aplicado no SoMA+.
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;
grant usage on schema auth to anon, authenticated;

-- Tipos e vínculos como no SoMA+ (a estrutura base guarda os papéis como texto).
create type public.team_role as enum ('admin', 'moderator', 'requester', 'executor');
create type public.adjustment_type as enum ('none', 'internal', 'external');
alter table public.team_members alter column role drop default, alter column role type public.team_role using role::public.team_role, alter column role set default 'requester';
alter table public.board_members alter column role drop default, alter column role type public.team_role using role::public.team_role, alter column role set default 'requester';
alter table public.board_statuses alter column adjustment_type drop default, alter column adjustment_type type public.adjustment_type using adjustment_type::public.adjustment_type, alter column adjustment_type set default 'none';
alter table public.team_members add unique (team_id, user_id);
alter table public.board_members add unique (board_id, user_id);
alter table public.board_statuses add unique (board_id, status_id), add foreign key (status_id) references public.demand_statuses(id);
alter table public.board_services alter column id set default gen_random_uuid(), alter column created_at set default now();

-- Plano e assinatura (limite de quadros) e ligação de projetos a quadros e demandas (acesso parcial).
create table public.plans (id uuid primary key default gen_random_uuid(), name text not null, slug text not null, max_boards integer default 1, max_members integer default 3, is_active boolean default true);
create table public.subscriptions (id uuid primary key default gen_random_uuid(), team_id uuid not null unique, plan_id uuid not null references public.plans(id), status text not null default 'active', trial_ends_at timestamptz, updated_at timestamptz default now());
create table public.project_boards (project_id uuid not null, board_id uuid not null, valid_from date not null default '2000-01-01', valid_to date);
create table public.project_demands (project_id uuid not null, demand_id uuid not null);
create table public.project_members (project_id uuid not null, user_id uuid not null);

-- ── Funções copiadas sem alteração do banco do SoMA+ ──
CREATE OR REPLACE FUNCTION public.get_user_board_ids(_user_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ SELECT board_id FROM public.board_members WHERE user_id = _user_id $function$;

CREATE OR REPLACE FUNCTION public.is_board_member(_user_id uuid, _board_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.board_members WHERE user_id = _user_id AND board_id = _board_id)
$function$;

CREATE OR REPLACE FUNCTION public.is_board_admin_or_moderator(_user_id uuid, _board_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.board_members WHERE board_id = _board_id AND user_id = _user_id AND role IN ('admin','moderator'))
$function$;

CREATE OR REPLACE FUNCTION public.enforce_board_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_plan public.plans; v_count integer;
BEGIN
  v_plan := public.get_team_active_plan(NEW.team_id);
  IF v_plan IS NULL OR v_plan.max_boards = -1 THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_count FROM public.boards WHERE team_id = NEW.team_id;
  IF v_count >= v_plan.max_boards THEN
    RAISE EXCEPTION 'PLAN_LIMIT_BOARDS: O plano % permite até % quadro(s). Faça upgrade para criar mais.', v_plan.name, v_plan.max_boards USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_board_with_services(p_team_id uuid, p_name text, p_description text DEFAULT NULL::text, p_services jsonb DEFAULT '[]'::jsonb, p_stages jsonb DEFAULT NULL::jsonb, p_members jsonb DEFAULT '[]'::jsonb)
 RETURNS boards
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user_id UUID := auth.uid(); v_new_board public.boards; v_trim_name TEXT := trim(p_name); v_stages jsonb := p_stages; v_invalid_service UUID;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = 'PGRST301'; END IF;
  IF NOT public.is_team_admin_or_moderator(v_user_id, p_team_id) THEN RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501'; END IF;
  IF v_trim_name IS NULL OR v_trim_name = '' THEN RAISE EXCEPTION 'Board name is required' USING ERRCODE = '22000'; END IF;
  IF length(v_trim_name) > 100 THEN RAISE EXCEPTION 'Board name too long' USING ERRCODE = '22000'; END IF;
  IF EXISTS (SELECT 1 FROM public.boards WHERE team_id = p_team_id AND lower(trim(name)) = lower(v_trim_name)) THEN
    RAISE EXCEPTION 'A board with this name already exists' USING ERRCODE = '23505';
  END IF;
  IF v_stages IS NULL OR jsonb_typeof(v_stages) <> 'array' OR jsonb_array_length(v_stages) = 0 THEN
    v_stages := '[{"name":"Fazendo","color":"#3B82F6","adjustment_type":"none"},{"name":"Aprovação Interna","color":"#3B82F6","adjustment_type":"internal"},{"name":"Em Ajuste","color":"#9333EA","adjustment_type":"none"},{"name":"Entregue","color":"#10B981","adjustment_type":"none"}]'::jsonb;
  END IF;
  SELECT COALESCE(jsonb_agg(s.value ORDER BY ord), '[]'::jsonb) INTO v_stages
  FROM jsonb_array_elements(v_stages) WITH ORDINALITY AS s(value, ord)
  WHERE lower(trim(s.value->>'name')) <> 'a iniciar';
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_stages) s WHERE lower(trim(s.value->>'name')) = 'backlog'
  ) THEN
    v_stages := '[{"name":"Backlog","color":"#64748B","adjustment_type":"none"}]'::jsonb || v_stages;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_stages) s WHERE lower(trim(s.value->>'name')) = 'solicitações'
  ) THEN
    v_stages := '[{"name":"Solicitações","color":"#EC4899","adjustment_type":"none"}]'::jsonb || v_stages;
  END IF;
  IF p_services IS NOT NULL AND jsonb_typeof(p_services) = 'array' AND jsonb_array_length(p_services) > 0 THEN
    SELECT (s->>'service_id')::uuid INTO v_invalid_service FROM jsonb_array_elements(p_services) s
    WHERE NOT EXISTS (SELECT 1 FROM public.services sv WHERE sv.id = (s->>'service_id')::uuid AND sv.team_id = p_team_id) LIMIT 1;
    IF v_invalid_service IS NOT NULL THEN RAISE EXCEPTION 'Service % does not belong to this team', v_invalid_service USING ERRCODE = '22000'; END IF;
  END IF;
  INSERT INTO public.boards (team_id, name, description, created_by, is_default, monthly_demand_limit)
  VALUES (p_team_id, v_trim_name, nullif(trim(p_description), ''), v_user_id, false, 0)
  RETURNING * INTO v_new_board;
  WITH base AS (
    SELECT v_user_id AS user_id, 'admin'::team_role AS role, 1 AS prio
    UNION ALL SELECT (m->>'user_id')::uuid, COALESCE(NULLIF(m->>'role',''), 'executor')::team_role, 2
    FROM jsonb_array_elements(COALESCE(p_members, '[]'::jsonb)) m
    WHERE EXISTS (SELECT 1 FROM public.team_members tm2 WHERE tm2.team_id = p_team_id AND tm2.user_id = (m->>'user_id')::uuid)
  ), ranked AS (SELECT user_id, role, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY prio) AS rn FROM base)
  INSERT INTO public.board_members (board_id, user_id, role, added_by)
  SELECT v_new_board.id, user_id, role, v_user_id FROM ranked WHERE rn = 1
  ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role;
  WITH stages_in AS (
    SELECT ord - 1 AS pos, trim(s.value->>'name') AS name,
      COALESCE(NULLIF(s.value->>'color',''), '#6B7280') AS color,
      COALESCE(NULLIF(s.value->>'adjustment_type',''), 'none')::adjustment_type AS adj
    FROM jsonb_array_elements(v_stages) WITH ORDINALITY AS s(value, ord)
  ), inserted_status AS (
    INSERT INTO public.demand_statuses (name, color, board_id, is_system)
    SELECT name, color, v_new_board.id, true FROM stages_in ORDER BY pos
    RETURNING id, name
  ), pairs AS (
    SELECT si.pos, si.adj, (SELECT i.id FROM inserted_status i WHERE i.name = si.name LIMIT 1) AS status_id FROM stages_in si
  )
  INSERT INTO public.board_statuses (board_id, status_id, position, is_active, adjustment_type)
  SELECT v_new_board.id, status_id, pos, true, adj FROM pairs WHERE status_id IS NOT NULL;
  IF NOT EXISTS (SELECT 1 FROM public.demand_statuses WHERE board_id = v_new_board.id AND lower(name) = 'entregue') THEN
    WITH ins AS (INSERT INTO public.demand_statuses (name, color, board_id, is_system) VALUES ('Entregue', '#10B981', v_new_board.id, true) RETURNING id)
    INSERT INTO public.board_statuses (board_id, status_id, position, is_active, adjustment_type)
    SELECT v_new_board.id, ins.id, (SELECT COALESCE(MAX(position), -1) + 1 FROM public.board_statuses WHERE board_id = v_new_board.id), true, 'none'::adjustment_type FROM ins;
  END IF;
  IF p_services IS NOT NULL AND jsonb_typeof(p_services) = 'array' AND jsonb_array_length(p_services) > 0 THEN
    INSERT INTO public.board_services (board_id, service_id, monthly_limit)
    SELECT v_new_board.id, (s->>'service_id')::uuid, COALESCE((s->>'monthly_limit')::int, 0)
    FROM jsonb_array_elements(p_services) s
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN v_new_board;
END;
$function$;

CREATE FUNCTION public.get_team_active_plan(_team_id uuid)
 RETURNS plans
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_plan public.plans;
BEGIN
  SELECT p.* INTO v_plan FROM public.subscriptions s
  JOIN public.plans p ON p.id = s.plan_id
  WHERE s.team_id = _team_id
    AND (s.status = 'active' OR (s.status = 'trialing' AND (s.trial_ends_at IS NULL OR s.trial_ends_at > now())))
  ORDER BY CASE WHEN s.status = 'active' THEN 0 ELSE 1 END, s.updated_at DESC
  LIMIT 1;
  IF v_plan IS NULL THEN
    SELECT * INTO v_plan FROM public.plans WHERE slug = 'starter' AND is_active = true LIMIT 1;
  END IF;
  RETURN v_plan;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $function$;

CREATE OR REPLACE FUNCTION public.requester_can_read_work(_uid uuid, _board uuid, _team uuid, _creator uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 SELECT _uid IS NOT NULL AND (_creator = _uid OR NOT (
   COALESCE((SELECT bm.role = 'requester' FROM board_members bm WHERE bm.board_id=_board AND bm.user_id=_uid),
     EXISTS (SELECT 1 FROM board_members bm JOIN boards b ON b.id=bm.board_id WHERE bm.user_id=_uid AND bm.role='requester' AND b.team_id=_team)
     OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.user_id=_uid AND tm.team_id=_team AND tm.role='requester'))
 ));
$function$;

-- SIMPLIFICADAS: no SoMA+ estas três também consideram o perfil "gestor de projetos" e o gestor financeiro
-- (tabelas de perfis de acesso, fora deste banco local).
CREATE FUNCTION public.is_team_admin_or_moderator(_user_id uuid, _team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE user_id = _user_id AND team_id = _team_id AND role IN ('admin','moderator'))
$function$;
CREATE FUNCTION public.is_team_admin_or_moderator_for_board(_user_id uuid, _board_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.boards b JOIN public.team_members tm ON tm.team_id = b.team_id
    WHERE b.id = _board_id AND tm.user_id = _user_id AND tm.role IN ('admin','moderator'))
$function$;
CREATE FUNCTION public.can_view_project(_user_id uuid, _project_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT _user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.projects p WHERE p.id = _project_id AND (
      p.created_by = _user_id
      OR EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.team_id = p.team_id AND tm.user_id = _user_id AND tm.role = 'admin')
      OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = p.id AND pm.user_id = _user_id)
    ));
$function$;
CREATE FUNCTION public.is_team_owner(_user_id uuid, _team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = _team_id AND t.created_by = _user_id)
$function$;
CREATE FUNCTION public.get_user_team_ids(_user_id uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT team_id FROM public.team_members WHERE user_id = _user_id $function$;

CREATE OR REPLACE FUNCTION public.get_user_project_demand_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 WITH visible_projects AS MATERIALIZED (
   SELECT p.id, p.team_id FROM public.projects p
   WHERE public.can_view_project((select auth.uid()), p.id)
 ), exclusive_boards AS (
   SELECT DISTINCT pb.project_id, pb.board_id, vp.team_id
   FROM public.project_boards pb JOIN visible_projects vp ON vp.id=pb.project_id
   WHERE pb.valid_from <= (now() AT TIME ZONE 'America/Sao_Paulo')::date
     AND (pb.valid_to IS NULL OR pb.valid_to >= (now() AT TIME ZONE 'America/Sao_Paulo')::date)
     AND NOT EXISTS (
       SELECT 1 FROM public.project_boards other
       WHERE other.board_id=pb.board_id AND other.project_id<>pb.project_id
       AND other.valid_from <= (now() AT TIME ZONE 'America/Sao_Paulo')::date
       AND (other.valid_to IS NULL OR other.valid_to >= (now() AT TIME ZONE 'America/Sao_Paulo')::date)
     )
 )
 SELECT d.id FROM public.demands d JOIN exclusive_boards b ON b.board_id=d.board_id AND b.team_id=d.team_id AND public.requester_can_read_work((select auth.uid()),d.board_id,d.team_id,d.created_by)
 UNION
 SELECT d.id FROM public.project_demands pd JOIN visible_projects vp ON vp.id=pd.project_id
 JOIN public.demands d ON d.id=pd.demand_id AND d.team_id=vp.team_id AND public.requester_can_read_work((select auth.uid()),d.board_id,d.team_id,d.created_by);
$function$;

create trigger trg_enforce_board_limit before insert on public.boards for each row execute function public.enforce_board_limit();
create trigger update_boards_updated_at before update on public.boards for each row execute function public.handle_updated_at();
-- O gatilho que inclui gestores de projeto em quadros novos depende dos perfis de acesso e fica fora deste banco local.

-- ── Substitutos locais das funções de resumo ──
-- Mesma assinatura e mesmos campos lidos pelo MCP, contando as demandas do quadro SEM conferir quem chama:
-- é o pior caso (e o comportamento registrado na MCP-14 para a função real). O que se exercita aqui é a
-- barreira do MCP antes da função, não o cálculo, conferido na MCP-06/07.
create function public.board_demand_facts(p_board_id uuid, p_tz text default 'America/Fortaleza')
returns table (id uuid, stage_name text, due_on date, days_overdue int, due_in_days int, is_overdue_now boolean, is_delivered boolean)
language sql stable security definer set search_path to 'public' as $$
  select d.id, s.name, d.due_date::date, greatest(0, (now()::date - d.due_date::date))::int, (d.due_date::date - now()::date)::int,
         d.due_date is not null and d.due_date::date < now()::date and d.delivered_at is null, d.delivered_at is not null
  from public.demands d left join public.demand_statuses s on s.id = d.status_id where d.board_id = p_board_id and not d.archived
$$;
create function public.get_board_metrics(p_board_id uuid, p_from date default null, p_to date default null, p_member_id uuid default null, p_tz text default 'America/Fortaleza')
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('board', jsonb_build_object('id', b.id, 'name', b.name), 'timezone', p_tz, 'today', now()::date::text,
    'current', jsonb_build_object('active_total', (select count(*) from public.demands d where d.board_id = b.id and not d.archived)))
  from public.boards b where b.id = p_board_id
$$;
create table public.demand_due_date_changes (id uuid primary key default gen_random_uuid(), demand_id uuid, previous_due_date timestamptz, new_due_date timestamptz, reason text, created_at timestamptz default now());

-- ── Regras de acesso copiadas das políticas do SoMA+ ──
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.boards enable row level security;
alter table public.board_members enable row level security;
alter table public.board_statuses enable row level security;
alter table public.demands enable row level security;
create policy "Users can view their teams" on public.teams for select to authenticated using ((auth.uid() = created_by) or (auth.uid() in (select team_members.user_id from team_members where team_members.team_id = teams.id)));
create policy "Users can view team members of their teams" on public.team_members for select to public using (team_id in (select get_user_team_ids((select auth.uid()))));
create policy "Board members can view their boards" on public.boards for select to public using (id in (select get_user_board_ids(auth.uid())));
create policy "Team members can view boards" on public.boards for select to authenticated using ((id in (select board_members.board_id from board_members where board_members.user_id = auth.uid())) or is_team_admin_or_moderator(auth.uid(), team_id));
create policy "Team owners can create boards" on public.boards for insert to authenticated with check (is_team_owner(auth.uid(), team_id));
create policy "Board admins can update boards" on public.boards for update to authenticated using (is_board_admin_or_moderator(auth.uid(), id)) with check (is_board_admin_or_moderator(auth.uid(), id));
create policy "Board admins/moderators can update boards" on public.boards for update to authenticated using (is_board_admin_or_moderator(auth.uid(), id));
create policy "Board members can view other members" on public.board_members for select to public using (board_id in (select get_user_board_ids((select auth.uid()))));
create policy "Team admins/moderators can view board members" on public.board_members for select to public using (is_team_admin_or_moderator_for_board((select auth.uid()), board_id));
create policy board_statuses_select on public.board_statuses for select to authenticated using (is_board_member(auth.uid(), board_id) or is_team_admin_or_moderator_for_board(auth.uid(), board_id));
create policy "Board members can view demands" on public.demands for select to public using (board_id in (select get_user_board_ids((select auth.uid()))));
create policy "Project viewers can read project demands" on public.demands for select to authenticated using (id in (select get_user_project_demand_ids()));
create policy requester_own_demands on public.demands as restrictive for select to authenticated using (requester_can_read_work((select auth.uid()), board_id, team_id, created_by));
-- demand_statuses fica sem regra local: as políticas dessa tabela não foram copiadas; nome e cor da etapa não são o objeto deste teste.

-- MCP-25: as listas de demandas leem o responsável junto com a demanda; a API de dados só junta tabelas ligadas por chave, como no SoMA+.
alter table public.demand_assignees add foreign key (demand_id) references public.demands(id) on delete cascade;
