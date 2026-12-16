ALTER TABLE public.finance_revenues
  ADD COLUMN IF NOT EXISTS billing_model text,
  ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE public.finance_revenues DROP CONSTRAINT IF EXISTS finance_revenues_billing_model_chk;
ALTER TABLE public.finance_revenues ADD CONSTRAINT finance_revenues_billing_model_chk
  CHECK (billing_model IS NULL OR billing_model IN ('monthly', 'global'));
COMMENT ON COLUMN public.finance_revenues.billing_model IS 'monthly = contrato mensal (fee, referência mensal); global = projeto sazonal (valor total do projeto em parcelas com data). NULL = segue o tipo de contrato do cliente.';
COMMENT ON COLUMN public.finance_revenues.due_date IS 'Data da parcela/nota no modelo global; a competência é o mês desta data.';

-- Identifica o modelo dos lançamentos existentes pelo tipo de contrato já cadastrado no cliente.
UPDATE public.finance_revenues r
   SET billing_model = CASE WHEN c.contract_kind = 'sazonal' THEN 'global' ELSE 'monthly' END
  FROM public.projects p LEFT JOIN public.finance_clients c ON c.id = p.client_id
 WHERE r.project_id = p.id AND r.billing_model IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.finance_periods fp WHERE fp.team_id = r.team_id AND fp.competence = date_trunc('month', r.competence)::date);

-- Alteração de contrato mensal mantém o modelo nas parcelas regravadas.
CREATE OR REPLACE FUNCTION public.finance_amend_contract(_contract_id uuid, _total numeric, _duration integer, _unit text, _effective_from date, _rows jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE h record; _kept numeric; _new numeric; _eff date := date_trunc('month', _effective_from)::date;
BEGIN
  IF _total IS NULL OR _total <= 0 OR _duration IS NULL OR _duration <= 0 OR _unit NOT IN ('days','months','years') THEN
    RAISE EXCEPTION 'INVALID_CONTRACT';
  END IF;
  SELECT * INTO h FROM public.finance_revenues WHERE contract_id = _contract_id ORDER BY competence LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
  IF NOT public.has_finance_permission((select auth.uid()), 'finance.manage_revenue', h.team_id, h.board_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT COALESCE(sum(gross_amount),0) INTO _kept FROM public.finance_revenues r
   WHERE r.contract_id = _contract_id AND (r.competence < _eff OR EXISTS (
     SELECT 1 FROM public.finance_periods p WHERE p.team_id = r.team_id AND p.competence = date_trunc('month', r.competence)::date));
  SELECT COALESCE(sum((x->>'amount')::numeric),0) INTO _new FROM jsonb_array_elements(_rows) x;
  IF round(_kept + _new, 2) <> round(_total, 2) THEN RAISE EXCEPTION 'AMOUNT_MISMATCH'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_rows) x WHERE (x->>'competence')::date < _eff OR (x->>'amount')::numeric < 0) THEN
    RAISE EXCEPTION 'INVALID_ROWS';
  END IF;
  DELETE FROM public.finance_revenues r WHERE r.contract_id = _contract_id AND r.competence >= _eff AND NOT EXISTS (
     SELECT 1 FROM public.finance_periods p WHERE p.team_id = r.team_id AND p.competence = date_trunc('month', r.competence)::date);
  INSERT INTO public.finance_revenues (team_id, board_id, project_id, competence, gross_amount, tax_rate, description, created_by,
     contract_id, contract_total, contract_start, contract_duration, contract_unit, parent_contract_id, billing_model)
  SELECT h.team_id, h.board_id, h.project_id, (x->>'competence')::date, (x->>'amount')::numeric, h.tax_rate, h.description, (select auth.uid()),
     _contract_id, _total, h.contract_start, _duration, _unit, h.parent_contract_id, coalesce(h.billing_model, 'monthly')
  FROM jsonb_array_elements(_rows) x WHERE (x->>'amount')::numeric > 0;
  UPDATE public.finance_revenues SET contract_total = _total, contract_duration = _duration, contract_unit = _unit
   WHERE contract_id = _contract_id AND (contract_total IS DISTINCT FROM _total OR contract_duration IS DISTINCT FROM _duration OR contract_unit IS DISTINCT FROM _unit)
     AND NOT EXISTS (SELECT 1 FROM public.finance_periods p WHERE p.team_id = finance_revenues.team_id AND p.competence = date_trunc('month', finance_revenues.competence)::date);
  INSERT INTO public.finance_contract_changes (team_id, project_id, board_id, contract_id, changed_by, effective_from, old_total, new_total, old_duration, new_duration, old_unit, new_unit)
  VALUES (h.team_id, h.project_id, h.board_id, _contract_id, (select auth.uid()), _eff, h.contract_total, _total, h.contract_duration, _duration, h.contract_unit, _unit);
