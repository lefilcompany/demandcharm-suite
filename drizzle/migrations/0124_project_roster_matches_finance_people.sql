CREATE OR REPLACE FUNCTION public._finance_member_kind(_team_id uuid, _user_id uuid, _comp date)
RETURNS text
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce(
    (SELECT mp.kind FROM finance_member_profiles mp
      WHERE mp.team_id = _team_id AND mp.user_id = _user_id
        AND mp.valid_from <= (date_trunc('month', _comp) + interval '1 month - 1 day')::date
        AND (mp.valid_to IS NULL OR mp.valid_to >= date_trunc('month', _comp)::date)
      ORDER BY mp.valid_from DESC LIMIT 1),
    (SELECT tm.member_kind FROM team_members tm WHERE tm.team_id = _team_id AND tm.user_id = _user_id)
  )
$function$;
REVOKE ALL ON FUNCTION public._finance_member_kind(uuid,uuid,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._finance_member_kind(uuid,uuid,date) TO service_role;

CREATE OR REPLACE FUNCTION public._finance_project_staffing(_team_id uuid, _comp date)
 RETURNS TABLE(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT date_trunc('month', _comp)::date c, (date_trunc('month', _comp) + interval '1 month - 1 day')::date e,
                    ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') ets),
  proj AS (SELECT p.id FROM projects p, m WHERE p.team_id = _team_id AND p.finance_enabled
             AND public._finance_project_start(p.id) < m.ets),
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

CREATE OR REPLACE FUNCTION public.get_project_hours_costs(_project_id uuid, _competence date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := (select auth.uid());
  _team uuid; _pb boolean; _detail boolean; _comp date := date_trunc('month', _competence)::date;
  _people jsonb; _unallocated jsonb; _audit jsonb; _summary jsonb; _expenses jsonb; _pending numeric; _actual numeric;
BEGIN
  SELECT team_id, coalesce(is_pro_bono, false) INTO _team, _pb FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT (public.can_read_finance_structure(_uid, _team)
          OR public.has_finance_permission(_uid, 'finance.view_project', _team, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  _detail := public.has_finance_permission(_uid, 'finance.view_employee_costs', _team, NULL);

  CREATE TEMP TABLE IF NOT EXISTS _phc (user_id uuid, demand_id uuid, hours numeric, raw_hours numeric, is_split boolean, is_running boolean, overlapped boolean, project_id uuid, status text) ON COMMIT DROP;
  TRUNCATE _phc;
  INSERT INTO _phc
  SELECT s.user_id, s.demand_id, s.hours, s.raw_hours, s.is_split, s.is_running, s.overlapped, a.project_id, coalesce(a.status, 'pending')
  FROM public._finance_time_slices(_team, _comp) s
  LEFT JOIN finance_demand_attributions a ON a.demand_id = s.demand_id AND a.competence = _comp;

  SELECT coalesce(sum(hours), 0) INTO _pending FROM _phc WHERE project_id IS NULL;
  SELECT round(coalesce(sum(hours), 0), 2) INTO _actual FROM _phc WHERE project_id = _project_id;

  WITH per AS (
    SELECT st.user_id, coalesce(st.productive_hours * st.share, 0) AS hours,
      CASE WHEN st.productive_hours > 0 AND st.monthly_cost > 0 THEN st.monthly_cost / st.productive_hours END AS hourly,
      st.share, st.pc, st.projs
    FROM (SELECT s.*, count(*) FILTER (WHERE s.share > 0) OVER (PARTITION BY s.user_id) pc,
            array_remove(array_agg(CASE WHEN s.share > 0 THEN s.project_id END) OVER (PARTITION BY s.user_id), NULL) projs
          FROM public._finance_project_staffing(_team, _comp) s) st WHERE st.project_id = _project_id
  ), roster AS (
    SELECT pm.user_id FROM project_members pm WHERE pm.project_id = _project_id
    UNION
    SELECT pe.user_id FROM project_member_exits pe
      WHERE pe.project_id = _project_id AND date_trunc('month', pe.left_on)::date >= _comp
  ), j AS (
    SELECT r.user_id, coalesce(per.hours, 0) AS hours, p.full_name,
      public._finance_member_kind(_team, r.user_id, _comp) AS kind,
      per.hourly, per.share, per.pc, per.projs,
      round(coalesce((SELECT sum(x.hours) FROM _phc x WHERE x.project_id = _project_id AND x.user_id = r.user_id), 0), 2) AS actual
    FROM roster r LEFT JOIN per ON per.user_id = r.user_id LEFT JOIN profiles p ON p.id = r.user_id
  ), unallocated AS (
    SELECT x.user_id, p.full_name, public._finance_member_kind(_team, x.user_id, _comp) AS kind,
      round(sum(x.hours), 2) AS actual
    FROM _phc x LEFT JOIN profiles p ON p.id = x.user_id
    WHERE x.project_id = _project_id AND NOT EXISTS (SELECT 1 FROM roster r WHERE r.user_id = x.user_id)
    GROUP BY x.user_id, p.full_name
  ), classified_actual AS (
    SELECT public._finance_member_kind(_team, x.user_id, _comp) AS kind, sum(x.hours) AS hours
    FROM _phc x WHERE x.project_id = _project_id GROUP BY 1
  )
  SELECT
    jsonb_build_object(
      'internal_hours', round(coalesce((SELECT sum(hours) FROM classified_actual WHERE kind = 'internal'), 0), 2),
      'client_external_hours', round(coalesce((SELECT sum(hours) FROM classified_actual WHERE kind = 'client_external'), 0), 2),
      'contractor_hours', round(coalesce((SELECT sum(hours) FROM classified_actual WHERE kind = 'contractor'), 0), 2),
      'unclassified_hours', round(coalesce((SELECT sum(hours) FROM classified_actual WHERE kind IS NULL), 0), 2),
      'personnel_cost', round(coalesce((SELECT sum(hours * hourly) FROM j WHERE kind = 'internal'), 0), 2),
      'missing_cost_people', (SELECT count(*) FROM j WHERE kind = 'internal' AND hourly IS NULL),
      'missing_cost_hours', coalesce((SELECT sum(hours) FROM j WHERE kind = 'internal' AND hourly IS NULL), 0),
      'missing_cost_actual_hours', coalesce((SELECT sum(actual) FROM j WHERE kind = 'internal' AND hourly IS NULL), 0),
      'people_count', (SELECT count(*) FROM j),
      'planned_hours', round(coalesce((SELECT sum(hours) FROM j WHERE kind = 'internal'), 0), 2),
      'actual_hours', _actual,
      'pending_hours', _pending),
    CASE WHEN _detail THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'user_id', user_id, 'name', coalesce(full_name, 'Sem nome'), 'kind', kind, 'hours', round(hours, 2),
      'actual_hours', actual, 'share', round(share, 6), 'projects_count', pc,
      'other_projects', coalesce((SELECT jsonb_agg(pp.name ORDER BY pp.name) FROM projects pp WHERE pp.id = ANY(projs) AND pp.id <> _project_id), '[]'::jsonb),
      'missing_cost', kind = 'internal' AND hourly IS NULL AND (hours > 0 OR actual > 0),
      'monthly_cost', CASE WHEN kind <> 'internal' OR hourly IS NULL OR coalesce(share, 0) = 0 THEN NULL ELSE round(hours * hourly / share, 2) END,
      'hourly_cost', CASE WHEN kind = 'internal' THEN round(hourly, 2) ELSE NULL END,
      'cost', CASE WHEN kind = 'internal' AND hourly IS NOT NULL THEN round(hours * hourly, 2) ELSE NULL END
    ) ORDER BY hours DESC, full_name) FROM j), '[]'::jsonb) ELSE NULL END,
    CASE WHEN _detail THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'user_id', user_id, 'name', coalesce(full_name, 'Sem nome'), 'kind', kind, 'actual_hours', actual
    ) ORDER BY full_name) FROM unallocated), '[]'::jsonb) ELSE NULL END
  INTO _summary, _people, _unallocated;

  SELECT jsonb_build_object(
    'overlap_entries', count(*) FILTER (WHERE overlapped),
    'overlap_hours_removed', round(coalesce(sum(raw_hours - hours) FILTER (WHERE overlapped), 0), 2),
    'split_entries', count(*) FILTER (WHERE is_split),
    'running_entries', count(*) FILTER (WHERE is_running))
  INTO _audit FROM _phc WHERE project_id = _project_id;

  WITH pb AS (
    SELECT board_id FROM project_boards WHERE project_id = _project_id
      AND valid_from <= (_comp + interval '1 month - 1 day')::date AND (valid_to IS NULL OR valid_to >= _comp)
  ), direct AS (
    SELECT coalesce(sum(amount), 0) v FROM finance_expenses WHERE team_id = _team AND competence = _comp AND board_id IN (SELECT board_id FROM pb)
  ), sh AS (
    SELECT public._finance_team_cost_share(_team, _comp) s
  ), tcs AS (
    SELECT t.k expense_type, CASE WHEN NOT _pb AND EXISTS (SELECT 1 FROM jsonb_array_elements(sh.s->'projects') x WHERE (x->>'id')::uuid = _project_id)
      THEN coalesce((SELECT (x->>t.k)::numeric FROM jsonb_array_elements(sh.s->'projects') x WHERE (x->>'id')::uuid = _project_id), 0) ELSE 0 END v
    FROM sh, (VALUES ('fixa'),('operacional'),('administrativa')) t(k) WHERE (sh.s->>'configured')::boolean
  ), shared AS (
    SELECT e.expense_type, sum(al.amount) v
    FROM public._finance_allocations(_team, _comp, _comp) al JOIN finance_expenses e ON e.id = al.expense_id
    WHERE al.board_id IN (SELECT board_id FROM pb) AND NOT _pb AND NOT EXISTS (SELECT 1 FROM tcs) GROUP BY e.expense_type
    UNION ALL SELECT expense_type, v FROM tcs
  ), unalloc AS (
    SELECT coalesce(sum(e.amount - coalesce((SELECT sum(al.amount) FROM public._finance_allocations(_team, _comp, _comp) al WHERE al.expense_id = e.id), 0)), 0) v
    FROM finance_expenses e WHERE e.team_id = _team AND e.competence = _comp AND e.board_id IS NULL AND NOT EXISTS (SELECT 1 FROM tcs)
  )
  SELECT jsonb_build_object(
    'direct', (SELECT v FROM direct),
    'fixa', coalesce((SELECT v FROM shared WHERE expense_type = 'fixa'), 0),
    'operacional', coalesce((SELECT v FROM shared WHERE expense_type = 'operacional'), 0),
    'administrativa', coalesce((SELECT v FROM shared WHERE expense_type = 'administrativa'), 0),
    'team_unallocated', round((SELECT v FROM unalloc), 2))
  INTO _expenses;

  RETURN jsonb_build_object('competence', _comp, 'can_see_people', _detail, 'summary', _summary,
    'people', _people, 'unallocated_people', _unallocated, 'audit', _audit, 'expenses', _expenses);
