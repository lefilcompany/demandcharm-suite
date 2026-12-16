-- Painel por projeto/performance/cliente: o rateio e o pessoal da equipe eram recalculados para cada projeto de cada mês
-- (custo quadrático no número de projetos) e a consulta passava do limite de tempo em equipes com muitos projetos.
-- Agora são calculados uma vez por mês e repassados; os números de cada projeto×mês continuam vindo de _finance_project_month.
DROP FUNCTION public._finance_project_month(uuid, date);
DROP FUNCTION public._finance_project_month_live(uuid, date);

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
  SELECT id, team_id, name, finance_enabled, unit_external_id, integration_key INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT r.tax_rate, r.variable_rate, r.margin_target INTO _tax_rate, _var, _target FROM public._finance_project_rates(_p.id, _p.team_id, _comp) r;

  SELECT coalesce(array_agg(DISTINCT board_id), '{}') INTO _boards FROM project_boards
    WHERE project_id = _project_id AND valid_from <= _end AND (valid_to IS NULL OR valid_to >= _comp);

  SELECT coalesce(sum(gross_amount), 0) INTO _gross
    FROM finance_revenues WHERE team_id = _p.team_id AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND public._finance_legacy_project(board_id, _comp) = _project_id));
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

  -- Pessoal do projeto: uma leitura só; quem chama para vários projetos do mesmo mês passa o resultado pronto.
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
    RETURN _d || jsonb_build_object('period_status', _st, 'from_snapshot', true,
      'has_adjustments', _a IS NOT NULL, 'adjustments', _list);
  END IF;
  RETURN public._finance_project_month_live(_project_id, _comp, _share, _staff) || jsonb_build_object('from_snapshot', false, 'has_adjustments', false, 'adjustments', '[]'::jsonb);
END $function$;

REVOKE EXECUTE ON FUNCTION public._finance_project_month(uuid, date, jsonb, jsonb), public._finance_project_month_live(uuid, date, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._finance_project_month(uuid, date, jsonb, jsonb), public._finance_project_month_live(uuid, date, jsonb, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.get_team_projects_finance(_team_id uuid, _from date, _to date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _out jsonb; _acc jsonb := '{}'::jsonb; _p record; _m date; _share jsonb; _staff jsonb;
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _to < _from OR _to > _from + interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  FOR _m IN SELECT generate_series(date_trunc('month', _from), date_trunc('month', _to), interval '1 month')::date LOOP
    _share := public._finance_team_cost_share(_team_id, _m);
    SELECT coalesce(jsonb_agg(to_jsonb(st)), '[]'::jsonb) INTO _staff FROM public._finance_project_staffing(_team_id, _m) st;
    FOR _p IN SELECT id FROM projects WHERE team_id = _team_id AND finance_enabled LOOP
      _acc := jsonb_set(_acc, ARRAY[_p.id::text],
        coalesce(_acc -> (_p.id::text), '[]'::jsonb) || jsonb_build_array(public._finance_project_month(_p.id, _m, _share, _staff)));
    END LOOP;
  END LOOP;
  SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', p.id, 'name', p.name, 'months', coalesce(_acc -> (p.id::text), '[]'::jsonb)) ORDER BY p.name), '[]'::jsonb)
    INTO _out FROM projects p WHERE p.team_id = _team_id AND p.finance_enabled;
  RETURN _out;
END $function$;
