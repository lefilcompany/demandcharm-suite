-- MCP-26 — reagendamento de prazo sem evento repetido.
--
-- Acrescenta a operação 'reschedule_demand' à função mcp_idempotent_write (MCP-18/MCP-22). Nada mais muda: o
-- corpo é o mesmo da migração 0165, com um ramo a mais e quatro variáveis. A função continua SECURITY INVOKER.
--
-- O ramo novo, em uma transação e em fila por demanda: (1) lê a demanda com as políticas de quem chama
-- (invisível = inexistente), (2) se o prazo pedido já é o prazo atual, não grava nada e responde
-- already_applied, (3) senão chama a função do aplicativo reschedule_demand, sem alteração — é ela que confere
-- a participação no quadro, exige a justificativa e gera o evento do histórico — e (4) devolve o prazo
-- guardado e o ID do evento criado. Com idempotency_key, o resultado fica registrado na mesma transação:
-- repetir a chamada devolve o primeiro resultado e não gera outro evento, mesmo que o prazo já seja outro.
--
-- Não cria tabela, coluna, política, índice nem gatilho. Não altera reschedule_demand nem o que a tela faz.
-- Reversão: reaplicar a função de drizzle/migrations/0165_mcp22_create_board_once.sql com CREATE OR REPLACE.
-- Enquanto não for instalada, reschedule_demand com idempotency_key responde UNSUPPORTED e nada é gravado;
-- sem chave, a ferramenta segue pelo caminho atual.

