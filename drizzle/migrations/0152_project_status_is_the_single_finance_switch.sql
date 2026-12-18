-- Chave única do projeto (18/12/2026): `projects.status` + `project_status_history` decidem se o projeto conta no financeiro.
-- `finance_enabled` fica sempre ligado (mantido só por compatibilidade das funções que ainda o leem).
-- Projeto inativo durante o mês inteiro: sem receita, imposto, custos diretos, pessoal e rateio. Meses anteriores não mudam.

CREATE OR REPLACE FUNCTION public._finance_project_off(_project_id uuid, _comp date)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT coalesce(public._finance_project_start(_project_id)
           < ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo'), false)
     AND NOT public._project_active_in_month(_project_id, _comp)
$function$;
REVOKE ALL ON FUNCTION public._finance_project_off(uuid, date) FROM PUBLIC, anon;
-- chamada por get_team_revenue_summary_range (SECURITY INVOKER); devolve só um booleano
GRANT EXECUTE ON FUNCTION public._finance_project_off(uuid, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public._finance_legacy_project(_board uuid, _comp date)
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
 SELECT CASE WHEN count(DISTINCT p.id)=1 THEN (array_agg(DISTINCT p.id))[1] END
 FROM projects p JOIN project_boards b ON b.project_id=p.id
 WHERE p.finance_enabled AND NOT public._finance_project_off(p.id, _comp) AND b.board_id=_board
 AND b.valid_from <= (date_trunc('month',_comp)+interval '1 month - 1 day')::date
 AND (b.valid_to IS NULL OR b.valid_to>=date_trunc('month',_comp)::date)
$function$;

CREATE OR REPLACE FUNCTION public._finance_project_staffing(_team_id uuid, _comp date)
 RETURNS TABLE(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT date_trunc('month', _comp)::date c, (date_trunc('month', _comp) + interval '1 month - 1 day')::date e,
                    ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') ets),
  proj AS (SELECT p.id FROM projects p, m WHERE p.team_id = _team_id AND p.finance_enabled
             AND public._finance_project_start(p.id) < m.ets
             AND NOT public._finance_project_off(p.id, m.c)),
  raw AS (
    SELECT pr.id project_id, pm.user_id FROM proj pr JOIN project_members pm ON pm.project_id = pr.id
    UNION
    SELECT pr.id, pe.user_id FROM proj pr CROSS JOIN m
    JOIN project_member_exits pe ON pe.project_id = pr.id AND date_trunc('month', pe.left_on)::date >= m.c
  ),
  mem AS (
    SELECT DISTINCT raw.project_id, raw.user_id FROM raw CROSS JOIN m
    JOIN team_members tm ON tm.team_id = _team_id AND tm.user_id = raw.user_id
    WHERE public._finance_member_kind(_team_id, raw.user_id, m.c) = 'internal'
  ),
  ex AS (
    SELECT pm.user_id, pm.project_id FROM project_members pm CROSS JOIN m
    JOIN mem ON mem.project_id = pm.project_id AND mem.user_id = pm.user_id
    WHERE pm.team_id = _team_id AND pm.is_exclusive AND pm.exclusive_from <= m.e
    UNION ALL
    SELECT pe.user_id, pe.project_id FROM project_member_exits pe CROSS JOIN m
    JOIN mem ON mem.project_id = pe.project_id AND mem.user_id = pe.user_id
    WHERE pe.team_id = _team_id AND pe.was_exclusive AND pe.exclusive_from <= m.e
      AND NOT EXISTS (SELECT 1 FROM project_members x WHERE x.team_id = _team_id AND x.user_id = pe.user_id
                        AND x.is_exclusive AND x.exclusive_from <= m.e)
  ),
  n AS (SELECT mem.user_id, count(*) n FROM mem GROUP BY 1)
  SELECT mem.project_id, mem.user_id,
    CASE WHEN ex.user_id IS NULL THEN 1.0 / n.n WHEN ex.project_id = mem.project_id THEN 1.0 ELSE 0.0 END,
    mc.monthly_cost, mc.productive_hours,
    coalesce(ex.project_id = mem.project_id, false)
  FROM mem JOIN n ON n.user_id = mem.user_id
  LEFT JOIN ex ON ex.user_id = mem.user_id
  CROSS JOIN m
  LEFT JOIN LATERAL public._finance_member_cost(_team_id, mem.user_id, m.c) mc ON true
$function$;

CREATE OR REPLACE FUNCTION public._finance_project_month_live(_project_id uuid, _competence date, _share_in jsonb DEFAULT NULL::jsonb, _staff_in jsonb DEFAULT NULL::jsonb, _perf_in jsonb DEFAULT NULL::jsonb)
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
  _share jsonb; _n int; _active boolean; _performance_share jsonb; _alloc_performance numeric := 0; _performance_days int := 0; _performance_details jsonb := '[]'::jsonb;
  _alloc_status text; _alloc_missing jsonb; _alloc_days int; _in_share boolean := false;
  _ded numeric; _shr numeric; _ded_n int; _shr_n int; _rev_n int; _dir_n int; _people_n int; _tech numeric; _third numeric; _travel numeric; _events numeric; _materials numeric;
BEGIN
  SELECT id, team_id, name, finance_enabled, unit_external_id, integration_key, is_pro_bono INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT r.tax_rate, r.variable_rate, r.margin_target INTO _tax_rate, _var, _target FROM public._finance_project_rates(_p.id, _p.team_id, _comp) r;

  SELECT coalesce(array_agg(DISTINCT board_id), '{}') INTO _boards FROM project_boards
    WHERE project_id = _project_id AND valid_from <= _end AND (valid_to IS NULL OR valid_to >= _comp);

  SELECT coalesce(sum(gross_amount), 0), count(*) INTO _gross, _rev_n
    FROM finance_revenues WHERE team_id = _p.team_id AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND public._finance_legacy_project(board_id, _comp) = _project_id));
  IF _p.is_pro_bono THEN _gross := 0; END IF;
  _tax := _gross * _tax_rate;
  SELECT coalesce(sum(amount), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'tecnologia'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'terceiros'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'viagens'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'eventos'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'materiais'), 0), count(*)
    INTO _direct, _tech, _third, _travel, _events, _materials, _dir_n FROM finance_expenses
    WHERE team_id = _p.team_id AND allocation_method IS NULL AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND public._finance_legacy_project(board_id, _comp) = _project_id));

  _share := coalesce(_share_in, public._finance_team_cost_share(_p.team_id, _comp));
  _performance_share := coalesce(_perf_in, public._finance_performance_cost_share(_p.team_id, _comp));
  SELECT coalesce(sum((pr->>'amount')::numeric), 0), coalesce(max((pr->>'days')::int), 0)
    INTO _alloc_performance, _performance_days
    FROM jsonb_array_elements(_performance_share->'projects') pr WHERE (pr->>'id')::uuid = _project_id;
  SELECT coalesce(jsonb_agg(d), '[]'::jsonb) INTO _performance_details
    FROM jsonb_array_elements(_performance_share->'details') d WHERE (d->>'project_id')::uuid = _project_id;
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
           count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0), count(*) FILTER (WHERE st.share > 0)
      INTO _hours, _cost, _miss_h, _miss_p, _ded, _shr, _ded_n, _shr_n, _people_n
      FROM public._finance_project_staffing(_p.team_id, _comp) st WHERE st.project_id = _project_id;
  ELSE
    SELECT coalesce(sum(st.productive_hours * st.share) FILTER (WHERE st.monthly_cost IS NOT NULL), 0),
           coalesce(sum(st.monthly_cost * st.share), 0), 0, count(*) FILTER (WHERE st.monthly_cost IS NULL),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE st.dedicated), 0),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE NOT st.dedicated), 0),
           count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0), count(*) FILTER (WHERE st.share > 0)
      INTO _hours, _cost, _miss_h, _miss_p, _ded, _shr, _ded_n, _shr_n, _people_n
      FROM jsonb_to_recordset(_staff_in) AS st(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
      WHERE st.project_id = _project_id;
  END IF;

  -- Chave única (18/12/2026): projeto inativo durante o mês inteiro não conta em nada; meses anteriores à inativação ficam como estavam.
  IF public._finance_project_off(_project_id, _comp) THEN
    _gross := 0; _tax := 0; _direct := 0; _tech := 0; _third := 0; _travel := 0; _events := 0; _materials := 0;
    _fixa := 0; _oper := 0; _adm := 0; _alloc_performance := 0;
    _hours := 0; _cost := 0; _miss_h := 0; _miss_p := 0; _ded := 0; _shr := 0; _ded_n := 0; _shr_n := 0; _people_n := 0;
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
      'active_days', _alloc_days, 'days_in_month', (_share->>'days_in_month')::int)
    -- Presença dos dados (demanda 04): separa "nada lançado" de "valor zero". Contagens, nunca valores estimados.
    || jsonb_build_object('alloc_performance', round(_alloc_performance, 2),
      'alloc_performance_details', _performance_details, 'performance_active_days', _performance_days)
    || jsonb_build_object('revenue_entries', _rev_n, 'direct_entries', _dir_n, 'people_allocated', _people_n, 'is_pro_bono', _p.is_pro_bono,
      'counted', NOT public._finance_project_off(_project_id, _comp));
