-- MCP-09 — criação de demanda com responsáveis e troca de responsável, cada uma em uma transação.
-- Apenas acrescenta duas funções; não altera tabelas, políticas, gatilhos nem funções existentes.
-- As duas rodam com a identidade de quem chama (SECURITY INVOKER): as políticas por linha e os
-- gatilhos de demands e demand_assignees continuam valendo exatamente como no aplicativo.
-- Reversão: DROP FUNCTION das duas (ver docs/mcp/MCP-09-criacao-e-atribuicao-em-transacao.md).

CREATE OR REPLACE FUNCTION public.create_demand_with_assignees(
  p_demand jsonb,
  p_responsible_user_id uuid,
  p_follower_user_ids uuid[] DEFAULT '{}'::uuid[]
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_user uuid := (select auth.uid());
  v_board_id uuid := (p_demand->>'board_id')::uuid;
  v_status_id uuid := (p_demand->>'status_id')::uuid;
  v_team_id uuid;
  v_people uuid[];
  v_missing integer;
  v_demand public.demands;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'PERMISSION_DENIED: autenticação necessária' USING ERRCODE = '42501';
  END IF;
  IF v_board_id IS NULL OR v_status_id IS NULL OR p_responsible_user_id IS NULL
     OR nullif(btrim(coalesce(p_demand->>'title', '')), '') IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: quadro, etapa, título e responsável são obrigatórios' USING ERRCODE = '22023';
  END IF;

  -- Leitura com as políticas de quem chama: quadro invisível é igual a quadro inexistente.
  SELECT b.team_id INTO v_team_id FROM public.boards b WHERE b.id = v_board_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: quadro não encontrado' USING ERRCODE = 'P0002';
  END IF;

  -- A etapa precisa ser uma etapa ativa deste quadro, identificada por status_id.
  IF NOT EXISTS (
    SELECT 1 FROM public.board_statuses bs
     WHERE bs.board_id = v_board_id AND bs.status_id = v_status_id AND bs.is_active
  ) THEN
    RAISE EXCEPTION 'VALIDATION: a etapa informada não é uma etapa ativa deste quadro' USING ERRCODE = '22023';
  END IF;

  v_people := ARRAY(
    SELECT DISTINCT u
      FROM unnest(array_prepend(p_responsible_user_id, coalesce(p_follower_user_ids, '{}'::uuid[]))) AS u
     WHERE u IS NOT NULL
  );
  SELECT count(*) INTO v_missing
    FROM unnest(v_people) AS u
   WHERE NOT EXISTS (
     SELECT 1 FROM public.board_members bm WHERE bm.board_id = v_board_id AND bm.user_id = u
   );
  IF v_missing > 0 THEN
    RAISE EXCEPTION 'VALIDATION: % pessoa(s) indicada(s) não participa(m) deste quadro', v_missing USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.demands (
    board_id, team_id, title, description, status_id, due_date, priority, service_id, aeiou_origin, created_by
  ) VALUES (
    v_board_id, v_team_id, btrim(p_demand->>'title'), p_demand->>'description', v_status_id,
    (p_demand->>'due_date')::timestamptz, coalesce(p_demand->>'priority', 'média'),
    (p_demand->>'service_id')::uuid,
    CASE WHEN jsonb_typeof(p_demand->'aeiou_origin') = 'object' THEN p_demand->'aeiou_origin' END,
    v_user
  ) RETURNING * INTO v_demand;

  -- Vínculos obrigatórios na mesma transação: qualquer falha aqui desfaz a demanda.
  INSERT INTO public.demand_assignees (demand_id, user_id, is_primary)
  SELECT v_demand.id, u, (u = p_responsible_user_id) FROM unnest(v_people) AS u;

  IF (SELECT count(*) FROM public.demand_assignees da WHERE da.demand_id = v_demand.id AND da.is_primary) <> 1 THEN
    RAISE EXCEPTION 'DB_ERROR: a demanda precisa terminar com exatamente um responsável principal';
  END IF;

  RETURN jsonb_build_object(
    'demand', to_jsonb(v_demand),
    'assignees', (
      SELECT jsonb_agg(jsonb_build_object('user_id', da.user_id, 'is_primary', da.is_primary)
                       ORDER BY da.is_primary DESC, da.user_id)
        FROM public.demand_assignees da WHERE da.demand_id = v_demand.id
    )
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.set_demand_responsible(p_demand_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_user uuid := (select auth.uid());
  v_board_id uuid;
  v_previous uuid;
  v_effect text := 'confirmed';
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'PERMISSION_DENIED: autenticação necessária' USING ERRCODE = '42501';
  END IF;
  IF p_demand_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: demanda e pessoa são obrigatórias' USING ERRCODE = '22023';
  END IF;

  -- Uma troca por vez em cada demanda: a segunda chamada espera a primeira terminar.
  PERFORM pg_advisory_xact_lock(hashtextextended('demand_responsible:' || p_demand_id::text, 0));

  SELECT d.board_id INTO v_board_id FROM public.demands d WHERE d.id = p_demand_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: demanda não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.can_manage_demand_assignees(v_user, p_demand_id) THEN
    RAISE EXCEPTION 'PERMISSION_DENIED: você não pode alterar os responsáveis desta demanda' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.board_members bm WHERE bm.board_id = v_board_id AND bm.user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'VALIDATION: a pessoa indicada não participa do quadro desta demanda' USING ERRCODE = '22023';
  END IF;

  SELECT da.user_id INTO v_previous
    FROM public.demand_assignees da WHERE da.demand_id = p_demand_id AND da.is_primary;

  IF v_previous IS NOT DISTINCT FROM p_user_id THEN
    v_effect := 'already_applied';
  ELSE
    -- O principal anterior vira acompanhante; o novo é promovido ou incluído. Tudo ou nada.
    UPDATE public.demand_assignees SET is_primary = false
     WHERE demand_id = p_demand_id AND is_primary;
    UPDATE public.demand_assignees SET is_primary = true
     WHERE demand_id = p_demand_id AND user_id = p_user_id;
    IF NOT FOUND THEN
      INSERT INTO public.demand_assignees (demand_id, user_id, is_primary)
      VALUES (p_demand_id, p_user_id, true);
    END IF;
    IF (SELECT count(*) FROM public.demand_assignees da
         WHERE da.demand_id = p_demand_id AND da.is_primary AND da.user_id = p_user_id) <> 1 THEN
      RAISE EXCEPTION 'PERMISSION_DENIED: a troca de responsável não foi permitida' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'effect', v_effect,
    'demand_id', p_demand_id,
    'previous_responsible_user_id', v_previous,
    'assignee', (
      SELECT to_jsonb(da) FROM public.demand_assignees da
       WHERE da.demand_id = p_demand_id AND da.user_id = p_user_id
    ),
    'assignees', (
      SELECT jsonb_agg(jsonb_build_object('user_id', da.user_id, 'is_primary', da.is_primary)
                       ORDER BY da.is_primary DESC, da.user_id)
        FROM public.demand_assignees da WHERE da.demand_id = p_demand_id
    )
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.create_demand_with_assignees(jsonb, uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_demand_responsible(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_demand_with_assignees(jsonb, uuid, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_demand_responsible(uuid, uuid) TO authenticated, service_role;