END $function$;

-- Contrato global (projeto sazonal): valor total do projeto, vigência da assinatura à entrega final e parcelas com data.
-- SECURITY INVOKER: as regras de acesso do faturamento e a trava de mês fechado continuam valendo.
CREATE OR REPLACE FUNCTION public.finance_save_global_contract(
  _project_id uuid, _contract_id uuid, _total numeric, _signed date, _delivery date, _description text, _parent uuid, _rows jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _cid uuid := coalesce(_contract_id, gen_random_uuid());
  _kept numeric := 0; _new numeric; _n int; _board uuid; _old_total numeric; _old_dur integer; _old_unit text; _old_parent uuid; _old_desc text;
BEGIN
  SELECT team_id INTO _team FROM public.projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'PROJECT_NOT_FOUND'; END IF;
  IF NOT public.has_finance_permission(_uid, 'finance.manage_revenue', _team, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _total IS NULL OR _total <= 0 OR _signed IS NULL OR _delivery IS NULL OR _delivery < _signed THEN RAISE EXCEPTION 'INVALID_CONTRACT'; END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' THEN RAISE EXCEPTION 'INVALID_ROWS'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_rows) x
             WHERE nullif(x->>'due_date', '') IS NULL OR coalesce((x->>'amount')::numeric, 0) <= 0 OR (x->>'due_date')::date < _signed) THEN
    RAISE EXCEPTION 'INVALID_ROWS';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_rows) x JOIN public.finance_periods fp
               ON fp.team_id = _team AND fp.competence = date_trunc('month', (x->>'due_date')::date)::date) THEN
    RAISE EXCEPTION 'PERIOD_CLOSED';
  END IF;

  IF _contract_id IS NOT NULL THEN
    SELECT r.board_id, r.contract_total, r.contract_duration, r.contract_unit, r.parent_contract_id, r.description
      INTO _board, _old_total, _old_dur, _old_unit, _old_parent, _old_desc
      FROM public.finance_revenues r WHERE r.contract_id = _contract_id AND r.project_id = _project_id ORDER BY r.competence LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
    -- parcelas de meses fechados ficam como estão e contam na soma
    SELECT coalesce(sum(r.gross_amount), 0) INTO _kept FROM public.finance_revenues r
     WHERE r.contract_id = _contract_id AND EXISTS (
       SELECT 1 FROM public.finance_periods fp WHERE fp.team_id = r.team_id AND fp.competence = date_trunc('month', r.competence)::date);
  END IF;

  SELECT coalesce(sum((x->>'amount')::numeric), 0), count(*) INTO _new, _n FROM jsonb_array_elements(_rows) x;
  IF _n = 0 AND _kept = 0 THEN RAISE EXCEPTION 'INVALID_ROWS'; END IF;
  -- a soma das parcelas é o valor global: nada entra duas vezes nos totais do período
  IF round(_kept + _new, 2) <> round(_total, 2) THEN RAISE EXCEPTION 'AMOUNT_MISMATCH'; END IF;

  IF _contract_id IS NOT NULL THEN
    DELETE FROM public.finance_revenues r WHERE r.contract_id = _contract_id AND NOT EXISTS (
      SELECT 1 FROM public.finance_periods fp WHERE fp.team_id = r.team_id AND fp.competence = date_trunc('month', r.competence)::date);
  END IF;

  INSERT INTO public.finance_revenues (team_id, board_id, project_id, competence, gross_amount, description, created_by,
     contract_id, contract_total, contract_start, contract_duration, contract_unit, parent_contract_id, billing_model, due_date, status, realized_at)
  SELECT _team, _board, _project_id, date_trunc('month', (x->>'due_date')::date)::date, (x->>'amount')::numeric,
     coalesce(nullif(btrim(_description), ''), _old_desc), _uid,
     _cid, _total, _signed, (_delivery - _signed) + 1, 'days', coalesce(_old_parent, _parent), 'global', (x->>'due_date')::date,
     CASE WHEN x->>'status' = 'realized' THEN 'realized' ELSE 'forecast' END,
     CASE WHEN x->>'status' = 'realized' THEN coalesce(nullif(x->>'realized_at', '')::date, (now() AT TIME ZONE 'America/Sao_Paulo')::date) END
  FROM jsonb_array_elements(_rows) x
  ORDER BY (x->>'due_date')::date;

  IF _contract_id IS NOT NULL THEN
    INSERT INTO public.finance_contract_changes (team_id, project_id, board_id, contract_id, changed_by, effective_from, old_total, new_total, old_duration, new_duration, old_unit, new_unit)
    VALUES (_team, _project_id, _board, _cid, _uid, date_trunc('month', _signed)::date, _old_total, _total, _old_dur, (_delivery - _signed) + 1, _old_unit, 'days');
  END IF;
  RETURN _cid;
