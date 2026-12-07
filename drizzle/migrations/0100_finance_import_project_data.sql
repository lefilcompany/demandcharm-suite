CREATE OR REPLACE FUNCTION public.finance_import_project_data(_project_id uuid, _payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _team uuid; _preset uuid; _uid uuid := auth.uid(); _cid uuid; c jsonb; i jsonb; p jsonb;
  n_rev int := 0; n_cost int := 0; n_people int := 0; n_params int := 0;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  SELECT team_id, finance_preset_id INTO _team, _preset FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'PROJECT_NOT_FOUND'; END IF;

  c := _payload->'contract';
  IF c IS NOT NULL AND jsonb_typeof(c) = 'object' AND jsonb_array_length(coalesce(c->'installments','[]'::jsonb)) > 0 THEN
    _cid := gen_random_uuid();
    FOR i IN SELECT * FROM jsonb_array_elements(c->'installments') LOOP
      INSERT INTO finance_revenues(team_id, project_id, competence, gross_amount, description, created_by, contract_id,
        contract_total, contract_start, contract_duration, contract_unit)
      VALUES (_team, _project_id, (i->>'competence')::date, (i->>'amount')::numeric, nullif(c->>'description',''), _uid, _cid,
        (c->>'total')::numeric, (c->>'start')::date, (c->>'duration')::int, c->>'unit');
      n_rev := n_rev + 1;
    END LOOP;
  END IF;

  FOR i IN SELECT * FROM jsonb_array_elements(coalesce(_payload->'costs','[]'::jsonb)) LOOP
    INSERT INTO finance_expenses(team_id, project_id, competence, description, amount, category, direct_category, supplier, expense_type, created_by)
    VALUES (_team, _project_id, (i->>'competence')::date, i->>'description', (i->>'amount')::numeric,
      i->>'category', i->>'category', nullif(i->>'supplier',''), 'operacional', _uid);
    n_cost := n_cost + 1;
  END LOOP;

  FOR p IN SELECT * FROM jsonb_array_elements(coalesce(_payload->'people','[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM team_members WHERE team_id = _team AND user_id = (p->>'user_id')::uuid) THEN
      RAISE EXCEPTION 'PERSON_NOT_IN_TEAM';
    END IF;
    INSERT INTO finance_member_rate_versions(team_id, user_id, valid_from, input_mode, salary, charges, benefits, productive_hours, notes, created_by)
    VALUES (_team, (p->>'user_id')::uuid, (p->>'valid_from')::date, 'monthly', coalesce((p->>'salary')::numeric,0),
      coalesce((p->>'charges')::numeric,0), coalesce((p->>'benefits')::numeric,0), (p->>'productive_hours')::numeric,
      'Importado de arquivo na criação de projeto', _uid);
    n_people := n_people + 1;
  END LOOP;

  p := _payload->'params';
  IF _preset IS NOT NULL AND p IS NOT NULL AND jsonb_typeof(p) = 'object' THEN
    INSERT INTO finance_project_settings(team_id, project_id, valid_from, tax_rate, variable_rate, margin_target, created_by)
    VALUES (_team, _project_id, (p->>'valid_from')::date, (p->>'tax_rate')::numeric, coalesce((p->>'variable_rate')::numeric,0), (p->>'margin_target')::numeric, _uid);
    n_params := 1;
  END IF;

  RETURN jsonb_build_object('revenues', n_rev, 'costs', n_cost, 'people', n_people, 'params', n_params);
END $$;
REVOKE EXECUTE ON FUNCTION public.finance_import_project_data(uuid, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.finance_import_project_data(uuid, jsonb) TO authenticated, service_role;