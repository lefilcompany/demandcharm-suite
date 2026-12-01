DO $do$
DECLARE d text := pg_get_functiondef('public.get_project_hours_costs(uuid, date)'::regprocedure);
BEGIN
  d := replace(d, $a$SELECT st.user_id, coalesce(st.productive_hours * st.share, 0) AS hours,
      CASE WHEN st.productive_hours > 0 THEN st.monthly_cost / st.productive_hours END AS hourly
    FROM public._finance_project_staffing(_team, _comp) st WHERE st.project_id = _project_id$a$,
  $a$SELECT st.user_id, coalesce(st.productive_hours * st.share, 0) AS hours,
      CASE WHEN st.productive_hours > 0 AND st.monthly_cost > 0 THEN st.monthly_cost / st.productive_hours END AS hourly,
      st.share, st.pc, st.projs
    FROM (SELECT s.*, count(*) FILTER (WHERE s.share > 0) OVER (PARTITION BY s.user_id) pc,
            array_remove(array_agg(CASE WHEN s.share > 0 THEN s.project_id END) OVER (PARTITION BY s.user_id), NULL) projs
          FROM public._finance_project_staffing(_team, _comp) s) st WHERE st.project_id = _project_id$a$);
  d := replace(d, $a$      per.hourly
    FROM per LEFT JOIN$a$, $a$      per.hourly, per.share, per.pc, per.projs,
      round(coalesce((SELECT sum(x.hours) FROM _phc x WHERE x.project_id = _project_id AND x.user_id = per.user_id), 0), 2) AS actual
    FROM per LEFT JOIN$a$);
  d := replace(d, $a$'missing_cost_hours', coalesce(sum(hours) FILTER (WHERE hourly IS NULL), 0),$a$,
    $a$'missing_cost_hours', coalesce(sum(hours) FILTER (WHERE hourly IS NULL), 0),
      'missing_cost_actual_hours', coalesce(sum(actual) FILTER (WHERE hourly IS NULL), 0),$a$);
  d := replace(d, $a$'hourly_cost', round(hourly, 2), 'cost',$a$,
    $a$'share', round(share, 6), 'projects_count', pc,
      'other_projects', coalesce((SELECT jsonb_agg(pp.name ORDER BY pp.name) FROM projects pp WHERE pp.id = ANY(projs) AND pp.id <> _project_id), '[]'::jsonb),
      'missing_cost', hourly IS NULL AND (hours > 0 OR actual > 0),
      'hourly_cost', round(hourly, 2), 'cost',$a$);
  IF position('missing_cost_actual_hours' in d) = 0 OR position('other_projects' in d) = 0 OR position('AS actual' in d) = 0 OR position('st.pc' in d) = 0 THEN
    RAISE EXCEPTION 'patch did not apply';
  END IF;
  EXECUTE d;
END $do$;

CREATE OR REPLACE FUNCTION public.get_shared_staff_reconciliation(_team_id uuid, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE _uid uuid := (select auth.uid()); _m date; _out jsonb := '[]'::jsonb; _rows jsonb;
BEGIN
  IF NOT public.has_finance_permission(_uid, 'finance.view_employee_costs', _team_id, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _to < _from OR _to > _from + interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  _m := date_trunc('month', _from)::date;
  WHILE _m <= date_trunc('month', _to)::date LOOP
    WITH st AS (SELECT * FROM public._finance_project_staffing(_team_id, _m)),
    hrs AS (
      SELECT s.user_id, a.project_id, sum(s.hours) h
      FROM public._finance_time_slices(_team_id, _m) s
      JOIN finance_demand_attributions a ON a.demand_id = s.demand_id AND a.competence = _m AND a.project_id IS NOT NULL
      GROUP BY 1, 2
    ),
    keys AS (SELECT user_id, project_id FROM st UNION SELECT user_id, project_id FROM hrs),
    per AS (
      SELECT k.user_id, k.project_id, p.name project_name,
        coalesce(st.share, 0) share, st.monthly_cost, st.dedicated,
        round(coalesce(st.productive_hours * st.share, 0), 2) planned,
        round(coalesce(hrs.h, 0), 2) actual,
        (SELECT mc.monthly_cost FROM public._finance_member_cost(_team_id, k.user_id, _m) mc) person_cost
      FROM keys k JOIN projects p ON p.id = k.project_id
      LEFT JOIN st ON st.user_id = k.user_id AND st.project_id = k.project_id
      LEFT JOIN hrs ON hrs.user_id = k.user_id AND hrs.project_id = k.project_id
    )
    SELECT coalesce(jsonb_agg(x ORDER BY x->>'name'), '[]'::jsonb) INTO _rows FROM (
      SELECT jsonb_build_object('competence', _m, 'user_id', per.user_id, 'name', coalesce(pr.full_name, 'Sem nome'),
        'monthly_cost', max(per.person_cost),
        'projects', jsonb_agg(jsonb_build_object('project_id', per.project_id, 'name', per.project_name, 'share', round(per.share, 6),
            'dedicated', coalesce(per.dedicated, false), 'planned_hours', per.planned, 'actual_hours', per.actual) ORDER BY per.project_name)) x
      FROM per LEFT JOIN profiles pr ON pr.id = per.user_id
      GROUP BY per.user_id, pr.full_name
      HAVING count(*) FILTER (WHERE per.share > 0) > 1 OR max(per.person_cost) IS NULL OR max(per.person_cost) = 0
    ) q;
    _out := _out || _rows;
    _m := (_m + interval '1 month')::date;
  END LOOP;
  RETURN _out;
END $f$;
REVOKE EXECUTE ON FUNCTION public.get_shared_staff_reconciliation(uuid, date, date) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.get_shared_staff_reconciliation(uuid, date, date) TO authenticated;