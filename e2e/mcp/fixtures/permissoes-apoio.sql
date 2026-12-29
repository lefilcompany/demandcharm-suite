-- MCP-20: banco LOCAL. Sem dados reais, sem chamadas externas. Não é migração.
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid $$;
grant usage on schema auth to authenticated;
-- Funções de papel reproduzem as definições lidas do catálogo; o perfil de gestor de projetos fica fora desta fixture.
create function is_board_member(_user_id uuid,_board_id uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from board_members where user_id=_user_id and board_id=_board_id) $$;
create function is_board_admin_or_moderator(_user_id uuid,_board_id uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from board_members where user_id=_user_id and board_id=_board_id and role in ('admin','moderator')) $$;
create function is_team_admin_or_moderator(_user_id uuid,_team_id uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from team_members where user_id=_user_id and team_id=_team_id and role in ('admin','moderator')) $$;
create function is_team_member(_user_id uuid,_team_id uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from team_members where user_id=_user_id and team_id=_team_id) $$;
create function can_view_demand_channel(_user_id uuid,_demand_id uuid,_channel text) returns boolean language sql stable security definer as $$ select case when _channel='general' then true when _channel='internal' then exists(select 1 from demands d join board_members bm on bm.board_id=d.board_id and bm.user_id=_user_id where d.id=_demand_id and bm.role in ('admin','moderator','executor')) else false end $$;
create function demand_visible(_id uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from demands d join board_members bm on bm.board_id=d.board_id and bm.user_id=auth.uid() where d.id=_id and (bm.role<>'requester' or d.created_by=auth.uid())) $$;
create function demand_team_member(_id uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from demands d join team_members tm on tm.team_id=d.team_id and tm.user_id=auth.uid() where d.id=_id) $$;
-- Relações críticas usadas nas projeções. IDs da fixture são consistentes; cascade permite limpar tudo localmente.
alter table board_members add unique(board_id,user_id), add foreign key(user_id) references profiles(id), add foreign key(board_id) references boards(id) on delete cascade;
alter table team_members add foreign key(user_id) references profiles(id), add foreign key(team_id) references teams(id);
alter table board_statuses add foreign key(status_id) references demand_statuses(id);
alter table demands add foreign key(status_id) references demand_statuses(id);
alter table demand_interactions add foreign key(user_id) references profiles(id);
alter table demand_assignees add unique(demand_id,user_id);
-- Leituras por equipe/quadro e autor (fixture reduzida; não substitui o catálogo inteiro do aplicativo).
alter table teams enable row level security;
create policy r on teams for select to authenticated using(is_team_member(auth.uid(),id));
alter table team_members enable row level security;
create policy r on team_members for select to authenticated using(is_team_member(auth.uid(),team_id));
alter table boards enable row level security;
create policy r on boards for select to authenticated using(is_board_member(auth.uid(),id));
create policy w on boards for update to authenticated using(is_board_admin_or_moderator(auth.uid(),id));
alter table board_members enable row level security;
create policy r on board_members for select to authenticated using(is_board_member(auth.uid(),board_id));
create policy w on board_members for all to authenticated using(is_board_admin_or_moderator(auth.uid(),board_id) or exists(select 1 from boards b where b.id=board_id and is_team_admin_or_moderator(auth.uid(),b.team_id))) with check(is_board_admin_or_moderator(auth.uid(),board_id) or exists(select 1 from boards b where b.id=board_id and is_team_admin_or_moderator(auth.uid(),b.team_id)));
alter table board_statuses enable row level security;
create policy r on board_statuses for select to authenticated using(is_board_member(auth.uid(),board_id));
alter table demands enable row level security;
create policy r on demands for select to authenticated using(is_board_member(auth.uid(),board_id) and (created_by=auth.uid() or exists(select 1 from board_members bm where bm.board_id=demands.board_id and bm.user_id=auth.uid() and bm.role<>'requester')));
create policy i on demands for insert to authenticated with check(is_board_member(auth.uid(),board_id));
create policy u on demands for update to authenticated using(is_board_member(auth.uid(),board_id));
create policy d on demands for delete to authenticated using(archived and is_board_member(auth.uid(),board_id));
alter table demand_assignees enable row level security;
create policy r on demand_assignees for select to authenticated using(demand_visible(demand_id));
create policy w on demand_assignees for insert to authenticated with check(demand_visible(demand_id));
alter table demand_subtasks enable row level security;
create policy r on demand_subtasks for select to authenticated using(demand_visible(demand_id));
create policy i on demand_subtasks for insert to authenticated with check(demand_team_member(demand_id));
create policy u on demand_subtasks for update to authenticated using(demand_team_member(demand_id));
create policy d on demand_subtasks for delete to authenticated using(demand_team_member(demand_id));
alter table demand_interactions enable row level security;
create policy r on demand_interactions for select to authenticated using(demand_visible(demand_id) and can_view_demand_channel(auth.uid(),demand_id,channel));
create policy i on demand_interactions for insert to authenticated with check(user_id=auth.uid() and demand_team_member(demand_id) and can_view_demand_channel(auth.uid(),demand_id,channel));
create policy d on demand_interactions for delete to authenticated using(user_id=auth.uid() and interaction_type='comment');
alter table demand_time_entries enable row level security;
create policy r on demand_time_entries for select to authenticated using(demand_visible(demand_id));
create policy i on demand_time_entries for insert to authenticated with check(user_id=auth.uid() and demand_team_member(demand_id));
create policy u on demand_time_entries for update to authenticated using(user_id=auth.uid());
alter table demand_share_tokens enable row level security;
create policy r on demand_share_tokens for select to authenticated using(demand_visible(demand_id));
create policy i on demand_share_tokens for insert to authenticated with check(created_by=auth.uid() and exists(select 1 from demands d where d.id=demand_id and is_board_member(auth.uid(),d.board_id)));
create policy d on demand_share_tokens for delete to authenticated using(exists(select 1 from demands d where d.id=demand_id and is_board_member(auth.uid(),d.board_id)));
alter table demand_templates enable row level security;
create policy r on demand_templates for select to authenticated using(is_team_member(auth.uid(),team_id));
create policy w on demand_templates for all to authenticated using(is_team_admin_or_moderator(auth.uid(),team_id)) with check(is_team_admin_or_moderator(auth.uid(),team_id));
alter table demand_requests enable row level security;
create policy r on demand_requests for select to authenticated using(created_by=auth.uid() or is_team_admin_or_moderator(auth.uid(),team_id));
-- Inserção só exige autoria no catálogo lido; é deliberadamente mais ampla que a conferência do MCP.
create policy i on demand_requests for insert to authenticated with check(created_by=auth.uid());
create policy u on demand_requests for update to authenticated using(is_team_admin_or_moderator(auth.uid(),team_id) or (board_id is not null and is_board_admin_or_moderator(auth.uid(),board_id)));
alter table notes enable row level security;
create policy r on notes for select to authenticated using(created_by=auth.uid() or (is_public and is_team_member(auth.uid(),team_id)));
create policy i on notes for insert to authenticated with check(is_team_member(auth.uid(),team_id) and created_by=auth.uid());
-- Chave de emissão SOMENTE do banco local, nunca enviada a um serviço real.

