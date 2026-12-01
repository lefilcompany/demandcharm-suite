ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS is_pro_bono boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public._finance_project_active_days(_project_id uuid, _comp date)
RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT count(*)::int FROM generate_series(date_trunc('month', _comp)::date, (date_trunc('month', _comp) + interval '1 month - 1 day')::date, interval '1 day') d(day)
  CROSS JOIN LATERAL (SELECT ((d.day + interval '1 day')::timestamp AT TIME ZONE 'America/Sao_Paulo') e) b
  WHERE EXISTS (SELECT 1 FROM projects p WHERE p.id = _project_id AND p.created_at < b.e)
    AND coalesce((SELECT h.status FROM project_status_history h WHERE h.project_id = _project_id AND h.changed_at < b.e ORDER BY h.changed_at DESC LIMIT 1), 'active') = 'active'
$f$;
REVOKE EXECUTE ON FUNCTION public._finance_project_active_days(uuid, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._finance_team_cost_share(_team_id uuid, _comp date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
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
$f$;

CREATE OR REPLACE FUNCTION public.set_project_pro_bono(_project_id uuid, _pro_bono boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _cur boolean;
BEGIN
  SELECT team_id, is_pro_bono INTO _team, _cur FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.has_module_permission(_uid, _team, 'projects.edit', _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _cur = _pro_bono THEN RETURN; END IF;
  UPDATE projects SET is_pro_bono = _pro_bono, updated_at = now() WHERE id = _project_id;
  INSERT INTO finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, _uid, 'set_pro_bono', 'project', _project_id, jsonb_build_object('is_pro_bono', _cur), jsonb_build_object('is_pro_bono', _pro_bono));
END $f$;
REVOKE EXECUTE ON FUNCTION public.set_project_pro_bono(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_pro_bono(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public._finance_project_month_live(_project_id uuid, _competence date)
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
  SELECT id, team_id, name, finance_enabled, unit_external_id, integration_key INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT r.tax_rate, r.variable_rate, r.margin_target INTO _tax_rate, _var, _target FROM public._finance_project_rates(_p.id, _p.team_id, _comp) r;

  SELECT coalesce(array_agg(DISTINCT board_id), '{}') INTO _boards FROM project_boards
    WHERE project_id = _project_id AND valid_from <= _end AND (valid_to IS NULL OR valid_to >= _comp);

  SELECT coalesce(sum(gross_amount), 0) INTO _gross
    FROM finance_revenues WHERE team_id = _p.team_id AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND board_id = ANY(_boards)));
  _tax := _gross * _tax_rate;
  SELECT coalesce(sum(amount), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'tecnologia'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'terceiros'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'viagens'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'eventos'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'materiais'), 0)
    INTO _direct, _tech, _third, _travel, _events, _materials FROM finance_expenses
    WHERE team_id = _p.team_id AND allocation_method IS NULL AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND board_id = ANY(_boards)));

  _share := public._finance_team_cost_share(_p.team_id, _comp);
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
      WHERE al.board_id = ANY(_boards);
  END IF;

  SELECT coalesce(sum(st.productive_hours * st.share) FILTER (WHERE st.monthly_cost IS NOT NULL), 0),
         coalesce(sum(st.monthly_cost * st.share), 0), 0, count(*) FILTER (WHERE st.monthly_cost IS NULL)
    INTO _hours, _cost, _miss_h, _miss_p
    FROM public._finance_project_staffing(_p.team_id, _comp) st WHERE st.project_id = _project_id;
  SELECT coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE st.dedicated), 0),
         coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE NOT st.dedicated), 0),
         count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0)
    INTO _ded, _shr, _ded_n, _shr_n
    FROM public._finance_project_staffing(_p.team_id, _comp) st WHERE st.project_id = _project_id;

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
      r.gross_amount * COALESCE(r.tax_rate, bc.tax_rate, (SELECT tax_rate FROM team_cfg), 0.21) tax
    FROM public.finance_revenues r
    LEFT JOIN public.finance_settings bc ON bc.team_id = r.team_id AND bc.board_id = r.board_id
    WHERE r.team_id = _team_id AND r.project_id IS NULL AND r.board_id IN (SELECT id FROM bs)
      AND r.competence BETWEEN date_trunc('month', _from)::date AND _to
    UNION ALL
    SELECT pbm.board_id, pbm.m, r.gross_amount / pbn.n, r.gross_amount / pbn.n * tr.tax_rate
    FROM public.finance_revenues r
    JOIN pbm ON pbm.project_id = r.project_id AND pbm.m = date_trunc('month', r.competence)::date
    JOIN pbn ON pbn.project_id = r.project_id AND pbn.m = pbm.m
    CROSS JOIN LATERAL public._finance_project_rates(pbm.project_id, _team_id, pbm.m) tr
    WHERE r.team_id = _team_id AND r.project_id IS NOT NULL
      AND r.competence BETWEEN date_trunc('month', _from)::date AND _to
  ),
  rev AS (SELECT board_id, m, sum(gross) gross, sum(tax) tax FROM rev0 GROUP BY 1, 2),
  exp AS (
    SELECT e.board_id, date_trunc('month', e.competence)::date m, sum(e.amount) amt
    FROM public.finance_expenses e
    WHERE e.team_id = _team_id AND e.board_id IN (SELECT id FROM bs) AND e.competence BETWEEN date_trunc('month', _from)::date AND _to
    GROUP BY 1, 2
  ),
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
    COALESCE(rev.gross, 0), COALESCE(rev.tax, 0), COALESCE(exp.amt, 0), COALESCE(alloc.amt, 0),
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