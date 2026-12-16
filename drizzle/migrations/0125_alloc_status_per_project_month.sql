-- Demanda 07: situação do rateio indireto por projeto e mês (aditivo; valores não mudam).
CREATE OR REPLACE FUNCTION public._finance_team_cost_share(_team_id uuid, _comp date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH mm AS (SELECT date_trunc('month', _comp)::date m),
  c AS (
    SELECT t.cost_type, x.monthly_amount IS NOT NULL has, coalesce(x.monthly_amount, 0) amt
    FROM (VALUES ('fixa'),('operacional'),('administrativa')) t(cost_type) CROSS JOIN mm
    LEFT JOIN LATERAL (SELECT y.monthly_amount FROM finance_team_costs y WHERE y.team_id = _team_id AND y.cost_type = t.cost_type
      AND y.valid_from <= mm.m ORDER BY y.valid_from DESC LIMIT 1) x ON true
  ),
  e0 AS (
    SELECT p.id, p.name, public._finance_project_active_days(p.id, mm.m) days FROM projects p CROSS JOIN mm
    WHERE p.team_id = _team_id AND NOT p.is_pro_bono
      AND (p.finance_enabled OR EXISTS (SELECT 1 FROM project_status_history h WHERE h.project_id = p.id AND h.status = 'inactive'))
  ),
  e AS (SELECT * FROM e0 WHERE days > 0),
  tot AS (SELECT coalesce(sum(days), 0)::int n FROM e),
  parts AS (
    SELECT e.id, c.cost_type, c.amt, round(c.amt * e.days / tot.n, 2) v,
      row_number() OVER (PARTITION BY c.cost_type ORDER BY e.days DESC, e.name, e.id) rn
    FROM e CROSS JOIN c CROSS JOIN tot WHERE tot.n > 0
  ),
  adj AS (SELECT id, cost_type, v + CASE WHEN rn = 1 THEN amt - sum(v) OVER (PARTITION BY cost_type) ELSE 0 END v FROM parts),
  pj AS (
    SELECT e.id, e.name, e.days, round(e.days::numeric / nullif(tot.n, 0), 6) w,
      coalesce(sum(a.v) FILTER (WHERE a.cost_type = 'fixa'), 0) fixa,
      coalesce(sum(a.v) FILTER (WHERE a.cost_type = 'operacional'), 0) operacional,
      coalesce(sum(a.v) FILTER (WHERE a.cost_type = 'administrativa'), 0) administrativa
    FROM e CROSS JOIN tot LEFT JOIN adj a ON a.id = e.id GROUP BY e.id, e.name, e.days, tot.n
  )
  SELECT jsonb_build_object(
    'configured', EXISTS (SELECT 1 FROM c WHERE has),
    'configured_types', coalesce((SELECT jsonb_agg(cost_type ORDER BY cost_type) FROM c WHERE has), '[]'::jsonb),
    'active_projects', (SELECT count(*) FROM e),
    'days_in_month', (SELECT extract(day from (m + interval '1 month - 1 day'))::int FROM mm),
    'total_days', (SELECT n FROM tot),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'days', days, 'weight', w,
        'fixa', fixa, 'operacional', operacional, 'administrativa', administrativa, 'total', fixa + operacional + administrativa) ORDER BY name) FROM pj), '[]'::jsonb),
    'unallocated', (SELECT jsonb_object_agg(cost_type, CASE WHEN (SELECT n FROM tot) = 0 THEN amt ELSE 0 END) FROM c),
    'pro_bono', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name) FROM projects WHERE team_id = _team_id AND is_pro_bono), '[]'::jsonb),
    'fixa', (SELECT amt FROM c WHERE cost_type = 'fixa'),
    'operacional', (SELECT amt FROM c WHERE cost_type = 'operacional'),
    'administrativa', (SELECT amt FROM c WHERE cost_type = 'administrativa'))
$function$;

