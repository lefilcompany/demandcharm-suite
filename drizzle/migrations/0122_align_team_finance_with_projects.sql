CREATE OR REPLACE FUNCTION public._finance_project_month_live(_project_id uuid, _competence date, _share_in jsonb DEFAULT NULL, _staff_in jsonb DEFAULT NULL)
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
    'direct_other', round(round(_direct, 2) - round(_tech, 2) - round(_third, 2) - round(_travel, 2) - round(_events, 2) - round(_materials, 2), 2));
END $function$;

CREATE OR REPLACE FUNCTION public._finance_project_month(_project_id uuid, _competence date, _share jsonb DEFAULT NULL, _staff jsonb DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _comp date := date_trunc('month', _competence)::date; _d jsonb; _st text; _pid uuid; _boards uuid[]; _a jsonb; _list jsonb;
BEGIN
  SELECT s.data, p.status, p.id INTO _d, _st, _pid FROM finance_project_snapshots s JOIN finance_periods p ON p.id = s.period_id
    WHERE s.project_id = _project_id AND s.competence = _comp;
  IF _d IS NOT NULL AND _st <> 'open' THEN
    SELECT coalesce(array_agg(x::uuid), '{}') INTO _boards FROM jsonb_array_elements_text(coalesce(_d->'board_ids','[]'::jsonb)) x;
    SELECT jsonb_object_agg(target, total) INTO _a FROM (
      SELECT target, round(sum(amount), 2) total FROM finance_period_adjustments
      WHERE period_id = _pid AND board_id = ANY(_boards) AND (SELECT count(*) FROM public.finance_project_snapshots fs WHERE fs.period_id = _pid AND fs.data->'board_ids' @> jsonb_build_array(board_id::text)) = 1 GROUP BY target) t;
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'board_id', a.board_id, 'board_name', b.name, 'target', a.target,
      'amount', a.amount, 'reason', a.reason, 'created_by', a.created_by, 'author', pr.full_name, 'created_at', a.created_at) ORDER BY a.created_at), '[]'::jsonb)
      INTO _list FROM finance_period_adjustments a LEFT JOIN boards b ON b.id = a.board_id LEFT JOIN profiles pr ON pr.id = a.created_by
      WHERE a.period_id = _pid AND a.board_id = ANY(_boards) AND (SELECT count(*) FROM public.finance_project_snapshots fs WHERE fs.period_id = _pid AND fs.data->'board_ids' @> jsonb_build_array(board_id::text)) = 1;
    IF _a IS NOT NULL THEN
      _d := _d || jsonb_build_object(
        'gross', round((_d->>'gross')::numeric + coalesce((_a->>'gross')::numeric, 0), 2),
        'tax', round((_d->>'tax')::numeric + coalesce((_a->>'tax')::numeric, 0), 2),
        'direct_expenses', round((_d->>'direct_expenses')::numeric + coalesce((_a->>'direct_expenses')::numeric, 0), 2),
        'alloc_admin', round((_d->>'alloc_admin')::numeric + coalesce((_a->>'allocated_expenses')::numeric, 0), 2),
        'team_cost', round((_d->>'team_cost')::numeric + coalesce((_a->>'team_cost')::numeric, 0), 2));
    END IF;
    -- O estado comercial atual nunca reescreve um mês fechado; correções continuam sendo ajustes auditados.
    RETURN _d || jsonb_build_object('period_status', _st, 'from_snapshot', true,
      'has_adjustments', jsonb_array_length(_list) > 0, 'adjustments', _list);
  END IF;
  RETURN public._finance_project_month_live(_project_id, _comp, _share, _staff) || jsonb_build_object('from_snapshot', false, 'has_adjustments', false, 'adjustments', '[]'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION public.get_team_revenue_summary(_team_id uuid, _month date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT public.get_team_revenue_summary_range(_team_id, date_trunc('month', _month)::date, date_trunc('month', _month)::date)
$function$;

CREATE OR REPLACE FUNCTION public._finance_overview_all(_team_id uuid, _from date, _to date)
 RETURNS TABLE(board_id uuid, board_name text, competence date, gross numeric, tax numeric, direct_expenses numeric, allocated_expenses numeric, team_cost numeric, hours_realized numeric, hours_planned numeric, hours_without_cost numeric, margin_target numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH months AS (SELECT generate_series(date_trunc('month', _from)::date, date_trunc('month', _to)::date, interval '1 month')::date AS m),
  bs AS (SELECT b.id, b.name FROM public.boards b WHERE b.team_id = _team_id),
  team_cfg AS (SELECT tax_rate, margin_target FROM public.finance_settings WHERE team_id = _team_id AND board_id IS NULL),
  pbm AS (
    SELECT DISTINCT pb.project_id, pb.board_id, months.m FROM months
    JOIN public.project_boards pb ON pb.team_id = _team_id AND pb.valid_from <= (months.m + interval '1 month - 1 day')::date
      AND (pb.valid_to IS NULL OR pb.valid_to >= months.m)
  ),
  pbn AS (SELECT project_id, m, count(*) n FROM pbm GROUP BY 1, 2),
  rev0 AS (
    SELECT r.board_id, date_trunc('month', r.competence)::date m, r.gross_amount gross,
      r.gross_amount * trl.tax_rate tax,
      r.gross_amount * COALESCE(trl.variable_rate, 0) var
    FROM public.finance_revenues r
    CROSS JOIN LATERAL public._finance_project_rates(public._finance_legacy_project(r.board_id, date_trunc('month', r.competence)::date), _team_id, date_trunc('month', r.competence)::date) trl
    WHERE r.team_id = _team_id AND r.project_id IS NULL AND r.board_id IN (SELECT id FROM bs)
      AND r.competence BETWEEN date_trunc('month', _from)::date AND _to
      AND NOT EXISTS (SELECT 1 FROM public.projects pp WHERE pp.id = public._finance_legacy_project(r.board_id, date_trunc('month', r.competence)::date) AND pp.is_pro_bono)
    UNION ALL
    SELECT pbm.board_id, pbm.m, r.gross_amount / pbn.n, r.gross_amount / pbn.n * tr.tax_rate, r.gross_amount / pbn.n * COALESCE(tr.variable_rate, 0)
    FROM public.finance_revenues r
    JOIN pbm ON pbm.project_id = r.project_id AND pbm.m = date_trunc('month', r.competence)::date
    JOIN pbn ON pbn.project_id = r.project_id AND pbn.m = pbm.m
    JOIN public.projects pp ON pp.id = pbm.project_id AND NOT pp.is_pro_bono
    CROSS JOIN LATERAL public._finance_project_rates(pbm.project_id, _team_id, pbm.m) tr
    WHERE r.team_id = _team_id AND r.project_id IS NOT NULL
      AND r.competence BETWEEN date_trunc('month', _from)::date AND _to
  ),
  rev AS (SELECT board_id, m, sum(gross) gross, sum(tax) tax, sum(var) var FROM rev0 GROUP BY 1, 2),
  exp0 AS (
    SELECT pbm.board_id, pbm.m, sum(e.amount / pbn.n) amt
    FROM public.finance_expenses e
    JOIN pbm ON pbm.project_id = e.project_id AND pbm.m = date_trunc('month', e.competence)::date
    JOIN pbn ON pbn.project_id = e.project_id AND pbn.m = pbm.m
    WHERE e.team_id = _team_id AND e.project_id IS NOT NULL AND e.allocation_method IS NULL
      AND e.competence BETWEEN date_trunc('month', _from)::date AND _to
    GROUP BY 1, 2
    UNION ALL
    SELECT pbm.board_id, pbm.m, sum(e.amount / pbn.n) amt
    FROM public.finance_expenses e
    JOIN pbm ON pbm.project_id = public._finance_legacy_project(e.board_id, date_trunc('month', e.competence)::date)
      AND pbm.m = date_trunc('month', e.competence)::date
    JOIN pbn ON pbn.project_id = pbm.project_id AND pbn.m = pbm.m
    WHERE e.team_id = _team_id AND e.project_id IS NULL AND e.board_id IN (SELECT id FROM bs) AND e.allocation_method IS NULL
      AND e.competence BETWEEN date_trunc('month', _from)::date AND _to
    GROUP BY 1, 2
    UNION ALL
    SELECT e.board_id, date_trunc('month', e.competence)::date m, sum(e.amount) amt
    FROM public.finance_expenses e
    WHERE e.team_id = _team_id AND e.project_id IS NULL AND e.board_id IN (SELECT id FROM bs) AND e.allocation_method IS NULL
      AND public._finance_legacy_project(e.board_id, date_trunc('month', e.competence)::date) IS NULL
      AND e.competence BETWEEN date_trunc('month', _from)::date AND _to
    GROUP BY 1, 2
  ),
  exp AS (SELECT board_id, m, sum(amt) amt FROM exp0 GROUP BY 1, 2),
  share AS (
    SELECT months.m, public._finance_team_cost_share(_team_id, months.m) s FROM months
  ),
  tc AS (
    SELECT pbm.board_id, sh.m,
      sum(((pr->>'fixa')::numeric + (pr->>'operacional')::numeric + (pr->>'administrativa')::numeric) / pbn.n) amt
    FROM share sh
    CROSS JOIN LATERAL jsonb_array_elements(sh.s->'projects') pr
    JOIN pbm ON pbm.project_id = (pr->>'id')::uuid AND pbm.m = sh.m
    JOIN pbn ON pbn.project_id = pbm.project_id AND pbn.m = sh.m
    WHERE (sh.s->>'configured')::boolean AND (sh.s->>'active_projects')::int > 0
    GROUP BY 1, 2
  ),
  alloc0 AS (
    SELECT a.board_id, a.competence m, sum(a.amount) amt FROM public._finance_allocations(_team_id, _from, _to) a
    WHERE NOT EXISTS (SELECT 1 FROM share sh WHERE sh.m = a.competence AND (sh.s->>'configured')::boolean)
      AND NOT EXISTS (SELECT 1 FROM public.projects pp WHERE pp.id = public._finance_legacy_project(a.board_id, a.competence) AND pp.is_pro_bono)
    GROUP BY 1, 2
    UNION ALL SELECT board_id, m, amt FROM tc
  ),
  alloc AS (SELECT board_id, m, sum(amt) amt FROM alloc0 GROUP BY 1, 2),
  hrs AS (
    SELECT d.board_id, public._sp_month(t.started_at) m, t.user_id, sum(COALESCE(t.duration_seconds, 0)) / 3600.0 h
    FROM public.demand_time_entries t JOIN public.demands d ON d.id = t.demand_id
    WHERE d.board_id IN (SELECT id FROM bs) AND t.started_at >= public._sp_month_start(_from) AND t.started_at < public._sp_month_start((date_trunc('month', _to) + interval '1 month')::date)
    GROUP BY 1, 2, 3
  ),
  staff AS (
    SELECT months.m, st.* FROM months CROSS JOIN LATERAL public._finance_project_staffing(_team_id, months.m) st
  ),
  scost AS (
    SELECT pbm.board_id, s.m, sum(coalesce(s.monthly_cost, 0) * s.share / pbn.n) cost
    FROM staff s JOIN pbm ON pbm.project_id = s.project_id AND pbm.m = s.m
    JOIN pbn ON pbn.project_id = s.project_id AND pbn.m = s.m
    GROUP BY 1, 2
  ),
  hsum AS (SELECT board_id, m, sum(h) h_total FROM hrs GROUP BY 1, 2),
  cost AS (
    SELECT coalesce(sc.board_id, hs.board_id) board_id, coalesce(sc.m, hs.m) m,
      coalesce(hs.h_total, 0) h_total, coalesce(sc.cost, 0) cost, 0::numeric h_missing
    FROM scost sc FULL JOIN hsum hs ON hs.board_id = sc.board_id AND hs.m = sc.m
  ),
  plan AS (
    SELECT d.board_id, public._sp_month(d.created_at) m, sum(COALESCE(s.estimated_hours, s.hours_max, 0)) h
    FROM public.demands d JOIN public.services s ON s.id = d.service_id
    WHERE d.board_id IN (SELECT id FROM bs) AND d.archived = false
      AND d.created_at >= public._sp_month_start(_from) AND d.created_at < public._sp_month_start((date_trunc('month', _to) + interval '1 month')::date)
    GROUP BY 1, 2
  )
  SELECT bs.id, bs.name, months.m,
    COALESCE(rev.gross, 0), COALESCE(rev.tax, 0), COALESCE(exp.amt, 0) + round(COALESCE(rev.var, 0), 2), COALESCE(alloc.amt, 0),
    COALESCE(cost.cost, 0), COALESCE(cost.h_total, 0), COALESCE(plan.h, 0), COALESCE(cost.h_missing, 0),
    COALESCE((SELECT margin_target FROM public.finance_settings fs WHERE fs.team_id = _team_id AND fs.board_id = bs.id),
             (SELECT margin_target FROM team_cfg), 0.40)
  FROM bs CROSS JOIN months
  LEFT JOIN rev ON rev.board_id = bs.id AND rev.m = months.m
  LEFT JOIN exp ON exp.board_id = bs.id AND exp.m = months.m
  LEFT JOIN alloc ON alloc.board_id = bs.id AND alloc.m = months.m
  LEFT JOIN cost ON cost.board_id = bs.id AND cost.m = months.m
  LEFT JOIN plan ON plan.board_id = bs.id AND plan.m = months.m
$function$;