CREATE OR REPLACE FUNCTION public.mcp_idempotent_write(
  p_team_id uuid,
  p_operation text,
  p_args jsonb,
  p_idempotency_key text DEFAULT NULL,
  p_request_hash text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_user uuid := (select auth.uid());
  v_found public.mcp_idempotency_keys;
  v_result jsonb;
  v_expires timestamptz;
  v_board_team uuid;
  v_table text;
  v_row jsonb;
  v_cols text;
  v_unknown text;
  v_origin jsonb;
  v_count integer;
  v_expected integer;
  v_demand_id uuid;
  v_day date;
  v_due timestamptz;
  v_original timestamptz;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'PERMISSION_DENIED: autenticação necessária' USING ERRCODE = '42501';
  END IF;
  -- Equipe invisível é igual a equipe inexistente (leitura com as políticas de quem chama).
  IF p_team_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.team_members tm WHERE tm.team_id = p_team_id AND tm.user_id = v_user
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: equipe não encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF p_args IS NULL OR jsonb_typeof(p_args) <> 'object' THEN
    RAISE EXCEPTION 'VALIDATION: argumentos ausentes' USING ERRCODE = '22023';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    IF char_length(p_idempotency_key) NOT BETWEEN 8 AND 200 OR coalesce(p_request_hash, '') = '' THEN
      RAISE EXCEPTION 'VALIDATION: chave de idempotência inválida' USING ERRCODE = '22023';
    END IF;
    -- Duas chamadas simultâneas com a mesma chave: a segunda espera a primeira terminar e lê o registro dela.
    PERFORM pg_advisory_xact_lock(hashtextextended(
      concat_ws('|', 'mcp_idempotency', p_team_id::text, v_user::text, p_operation, p_idempotency_key), 0));
    -- Retenção: as chaves vencidas desta conta saem aqui.
    DELETE FROM public.mcp_idempotency_keys k WHERE k.user_id = v_user AND k.expires_at <= now();
    SELECT * INTO v_found FROM public.mcp_idempotency_keys k
     WHERE k.team_id = p_team_id AND k.user_id = v_user
       AND k.operation = p_operation AND k.idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_found.request_hash <> p_request_hash THEN
        RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: a chave já foi usada com outro conteúdo' USING ERRCODE = 'P0001';
      END IF;
      RETURN jsonb_build_object('replayed', true, 'result', v_found.result,
        'recorded_at', v_found.created_at, 'expires_at', v_found.expires_at);
    END IF;
  END IF;

  IF p_operation IN ('create_demand', 'create_demand_with_subdemands') THEN
    -- O quadro precisa ser visível para quem chama e pertencer à equipe da chave.
    SELECT b.team_id INTO v_board_team FROM public.boards b
     WHERE b.id = (CASE p_operation WHEN 'create_demand' THEN p_args->'demand' ELSE p_args->'parent' END->>'board_id')::uuid;
    IF NOT FOUND OR v_board_team <> p_team_id THEN
      RAISE EXCEPTION 'NOT_FOUND: quadro não encontrado' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF p_operation = 'create_demand' THEN
    -- Função da MCP-09: demanda e responsáveis na mesma transação.
    v_result := public.create_demand_with_assignees(
      p_args->'demand',
      (p_args->>'responsible_user_id')::uuid,
      ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p_args->'follower_user_ids', '[]'::jsonb)) AS x)
    );

  ELSIF p_operation = 'create_demand_with_subdemands' THEN
    -- Função do aplicativo, sem alteração; a equipe do quadro é imposta aqui.
    v_result := public.create_demand_with_subdemands(
      (p_args->'parent') || jsonb_build_object('team_id', p_team_id),
      coalesce(p_args->'subdemands', '[]'::jsonb),
      coalesce(p_args->'dependencies', '[]'::jsonb)
    );
    -- Origem AEIOU na demanda principal e em cada subdemanda, na mesma transação.
    v_origin := p_args->'aeiou_origin';
    IF jsonb_typeof(v_origin) = 'object' THEN
      v_expected := 1 + jsonb_array_length(coalesce(v_result->'subdemand_ids', '[]'::jsonb));
      UPDATE public.demands d SET aeiou_origin = v_origin
       WHERE d.id = (v_result->>'parent_id')::uuid
          OR d.id IN (SELECT x::uuid FROM jsonb_array_elements_text(coalesce(v_result->'subdemand_ids', '[]'::jsonb)) AS x);
      GET DIAGNOSTICS v_count = ROW_COUNT;
      IF v_count <> v_expected THEN
        RAISE EXCEPTION 'DB_ERROR: a origem não foi gravada em todas as demandas criadas';
      END IF;
    END IF;

  ELSIF p_operation = 'create_board' THEN
    -- MCP-22: quadro criado pela função do aplicativo, sem alteração (integrante criador, etapas padrão,
    -- nome único na equipe, limite do plano). Duas criações simultâneas com o mesmo nome na mesma equipe
    -- entram em fila aqui: a segunda só confere o nome depois que a primeira terminou.
    IF coalesce(btrim(p_args->>'name'), '') = '' THEN
      RAISE EXCEPTION 'VALIDATION: nome do quadro ausente' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(
      concat_ws('|', 'mcp_board_name', p_team_id::text, lower(btrim(p_args->>'name'))), 0));
    v_result := jsonb_build_object('board', to_jsonb(
      public.create_board_with_services(p_team_id, p_args->>'name', p_args->>'description')));

  ELSIF p_operation = 'reschedule_demand' THEN
    -- MCP-26: mudança de prazo pela função do aplicativo, sem alteração. A fila por demanda garante que
    -- a conferência do prazo atual e a mudança não se cruzem com outra chamada para a mesma demanda.
    IF coalesce(p_args->>'demand_id', '') !~ '^[0-9a-fA-F-]{36}$'
       OR coalesce(p_args->>'new_due_date', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'VALIDATION: demanda ou data ausente' USING ERRCODE = '22023';
    END IF;
    v_demand_id := (p_args->>'demand_id')::uuid;
    BEGIN
      v_day := (p_args->>'new_due_date')::date;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'VALIDATION: a data informada não existe no calendário' USING ERRCODE = '22023';
    END;
    IF length(btrim(coalesce(p_args->>'reason', ''))) < 3 THEN
      RAISE EXCEPTION 'VALIDATION: informe a justificativa da mudança de prazo' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'mcp_reschedule', v_demand_id::text), 0));
    -- Leitura com as políticas de quem chama: demanda invisível é igual a demanda inexistente.
    SELECT d.due_date, d.original_due_date INTO v_due, v_original
      FROM public.demands d WHERE d.id = v_demand_id AND d.team_id = p_team_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: demanda não encontrada' USING ERRCODE = 'P0002';
    END IF;
    IF v_due IS NOT NULL AND (v_due AT TIME ZONE 'UTC')::date = v_day THEN
      v_result := jsonb_build_object('effect', 'already_applied', 'demand_id', v_demand_id,
        'original_due_date', v_original, 'previous_due_date', v_due, 'new_due_date', v_due);
    ELSE
      v_result := public.reschedule_demand(v_demand_id, v_day::timestamp AT TIME ZONE 'UTC', btrim(p_args->>'reason'));
      v_result := v_result || jsonb_build_object('effect', 'confirmed', 'previous_due_date', v_due,
        'new_due_date', (SELECT d.due_date FROM public.demands d WHERE d.id = v_demand_id),
        'change_id', (SELECT c.id FROM public.demand_due_date_changes c WHERE c.demand_id = v_demand_id
                       ORDER BY c.created_at DESC, c.id DESC LIMIT 1));
    END IF;

  ELSE
    -- Criações de uma linha. A tabela vem da operação, nunca de quem chama.
    v_table := CASE p_operation
      WHEN 'create_demand_request' THEN 'demand_requests'
      WHEN 'post_comment' THEN 'demand_interactions'
      WHEN 'log_time_entry' THEN 'demand_time_entries'
      WHEN 'create_subtask' THEN 'demand_subtasks'
    END;
    IF v_table IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: operação sem proteção de idempotência' USING ERRCODE = '22023';
    END IF;
    v_row := p_args->'row';
    IF v_row IS NULL OR jsonb_typeof(v_row) <> 'object' THEN
      RAISE EXCEPTION 'VALIDATION: linha ausente' USING ERRCODE = '22023';
    END IF;

    -- Equipe e identidade são impostas aqui, nunca lidas da entrada.
    IF p_operation = 'create_demand_request' THEN
      v_row := v_row || jsonb_build_object('team_id', p_team_id, 'created_by', v_user, 'status', 'pending');
    ELSE
      IF NOT EXISTS (
        SELECT 1 FROM public.demands d WHERE d.id = (v_row->>'demand_id')::uuid AND d.team_id = p_team_id
      ) THEN
        RAISE EXCEPTION 'NOT_FOUND: demanda não encontrada' USING ERRCODE = 'P0002';
      END IF;
      IF p_operation IN ('post_comment', 'log_time_entry') THEN
        v_row := v_row || jsonb_build_object('user_id', v_user);
      END IF;
    END IF;

    SELECT string_agg(k, ', ') INTO v_unknown
      FROM jsonb_object_keys(v_row) AS k
     WHERE NOT EXISTS (
       SELECT 1 FROM information_schema.columns c
        WHERE c.table_schema = 'public' AND c.table_name = v_table AND c.column_name = k
     );
    IF v_unknown IS NOT NULL THEN
      RAISE EXCEPTION 'VALIDATION: campo desconhecido' USING ERRCODE = '22023';
    END IF;
    SELECT string_agg(quote_ident(k), ', ') INTO v_cols FROM jsonb_object_keys(v_row) AS k;

    -- Só as colunas informadas entram no INSERT: as demais ficam com o valor padrão da tabela.
    EXECUTE format(
      'INSERT INTO public.%1$I AS t (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1) RETURNING to_jsonb(t.*)',
      v_table, v_cols
    ) USING v_row INTO v_result;
    IF v_result IS NULL THEN
      RAISE EXCEPTION 'DB_ERROR: o banco não devolveu a linha criada';
    END IF;
    v_result := jsonb_build_object('row', v_result);
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.mcp_idempotency_keys (team_id, user_id, operation, idempotency_key, request_hash, result)
    VALUES (p_team_id, v_user, p_operation, p_idempotency_key, p_request_hash, v_result)
    RETURNING expires_at INTO v_expires;
  END IF;

  RETURN jsonb_build_object('replayed', false, 'result', v_result, 'recorded_at', now(), 'expires_at', v_expires);
END;
$fn$;