END $function$;

CREATE OR REPLACE FUNCTION public._finance_overview_all(_team_id uuid, _from date, _to date)
 RETURNS TABLE(board_id uuid, board_name text, competence date, gross numeric, tax numeric, direct_expenses numeric, allocated_expenses numeric, team_cost numeric, hours_realized numeric, hours_planned numeric, hours_without_cost numeric, margin_target numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH months AS (SELECT generate_series(date_trunc('month', _from)::date, date_trunc('month', _to)::date, interval '1 month')::date AS m),
  bs AS (SELECT b.id, b.name FROM public.boards b WHERE b.team_id = _team_id),
  pbm0 AS (
    SELECT DISTINCT pb.project_id, pb.board_id, months.m FROM months
    JOIN public.project_boards pb ON pb.team_id = _team_id AND pb.valid_from <= (months.m + interval '1 month - 1 day')::date
      AND (pb.valid_to IS NULL OR pb.valid_to >= months.m)
  ),
  -- chave única: projeto inativo o mês inteiro fica fora de receita, custos, pessoal e rateio do quadro
  pbm AS MATERIALIZED (SELECT x.* FROM pbm0 x WHERE NOT public._finance_project_off(x.project_id, x.m)),
  pbn AS (SELECT project_id, m, count(*) n FROM pbm GROUP BY 1, 2),
  -- projeto financeiro único de cada quadro no mês (mesma regra de _finance_legacy_project), calculado uma vez
  one AS MATERIALIZED (
    SELECT pbm.board_id, pbm.m, CASE WHEN count(DISTINCT pbm.project_id) = 1 THEN (array_agg(DISTINCT pbm.project_id))[1] END project_id
    FROM pbm JOIN public.projects p ON p.id = pbm.project_id AND p.finance_enabled
    GROUP BY 1, 2
  ),
  tgt_p AS MATERIALIZED (
    SELECT x.project_id, x.m, r.margin_target
    FROM (SELECT DISTINCT project_id, m FROM one WHERE project_id IS NOT NULL) x
    CROSS JOIN LATERAL public._finance_project_rates(x.project_id, _team_id, x.m) r
  ),
  tgt_t AS MATERIALIZED (SELECT months.m, r.margin_target FROM months CROSS JOIN LATERAL public._finance_team_rates(_team_id, months.m) r),
  rev0 AS (
    SELECT r.board_id, date_trunc('month', r.competence)::date m, r.gross_amount gross,
      r.gross_amount * trl.tax_rate tax,
      r.gross_amount * COALESCE(trl.variable_rate, 0) var
    FROM public.finance_revenues r
    CROSS JOIN LATERAL public._finance_project_rates(public._finance_legacy_project(r.board_id, date_trunc('month', r.competence)::date), _team_id, date_trunc('month', r.competence)::date) trl
    WHERE r.team_id = _team_id AND r.project_id IS NULL AND r.board_id IN (SELECT id FROM bs)
      AND r.competence BETWEEN date_trunc('month', _from)::date AND _to
      -- quadro de um único projeto pró-bono ou com o financeiro desligado: o faturamento antigo fica fora, como no faturamento geral da equipe
      AND NOT EXISTS (
        SELECT 1 FROM public.projects pp
        WHERE pp.id = COALESCE(
            public._finance_legacy_project(r.board_id, date_trunc('month', r.competence)::date),
            (SELECT CASE WHEN count(DISTINCT x.project_id) = 1 THEN (array_agg(DISTINCT x.project_id))[1] END
             FROM pbm0 x WHERE x.board_id = r.board_id AND x.m = date_trunc('month', r.competence)::date))
          AND (pp.is_pro_bono OR NOT pp.finance_enabled OR public._finance_project_off(pp.id, date_trunc('month', r.competence)::date)))
    UNION ALL
    SELECT pbm.board_id, pbm.m, r.gross_amount / pbn.n, r.gross_amount / pbn.n * tr.tax_rate, r.gross_amount / pbn.n * COALESCE(tr.variable_rate, 0)
    FROM public.finance_revenues r
    JOIN pbm ON pbm.project_id = r.project_id AND pbm.m = date_trunc('month', r.competence)::date
    JOIN pbn ON pbn.project_id = r.project_id AND pbn.m = pbm.m
    JOIN public.projects pp ON pp.id = pbm.project_id AND NOT pp.is_pro_bono AND pp.finance_enabled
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
  share AS MATERIALIZED (
    SELECT months.m, public._finance_team_cost_share(_team_id, months.m) s FROM months
  ),
  performance_share AS MATERIALIZED (
    SELECT months.m, public._finance_performance_cost_share(_team_id, months.m) s FROM months
  ),
  pc AS (
    SELECT pbm.board_id, sh.m, sum((pr->>'amount')::numeric / pbn.n) amt
    FROM performance_share sh
    CROSS JOIN LATERAL jsonb_array_elements(sh.s->'projects') pr
    JOIN pbm ON pbm.project_id = (pr->>'id')::uuid AND pbm.m = sh.m
    JOIN pbn ON pbn.project_id = pbm.project_id AND pbn.m = sh.m
    WHERE (sh.s->>'configured')::boolean
    GROUP BY 1, 2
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
    UNION ALL SELECT board_id, m, amt FROM pc
  ),
  alloc AS (SELECT board_id, m, sum(amt) amt FROM alloc0 GROUP BY 1, 2),
  hrs AS (
    SELECT d.board_id, public._sp_month(t.started_at) m, t.user_id, sum(COALESCE(t.duration_seconds, 0)) / 3600.0 h
    FROM public.demand_time_entries t JOIN public.demands d ON d.id = t.demand_id
    WHERE d.board_id IN (SELECT id FROM bs) AND t.started_at >= public._sp_month_start(_from) AND t.started_at < public._sp_month_start((date_trunc('month', _to) + interval '1 month')::date)
    GROUP BY 1, 2, 3
  ),
  staff AS MATERIALIZED (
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
    -- Meta do quadro: a do projeto financeiro único do quadro no mês (ajuste do projeto, tipo de contrato, perfil copiado)
    -- e, sem projeto único, o padrão da equipe em vigor — a mesma precedência das telas por projeto.
    COALESCE((SELECT margin_target FROM public.finance_settings fs WHERE fs.team_id = _team_id AND fs.board_id = bs.id),
             (SELECT t.margin_target FROM one o JOIN tgt_p t ON t.project_id = o.project_id AND t.m = o.m WHERE o.board_id = bs.id AND o.m = months.m),
             (SELECT t.margin_target FROM tgt_t t WHERE t.m = months.m),
             0.40)
  FROM bs CROSS JOIN months
  LEFT JOIN rev ON rev.board_id = bs.id AND rev.m = months.m
  LEFT JOIN exp ON exp.board_id = bs.id AND exp.m = months.m
  LEFT JOIN alloc ON alloc.board_id = bs.id AND alloc.m = months.m
  LEFT JOIN cost ON cost.board_id = bs.id AND cost.m = months.m
  LEFT JOIN plan ON plan.board_id = bs.id AND plan.m = months.m
$function$;
CREATE OR REPLACE FUNCTION public.get_team_revenue_summary_range(_team_id uuid, _from date, _to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH base AS (
    SELECT fr.project_id, fr.gross_amount, date_trunc('month', fr.competence)::date m,
      CASE WHEN fr.project_id IS NOT NULL THEN fr.project_id ELSE (
        SELECT CASE WHEN count(DISTINCT lp.id) = 1 THEN (array_agg(DISTINCT lp.id))[1] END
        FROM projects lp JOIN project_boards lpb ON lpb.project_id = lp.id
        WHERE lp.team_id = _team_id AND lp.finance_enabled AND lpb.board_id = fr.board_id
          AND lpb.valid_from <= (date_trunc('month', fr.competence) + interval '1 month - 1 day')::date
          AND (lpb.valid_to IS NULL OR lpb.valid_to >= date_trunc('month', fr.competence)::date)
      ) END resolved_project_id,
      CASE WHEN fr.project_id IS NOT NULL THEN fr.project_id ELSE (
        SELECT CASE WHEN count(DISTINCT lp.id) = 1 THEN (array_agg(DISTINCT lp.id))[1] END
        FROM projects lp JOIN project_boards lpb ON lpb.project_id = lp.id
        WHERE lp.team_id = _team_id AND lpb.board_id = fr.board_id
          AND lpb.valid_from <= (date_trunc('month', fr.competence) + interval '1 month - 1 day')::date
          AND (lpb.valid_to IS NULL OR lpb.valid_to >= date_trunc('month', fr.competence)::date)
      ) END any_state_project_id
    FROM finance_revenues fr
    WHERE fr.team_id = _team_id
      AND date_trunc('month', fr.competence) BETWEEN date_trunc('month', _from) AND date_trunc('month', _to)
  ), r AS (
    SELECT b.project_id, b.m, sum(b.gross_amount) gross, count(*) n FROM base b
    WHERE NOT EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = coalesce(b.resolved_project_id, b.any_state_project_id)
        -- chave única: pró-bono ou projeto inativo o mês inteiro ficam fora do faturamento
        AND (p.is_pro_bono OR NOT p.finance_enabled OR public._finance_project_off(p.id, b.m))
    )
    GROUP BY 1, 2
  ), rt AS (
    SELECT r.*, coalesce((SELECT tax_rate FROM finance_team_defaults d WHERE d.team_id = _team_id AND d.valid_from <= r.m ORDER BY valid_from DESC LIMIT 1),
                         (SELECT tax_rate FROM finance_settings s WHERE s.team_id = _team_id AND s.board_id IS NULL LIMIT 1), 0.21) t
    FROM r
  ), rows AS (
    SELECT rt.project_id, coalesce(p.name, 'Sem projeto') name, sum(rt.gross) gross, sum(round(rt.gross * rt.t, 2)) tax,
           sum(rt.n) entries, coalesce(bool_or(p.finance_enabled), false) finance_enabled
    FROM rt LEFT JOIN projects p ON p.id = rt.project_id GROUP BY 1, 2
  ), cur AS (
    SELECT coalesce((SELECT tax_rate FROM finance_team_defaults WHERE team_id = _team_id AND valid_from <= date_trunc('month', _to)::date ORDER BY valid_from DESC LIMIT 1),
                    (SELECT tax_rate FROM finance_settings s WHERE s.team_id = _team_id AND s.board_id IS NULL LIMIT 1), 0.21) t
  )
  SELECT jsonb_build_object(
    'tax_rate', CASE WHEN coalesce((SELECT sum(gross) FROM rows), 0) > 0 THEN (SELECT sum(tax) / sum(gross) FROM rows) ELSE (SELECT t FROM cur) END,
    'gross', round(coalesce((SELECT sum(gross) FROM rows), 0), 2),
    'tax', round(coalesce((SELECT sum(tax) FROM rows), 0), 2),
    'entries', coalesce((SELECT sum(entries) FROM rows), 0),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', project_id, 'name', name, 'gross', round(gross, 2),
        'tax', round(tax, 2), 'entries', entries, 'finance_enabled', finance_enabled) ORDER BY project_id IS NULL, gross DESC) FROM rows), '[]'::jsonb))
$function$;


-- A chave antiga deixa de existir como controle: fica sempre ligada.
CREATE OR REPLACE FUNCTION public.set_project_finance_enabled(_project_id uuid, _enabled boolean)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  RAISE EXCEPTION 'USE_PROJECT_STATUS' USING HINT = 'Ative ou inative o projeto com set_project_status.';
END $function$;

CREATE OR REPLACE FUNCTION public.trg_project_finance_always_on()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  NEW.finance_enabled := true;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS a0_project_finance_always_on ON public.projects;
CREATE TRIGGER a0_project_finance_always_on BEFORE INSERT OR UPDATE OF finance_enabled ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.trg_project_finance_always_on();
