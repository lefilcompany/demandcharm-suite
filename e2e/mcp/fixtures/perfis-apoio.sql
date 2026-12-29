-- MCP-21 — apoio do banco local de teste: identidade da chamada, funções e regras de acesso do aplicativo.
-- Não é migração e nunca é aplicado no SoMA+.
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;
grant usage on schema auth to anon, authenticated;

-- Funções copiadas sem alteração do banco do SoMA+ (só a definição).
CREATE FUNCTION public.has_role(_user_id uuid, _role app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$function$;
CREATE FUNCTION public.is_team_creator(_user_id uuid, _team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = _team_id AND t.created_by = _user_id); $function$;
CREATE FUNCTION public.is_team_member(_user_id uuid, _team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE user_id = _user_id AND team_id = _team_id)
$function$;
CREATE FUNCTION public.is_team_owner(_user_id uuid, _team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = _team_id AND t.created_by = _user_id)
$function$;
CREATE FUNCTION public.get_user_team_ids(_user_id uuid) RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT team_id FROM public.team_members WHERE user_id = _user_id $function$;
-- SIMPLIFICADA: no SoMA+ também vale para o perfil "gestor de projetos" (tabelas de perfis de acesso, fora deste banco local).
CREATE FUNCTION public.is_team_admin(_user_id uuid, _team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE user_id = _user_id AND team_id = _team_id AND role = 'admin')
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

CREATE FUNCTION public.enforce_team_member_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_plan public.plans; v_count integer;
BEGIN
  v_plan := public.get_team_active_plan(NEW.team_id);
  IF v_plan IS NULL OR v_plan.max_members = -1 THEN RETURN NEW; END IF;
  SELECT count(*) INTO v_count FROM public.team_members WHERE team_id = NEW.team_id;
  IF v_count >= v_plan.max_members THEN
    RAISE EXCEPTION 'PLAN_LIMIT_MEMBERS: O plano % permite até % membro(s) por equipe. Faça upgrade para adicionar mais.', v_plan.name, v_plan.max_members USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$function$;
create trigger trg_enforce_team_member_limit before insert on public.team_members for each row execute function public.enforce_team_member_limit();

CREATE FUNCTION public.join_team_with_code(p_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_team_id uuid; v_user_id uuid;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT id INTO v_team_id FROM teams WHERE access_code = upper(trim(p_code));
  IF v_team_id IS NULL THEN RAISE EXCEPTION 'Invalid access code'; END IF;
  INSERT INTO team_members (team_id, user_id, role) VALUES (v_team_id, v_user_id, 'requester'::team_role);
  RETURN v_team_id;
END; $function$;

-- No SoMA+ o gatilho set_updated_at_profiles faz o mesmo.
create function public.touch_updated_at() returns trigger language plpgsql as $$ begin new.updated_at := clock_timestamp(); return new; end $$;
create trigger set_updated_at_profiles before update on public.profiles for each row execute function public.touch_updated_at();

-- Regras de acesso copiadas das políticas do SoMA+ para estas tabelas.
alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.user_roles enable row level security;

create policy "Anyone can view active plans" on public.plans for select to public using (is_active = true);
create policy "Users can insert own profile" on public.profiles for insert to authenticated with check (auth.uid() = id);
create policy "Admins can view all profiles" on public.profiles for select to authenticated using (has_role((select auth.uid()), 'admin'::app_role));
-- No SoMA+ há um terceiro ramo (colegas de quadro); quadros não existem neste banco local.
create policy "Team members can view teammate profiles" on public.profiles for select to authenticated using (
  ((select auth.uid()) = id) or (id in (select tm.user_id from team_members tm where tm.team_id in (select get_user_team_ids((select auth.uid()))))));
create policy "Users can update own profile" on public.profiles for update to public using ((select auth.uid()) = id);
create policy "Admins can view all subscriptions" on public.subscriptions for select to authenticated using (has_role(auth.uid(), 'admin'::app_role));
create policy "Team members can view their subscription" on public.subscriptions for select to public using (is_team_member(auth.uid(), team_id));
create policy "Team admins can update subscription" on public.subscriptions for update to public using (is_team_admin(auth.uid(), team_id));
create policy "Team owners can remove members" on public.team_members for delete to authenticated using (is_team_owner((select auth.uid()), team_id) or is_team_admin((select auth.uid()), team_id));
create policy "Users can leave teams" on public.team_members for delete to public using ((select auth.uid()) = user_id);
create policy "Team owners can add members" on public.team_members for insert to authenticated with check ((is_team_owner((select auth.uid()), team_id) or is_team_admin((select auth.uid()), team_id)) and (role = 'requester'::team_role));
create policy "Team creators can add self as owner" on public.team_members for insert to authenticated with check (((select auth.uid()) = user_id) and (role = 'admin'::team_role) and is_team_creator((select auth.uid()), team_id));
create policy "Admins can view all team members" on public.team_members for select to authenticated using (has_role((select auth.uid()), 'admin'::app_role));
create policy "Users can view team members of their teams" on public.team_members for select to public using (team_id in (select get_user_team_ids((select auth.uid()))));
create policy "Team owners can update members" on public.team_members for update to authenticated using (is_team_owner((select auth.uid()), team_id) or is_team_admin((select auth.uid()), team_id)) with check (is_team_owner((select auth.uid()), team_id) or is_team_admin((select auth.uid()), team_id));
create policy "Admins can view all teams" on public.teams for select to authenticated using (has_role(auth.uid(), 'admin'::app_role));
create policy "Users can view their teams" on public.teams for select to authenticated using ((auth.uid() = created_by) or (auth.uid() in (select team_members.user_id from team_members where team_members.team_id = teams.id)));
create policy "Team creators can update their teams" on public.teams for update to public using (auth.uid() = created_by);