END $function$;
REVOKE ALL ON FUNCTION public.finance_save_global_contract(uuid, uuid, numeric, date, date, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_save_global_contract(uuid, uuid, numeric, date, date, text, uuid, jsonb) TO authenticated, service_role;

-- Lista de projetos do financeiro: informa o modelo de faturamento, o valor global e a referência mensal.
CREATE OR REPLACE FUNCTION public.get_team_projects_setup(_team_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _now date := public._sp_month(now());
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'project_id', p.id, 'name', p.name, 'color', p.color, 'status', COALESCE(p.status, 'active'),
      'finance_enabled', p.finance_enabled, 'is_pro_bono', COALESCE(p.is_pro_bono, false),
      'performance_name', (SELECT tp.name FROM team_performances tp WHERE tp.id = p.performance_id),
      'client_name', c.name, 'client_kind', c.contract_kind,
      'boards', (SELECT count(*) FROM project_boards pb WHERE pb.project_id = p.id),
      'staff', (SELECT count(*) FROM project_members pm WHERE pm.project_id = p.id),
      'has_revenue', r.contract_end IS NOT NULL,
      'contract_end', r.contract_end,
      'billing_model', b.model, 'global_total', b.global_total, 'monthly_reference', b.monthly_reference, 'monthly_reference_month', b.ref_month,
      'validity_start', p.validity_start, 'validity_end', p.validity_end,
      'can_open', public.can_view_project(_uid, p.id),
      'can_manage', (public.can_manage_project(_uid, p.id) OR public.has_module_permission(_uid, _team_id, 'projects.edit', p.id))
    ) ORDER BY lower(p.name))
    FROM projects p
    LEFT JOIN finance_clients c ON c.id = p.client_id
    LEFT JOIN LATERAL (
      SELECT max(CASE
        WHEN fr.contract_id IS NOT NULL AND fr.contract_start IS NOT NULL AND fr.contract_duration > 0 THEN
          CASE fr.contract_unit
            WHEN 'days' THEN fr.contract_start + (fr.contract_duration - 1)
            WHEN 'years' THEN (fr.contract_start + make_interval(years => fr.contract_duration) - interval '1 day')::date
            ELSE (fr.contract_start + make_interval(months => fr.contract_duration) - interval '1 day')::date
          END
        ELSE (date_trunc('month', fr.competence) + interval '1 month' - interval '1 day')::date
      END) AS contract_end
      FROM finance_revenues fr
      WHERE fr.project_id = p.id
         OR (fr.project_id IS NULL AND fr.board_id IN (SELECT pb.board_id FROM project_boards pb WHERE pb.project_id = p.id))
    ) r ON true
    LEFT JOIN LATERAL (
      WITH rows AS (
        SELECT date_trunc('month', fr.competence)::date AS m, fr.gross_amount,
          coalesce(fr.billing_model, CASE WHEN c.contract_kind = 'sazonal' THEN 'global' ELSE 'monthly' END) AS model
        FROM finance_revenues fr WHERE fr.project_id = p.id
      ), ref AS (
        -- mês de referência do contrato mensal: o atual; sem ele, o último já passado; sem ele, o primeiro futuro
        SELECT coalesce((SELECT max(m) FROM rows WHERE model = 'monthly' AND m <= _now), (SELECT min(m) FROM rows WHERE model = 'monthly')) AS m
      )
      SELECT CASE WHEN bool_or(model = 'global') AND bool_or(model = 'monthly') THEN 'mixed'
                  WHEN bool_or(model = 'global') THEN 'global' WHEN bool_or(model = 'monthly') THEN 'monthly' END AS model,
        round(sum(gross_amount) FILTER (WHERE model = 'global'), 2) AS global_total,
        round(sum(gross_amount) FILTER (WHERE model = 'monthly' AND m = (SELECT ref.m FROM ref)), 2) AS monthly_reference,
        (SELECT ref.m FROM ref) AS ref_month
      FROM rows
    ) b ON true
    WHERE p.team_id = _team_id
  ), '[]'::jsonb);
END $function$;