CREATE OR REPLACE FUNCTION public._finance_project_month_live(_project_id uuid, _competence date, _share_in jsonb DEFAULT NULL::jsonb, _staff_in jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _comp date := date_trunc('month', _competence)::date;
  _end date := (date_trunc('month', _competence) + interval '1 month - 1 day')::date;
  _p record;
  _boards uuid[]; _gross numeric; _tax numeric; _direct numeric; _fixa numeric; _oper numeric; _adm numeric;
  _hours numeric; _cost numeric; _miss_h numeric; _miss_p int; _status text; _tax_rate numeric; _target numeric; _var numeric;
  _share jsonb; _n int; _active boolean;
  _alloc_status text; _alloc_missing jsonb; _alloc_days int; _in_share boolean := false;
  _ded numeric; _shr numeric; _ded_n int; _shr_n int; _tech numeric; _third numeric; _travel numeric; _events numeric; _materials numeric;
BEGIN
  SELECT id, team_id, name, finance_enabled, unit_external_id, integration_key, is_pro_bono INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT r.tax_rate, r.variable_rate, r.margin_target INTO _tax_rate, _var, _target FROM public._finance_project_rates(_p.id, _p.team_id, _comp) r;

  SELECT coalesce(array_agg(DISTINCT board_id), '{}') INTO _boards FROM project_boards
    WHERE project_id = _project_id AND valid_from <= _end AND (valid_to IS NULL OR valid_to >= _comp);

  SELECT coalesce(sum(gross_amount), 0) INTO _gross
    FROM finance_revenues WHERE team_id = _p.team_id AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND public._finance_legacy_project(board_id, _comp) = _project_id));
  IF _p.is_pro_bono THEN _gross := 0; END IF;
  _tax := _gross * _tax_rate;
  SELECT coalesce(sum(amount), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'tecnologia'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'terceiros'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'viagens'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'eventos'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'materiais'), 0)
    INTO _direct, _tech, _third, _travel, _events, _materials FROM finance_expenses
    WHERE team_id = _p.team_id AND allocation_method IS NULL AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND public._finance_legacy_project(board_id, _comp) = _project_id));

  _share := coalesce(_share_in, public._finance_team_cost_share(_p.team_id, _comp));
  _active := public._project_active_in_month(_project_id, _comp);
  IF (_share->>'configured')::boolean THEN
    _n := (_share->>'active_projects')::int;
    SELECT coalesce((pr->>'fixa')::numeric, 0), coalesce((pr->>'operacional')::numeric, 0), coalesce((pr->>'administrativa')::numeric, 0)
      INTO _fixa, _oper, _adm FROM jsonb_array_elements(_share->'projects') pr WHERE (pr->>'id')::uuid = _project_id;
    _fixa := coalesce(_fixa, 0); _oper := coalesce(_oper, 0); _adm := coalesce(_adm, 0);
  ELSE
    SELECT coalesce(sum(al.amount) FILTER (WHERE e.expense_type = 'fixa'), 0),
           coalesce(sum(al.amount) FILTER (WHERE e.expense_type = 'operacional'), 0),
           coalesce(sum(al.amount) FILTER (WHERE e.expense_type NOT IN ('fixa','operacional')), 0)
      INTO _fixa, _oper, _adm
      FROM _finance_allocations(_p.team_id, _comp, _comp) al JOIN finance_expenses e ON e.id = al.expense_id
      WHERE public._finance_legacy_project(al.board_id, _comp) = _project_id;
  END IF;
  -- Pró-bono nunca recebe rateio real, inclusive quando o mês ainda usa o rateio legado.
  IF _p.is_pro_bono THEN _fixa := 0; _oper := 0; _adm := 0; END IF;

  -- Situação do rateio (demanda 07): diferencia valor zerado de não configurado / não se aplica.
  SELECT coalesce(jsonb_agg(t.x ORDER BY t.x), '[]'::jsonb) INTO _alloc_missing
    FROM (VALUES ('fixa'),('operacional'),('administrativa')) t(x)
    WHERE NOT (coalesce(_share->'configured_types', '[]'::jsonb) ? t.x);
  SELECT true, (pr->>'days')::int INTO _in_share, _alloc_days
    FROM jsonb_array_elements(coalesce(_share->'projects', '[]'::jsonb)) pr WHERE (pr->>'id')::uuid = _project_id;
  _in_share := coalesce(_in_share, false);
  _alloc_status := CASE
    WHEN _p.is_pro_bono THEN 'not_applicable'
    WHEN NOT (_share->>'configured')::boolean THEN CASE WHEN _fixa + _oper + _adm <> 0 THEN 'allocated' ELSE 'not_configured' END
    WHEN NOT _in_share THEN 'not_applicable'
    WHEN jsonb_array_length(_alloc_missing) > 0 THEN 'partial'
    WHEN _fixa + _oper + _adm = 0 THEN 'zero'
    ELSE 'allocated' END;

  IF _staff_in IS NULL THEN
    SELECT coalesce(sum(st.productive_hours * st.share) FILTER (WHERE st.monthly_cost IS NOT NULL), 0),
           coalesce(sum(st.monthly_cost * st.share), 0), 0, count(*) FILTER (WHERE st.monthly_cost IS NULL),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE st.dedicated), 0),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE NOT st.dedicated), 0),
           count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0)
      INTO _hours, _cost, _miss_h, _miss_p, _ded, _shr, _ded_n, _shr_n
      FROM public._finance_project_staffing(_p.team_id, _comp) st WHERE st.project_id = _project_id;
  ELSE
    SELECT coalesce(sum(st.productive_hours * st.share) FILTER (WHERE st.monthly_cost IS NOT NULL), 0),
           coalesce(sum(st.monthly_cost * st.share), 0), 0, count(*) FILTER (WHERE st.monthly_cost IS NULL),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE st.dedicated), 0),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE NOT st.dedicated), 0),
           count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0)
      INTO _hours, _cost, _miss_h, _miss_p, _ded, _shr, _ded_n, _shr_n
      FROM jsonb_to_recordset(_staff_in) AS st(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
      WHERE st.project_id = _project_id;
  END IF;

  SELECT status INTO _status FROM finance_periods WHERE team_id = _p.team_id AND competence = _comp;

  RETURN jsonb_build_object(
    'project_id', _p.id, 'project_name', _p.name, 'team_id', _p.team_id,
    'unit_external_id', _p.unit_external_id, 'integration_key', _p.integration_key, 'finance_enabled', _p.finance_enabled,
    'competence', _comp, 'period_status', coalesce(_status, 'open'), 'board_ids', to_jsonb(_boards),
    'tax_rate', _tax_rate, 'variable_rate', _var, 'margin_target', _target,
    'gross', round(_gross, 2), 'tax', round(_tax, 2), 'variable_costs', round(_gross * _var, 2),
    'direct_expenses', round(_direct, 2), 'alloc_fixed', round(_fixa, 2), 'alloc_operational', round(_oper, 2), 'alloc_admin', round(_adm, 2),
    'active_in_month', _active, 'active_projects', (_share->>'active_projects')::int, 'cost_share_mode', CASE WHEN (_share->>'configured')::boolean THEN 'active_projects' ELSE 'legacy' END,
    'team_cost', round(_cost, 2), 'hours', round(_hours, 2), 'hours_without_cost', round(_miss_h, 2), 'people_without_cost', _miss_p,
    'team_cost_dedicated', round(_ded, 2), 'team_cost_shared', round(round(_cost, 2) - round(_ded, 2), 2),
    'people_dedicated', _ded_n, 'people_shared', _shr_n,
    'direct_tech', round(_tech, 2), 'direct_third', round(_third, 2),
    'direct_travel', round(_travel, 2), 'direct_events', round(_events, 2), 'direct_materials', round(_materials, 2),
    'direct_other', round(round(_direct, 2) - round(_tech, 2) - round(_third, 2) - round(_travel, 2) - round(_events, 2) - round(_materials, 2), 2))
    || jsonb_build_object('alloc_status', _alloc_status,
      'alloc_reason', CASE WHEN _alloc_status <> 'not_applicable' THEN NULL WHEN _p.is_pro_bono THEN 'pro_bono' ELSE 'inactive' END,
      'alloc_missing_types', CASE WHEN _alloc_status IN ('partial', 'not_configured') THEN _alloc_missing ELSE '[]'::jsonb END,
      'active_days', _alloc_days, 'days_in_month', (_share->>'days_in_month')::int);
END $function$;