END $function$;

CREATE OR REPLACE FUNCTION public.finance_people_gaps(_team_id uuid, _competence date)
 RETURNS TABLE(user_id uuid, name text, hours numeric, missing_kind boolean, missing_cost boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _comp date := date_trunc('month', _competence)::date;
BEGIN
  IF NOT (public.has_finance_permission(_uid, 'finance.view_employee_costs', _team_id, NULL)
       OR public.has_finance_permission(_uid, 'finance.manage_settings', _team_id, NULL)
       OR public.can_manage_finance_access(_uid, _team_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  RETURN QUERY
  WITH s AS (SELECT sl.user_id u, sum(sl.hours) h FROM _finance_time_slices(_team_id, _comp) sl GROUP BY sl.user_id),
  f AS (
    SELECT s.u, s.h, public._finance_member_kind(_team_id, s.u, _comp) AS effective_kind,
      NOT EXISTS (SELECT 1 FROM public._finance_member_cost(_team_id, s.u, _comp) x WHERE x.monthly_cost IS NOT NULL) mc
    FROM s WHERE s.h > 0
  )
  SELECT f.u, coalesce(p.full_name, 'Sem nome'), round(f.h, 2), f.effective_kind IS NULL, f.mc
  FROM f LEFT JOIN profiles p ON p.id = f.u
  WHERE (f.effective_kind IS NULL OR f.mc) AND coalesce(f.effective_kind, '') <> 'client_external'
  ORDER BY f.h DESC;
END $function$;