CREATE OR REPLACE FUNCTION public.create_demand_with_subdemands(p_parent jsonb, p_subdemands jsonb DEFAULT '[]'::jsonb, p_dependencies jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user_id UUID; v_parent_id UUID; v_sub_ids UUID[]; v_sub JSONB; v_dep JSONB; v_sub_id UUID; v_idx INTEGER; v_dep_idx INTEGER; v_depends_on_idx INTEGER;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF NOT public.is_board_member(v_user_id, (p_parent->>'board_id')::UUID) THEN RAISE EXCEPTION 'Not a board member'; END IF;
  INSERT INTO public.demands (title, description, team_id, board_id, status_id, priority, assigned_to, due_date, service_id, created_by)
  VALUES (p_parent->>'title', p_parent->>'description', (p_parent->>'team_id')::UUID, (p_parent->>'board_id')::UUID,
    (p_parent->>'status_id')::UUID, COALESCE(p_parent->>'priority', 'média'),
    (p_parent->>'assigned_to')::UUID, (p_parent->>'due_date')::TIMESTAMPTZ,
    (p_parent->>'service_id')::UUID, v_user_id) RETURNING id INTO v_parent_id;
  v_sub_ids := ARRAY[]::UUID[]; v_idx := 0;
  FOR v_sub IN SELECT * FROM jsonb_array_elements(p_subdemands) LOOP
    INSERT INTO public.demands (title, description, team_id, board_id, status_id, priority, assigned_to, due_date, service_id, created_by, parent_demand_id)
    VALUES (v_sub->>'title', v_sub->>'description', (p_parent->>'team_id')::UUID, (p_parent->>'board_id')::UUID,
      (v_sub->>'status_id')::UUID, COALESCE(v_sub->>'priority', 'média'),
      (v_sub->>'assigned_to')::UUID, (v_sub->>'due_date')::TIMESTAMPTZ,
      (v_sub->>'service_id')::UUID, v_user_id, v_parent_id) RETURNING id INTO v_sub_id;
    v_sub_ids := array_append(v_sub_ids, v_sub_id); v_idx := v_idx + 1;
  END LOOP;
  FOR v_dep IN SELECT * FROM jsonb_array_elements(p_dependencies) LOOP
    v_dep_idx := (v_dep->>'demand_index')::INTEGER;
    v_depends_on_idx := (v_dep->>'depends_on_index')::INTEGER;
    IF v_dep_idx < 1 OR v_dep_idx > array_length(v_sub_ids, 1) THEN RAISE EXCEPTION 'Invalid demand_index: %', v_dep_idx; END IF;
    IF v_depends_on_idx < 1 OR v_depends_on_idx > array_length(v_sub_ids, 1) THEN RAISE EXCEPTION 'Invalid depends_on_index: %', v_depends_on_idx; END IF;
    INSERT INTO public.demand_dependencies (demand_id, depends_on_demand_id)
    VALUES (v_sub_ids[v_dep_idx], v_sub_ids[v_depends_on_idx]);
  END LOOP;
  RETURN jsonb_build_object('parent_id', v_parent_id, 'subdemand_ids', to_jsonb(v_sub_ids));
END;
$function$;
-- Les fixtures de paginação omitem defaults; a matriz grava e precisa deles.
alter table demand_share_tokens alter id set default gen_random_uuid(), alter created_at set default now(), alter is_active set default true, alter auto_join_board set default false;
alter table demand_templates alter id set default gen_random_uuid(), alter created_at set default now(), alter updated_at set default now();
alter table notes alter id set default gen_random_uuid(), alter created_at set default now(), alter updated_at set default now(), alter archived set default false;

-- MCP-25: as listas de demandas leem o responsável junto com a demanda; a API de dados só junta tabelas ligadas por chave, como no SoMA+.
alter table public.demand_assignees add foreign key (demand_id) references public.demands(id) on delete cascade;
