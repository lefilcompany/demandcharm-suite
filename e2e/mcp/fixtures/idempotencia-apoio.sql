-- MCP-18 — apoio do banco local de teste. Não é migração e nunca é aplicado no SoMA+.
-- Identidade da chamada, como no banco real: o ID vem do token da requisição.
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
-- A tabela real tem chave composta; aqui basta impedir o vínculo repetido.
alter table public.demand_assignees add constraint demand_assignees_unique unique (demand_id, user_id);
-- Falha induzida para os testes: comentário com este texto é recusado depois de calculado (desfaz a transação).
create function public.mcp18_fail_marker() returns trigger language plpgsql as $$
begin
  if new.content = 'FALHA INDUZIDA' then raise exception 'duplicate key value violates unique constraint "falha_induzida_no_teste"'; end if;
  return new;
end $$;
create trigger mcp18_fail_marker after insert on public.demand_interactions for each row execute function public.mcp18_fail_marker();

-- Funções do aplicativo, copiadas sem alteração do banco do SoMA+ (só a definição).
CREATE OR REPLACE FUNCTION public.is_board_member(_user_id uuid, _board_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.board_members WHERE user_id = _user_id AND board_id = _board_id)
$function$
;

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
$function$
;


-- Relações que a API de dados precisa conhecer para as leituras dos handlers.
alter table public.board_statuses add constraint board_statuses_status_id_fkey foreign key (status_id) references public.demand_statuses (id);

-- MCP-22: desde a MCP-20 a conferência de permissão lê a etapa da demanda junto com ela e consulta o papel na equipe;
-- o banco local precisa dessa relação e dessa função (definição do catálogo, sem o perfil de gestor de projetos).
alter table public.demands add foreign key (status_id) references public.demand_statuses(id);
create function public.is_team_admin_or_moderator(_user_id uuid, _team_id uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.team_members where user_id = _user_id and team_id = _team_id and role in ('admin','moderator'))
$$;
