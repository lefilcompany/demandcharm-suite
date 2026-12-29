-- MCP-28 — apoio do banco local de teste para criação composta e dependências.
-- Carregar por último, depois dos arquivos listados no cabeçalho de e2e/mcp/arvore.ts.
-- Não é migração e nunca é aplicado no SoMA+.

-- ── Regras de demand_dependencies copiadas do banco do SoMA+ (catálogo lido em 29/12/2026) ──
alter table public.demand_dependencies add constraint demand_dependencies_check check (demand_id <> depends_on_demand_id);
alter table public.demand_dependencies add constraint demand_dependencies_demand_id_depends_on_demand_id_key unique (demand_id, depends_on_demand_id);
alter table public.demand_dependencies add constraint demand_dependencies_demand_id_fkey foreign key (demand_id) references public.demands(id) on delete cascade;
alter table public.demand_dependencies add constraint demand_dependencies_depends_on_demand_id_fkey foreign key (depends_on_demand_id) references public.demands(id) on delete cascade;
alter table public.demand_dependencies enable row level security;
-- A política só olha a demanda dependente (demand_id), como no SoMA+.
create policy "Board members can manage dependencies" on public.demand_dependencies for all to public
  using (exists (select 1 from demands d join board_members bm on bm.board_id = d.board_id and bm.user_id = auth.uid() where d.id = demand_dependencies.demand_id))
  with check (exists (select 1 from demands d join board_members bm on bm.board_id = d.board_id and bm.user_id = auth.uid() where d.id = demand_dependencies.demand_id));
alter table public.demands add constraint demands_service_id_fkey_mcp28 foreign key (service_id) references public.services(id);

-- ── Função composta do aplicativo, copiada sem alteração ──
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

-- ── SOMENTE TESTE: falha sintética no meio da transação, para provar a reversão integral ──
create function public.mcp28_falha_sintetica() returns trigger language plpgsql as $$
begin
  if new.title = 'FALHA SINTETICA MCP28' then raise exception 'falha sintética no meio da criação composta'; end if;
  return new;
end $$;
create trigger mcp28_falha_sintetica before insert on public.demands for each row execute function public.mcp28_falha_sintetica();
