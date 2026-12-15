CREATE TABLE public.project_member_exits (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  left_on date NOT NULL,
  was_exclusive boolean NOT NULL DEFAULT false,
  exclusive_from date,
  reason text,
  removed_by uuid,
  removed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX idx_project_member_exits_team ON public.project_member_exits (team_id);
CREATE INDEX idx_project_member_exits_user ON public.project_member_exits (user_id);
GRANT SELECT ON public.project_member_exits TO authenticated;
GRANT ALL ON public.project_member_exits TO service_role;
ALTER TABLE public.project_member_exits ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Finance readers and project managers view exits" ON public.project_member_exits
  FOR SELECT TO authenticated
  USING (public.can_read_finance_structure((select auth.uid()), team_id)
      OR public.can_manage_project((select auth.uid()), project_id));

CREATE OR REPLACE FUNCTION public.finance_remove_project_member(_project_id uuid, _user_id uuid, _left_on date DEFAULT NULL, _reason text DEFAULT NULL)
 RETURNS date
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _status text; _created date; _today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  _left date; _ex boolean; _exf date;
BEGIN
  SELECT team_id, status, (created_at AT TIME ZONE 'America/Sao_Paulo')::date INTO _team, _status, _created FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_manage_project(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _status IS DISTINCT FROM 'inactive' THEN RAISE EXCEPTION 'PROJECT_ACTIVE'; END IF;
  SELECT is_exclusive, exclusive_from INTO _ex, _exf FROM project_members WHERE project_id = _project_id AND user_id = _user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_MEMBER'; END IF;
  _left := coalesce(_left_on,
    (SELECT (h.effective_at AT TIME ZONE 'America/Sao_Paulo')::date FROM project_status_history h
       WHERE h.project_id = _project_id AND h.status = 'inactive' ORDER BY h.effective_at DESC LIMIT 1),
    _today);
  IF _left > _today OR _left < _created THEN RAISE EXCEPTION 'INVALID_DATE'; END IF;
  INSERT INTO project_member_exits (project_id, user_id, team_id, left_on, was_exclusive, exclusive_from, reason, removed_by)
    VALUES (_project_id, _user_id, _team, _left, coalesce(_ex, false), _exf, nullif(btrim(_reason), ''), _uid)
    ON CONFLICT (project_id, user_id) DO UPDATE SET left_on = EXCLUDED.left_on, was_exclusive = EXCLUDED.was_exclusive,
      exclusive_from = EXCLUDED.exclusive_from, reason = EXCLUDED.reason, removed_by = EXCLUDED.removed_by, removed_at = now();
  DELETE FROM project_members WHERE project_id = _project_id AND user_id = _user_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, _uid, 'remove_project_member', 'projects', _project_id,
      jsonb_build_object('user_id', _user_id, 'is_exclusive', coalesce(_ex, false)),
      jsonb_build_object('user_id', _user_id, 'left_on', _left, 'reason', nullif(btrim(_reason), '')));
  RETURN _left;
END $function$;
REVOKE ALL ON FUNCTION public.finance_remove_project_member(uuid, uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_remove_project_member(uuid, uuid, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_project_staff(_project_id uuid, _performance_id uuid, _user_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_team uuid; v_pteam uuid; v_bad int;
BEGIN
  SELECT team_id INTO v_team FROM projects WHERE id = _project_id;
  IF v_team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_manage_project((select auth.uid()), _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT team_id INTO v_pteam FROM team_performances WHERE id = _performance_id;
  IF v_pteam IS DISTINCT FROM v_team THEN RAISE EXCEPTION 'PERFORMANCE_REQUIRED'; END IF;
  IF coalesce(array_length(_user_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'PROJECT_MEMBERS_REQUIRED'; END IF;
  SELECT count(*) INTO v_bad FROM unnest(_user_ids) u(uid)
    WHERE NOT EXISTS (SELECT 1 FROM team_performance_members pm JOIN team_members tm ON tm.id = pm.team_member_id
      WHERE pm.performance_id = _performance_id AND tm.user_id = u.uid AND tm.team_id = v_team);
  IF v_bad > 0 THEN RAISE EXCEPTION 'MEMBER_NOT_IN_PERFORMANCE'; END IF;
  UPDATE projects SET performance_id = _performance_id WHERE id = _project_id;
  DELETE FROM project_members WHERE project_id = _project_id AND NOT (user_id = ANY(_user_ids));
  INSERT INTO project_members(project_id, user_id, team_id, added_by)
    SELECT _project_id, u, v_team, auth.uid() FROM unnest(_user_ids) u ON CONFLICT DO NOTHING;
  -- Quem volta ao projeto deixa de ter saída registrada.
  DELETE FROM project_member_exits WHERE project_id = _project_id AND user_id = ANY(_user_ids);
END $function$;

CREATE OR REPLACE FUNCTION public._finance_project_staffing(_team_id uuid, _comp date)
 RETURNS TABLE(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT date_trunc('month', _comp)::date c, (date_trunc('month', _comp) + interval '1 month - 1 day')::date e,
                    ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') ets),
  proj AS (SELECT p.id, (EXISTS (SELECT 1 FROM project_members x WHERE x.project_id = p.id)
                      OR EXISTS (SELECT 1 FROM project_member_exits x WHERE x.project_id = p.id)) staffed
           FROM projects p, m WHERE p.team_id = _team_id AND p.finance_enabled AND p.created_at < m.ets),
  raw AS (
    SELECT pr.id project_id, pm.user_id FROM proj pr JOIN project_members pm ON pm.project_id = pr.id WHERE pr.staffed
    UNION
    -- Quem saiu de um projeto encerrado conta até o mês da saída.
    SELECT pr.id, pe.user_id FROM proj pr CROSS JOIN m
    JOIN project_member_exits pe ON pe.project_id = pr.id AND date_trunc('month', pe.left_on)::date >= m.c
    UNION
    SELECT pr.id, bm.user_id
    FROM proj pr CROSS JOIN m
    JOIN project_boards pb ON pb.project_id = pr.id AND pb.valid_from <= m.e AND (pb.valid_to IS NULL OR pb.valid_to >= m.c)
    JOIN board_members bm ON bm.board_id = pb.board_id AND bm.role <> 'requester' AND bm.joined_at < m.ets
    WHERE NOT pr.staffed
  ),
  mem AS (
    SELECT DISTINCT raw.project_id, raw.user_id FROM raw CROSS JOIN m
    JOIN team_members tm ON tm.team_id = _team_id AND tm.user_id = raw.user_id AND tm.member_kind = 'internal' AND tm.role <> 'requester'
    WHERE NOT EXISTS (SELECT 1 FROM finance_member_profiles mp WHERE mp.team_id = _team_id AND mp.user_id = raw.user_id
      AND mp.kind <> 'internal' AND mp.valid_from <= m.e AND (mp.valid_to IS NULL OR mp.valid_to >= m.c))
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

CREATE OR REPLACE FUNCTION public.get_finance_people(_team_id uuid, _from date, _to date)
 RETURNS TABLE(user_id uuid, full_name text, competence date, monthly_cost numeric, productive_hours numeric, board_id uuid, board_name text, hours numeric, cost numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT auth.uid() uid),
  detail AS (SELECT public.has_finance_permission(me.uid, 'finance.view_employee_costs', _team_id) ok,
                    public.has_finance_permission(me.uid, 'finance.view_cost_details', _team_id) agg FROM me),
  months AS (SELECT generate_series(date_trunc('month', _from)::date, date_trunc('month', _to)::date, interval '1 month')::date AS m),
  bs AS (SELECT b.id, b.name FROM public.boards b, me WHERE b.team_id = _team_id AND public.can_view_finance_board(me.uid, _team_id, b.id)),
  -- Externos do cliente ficam fora do financeiro.
  ext AS (SELECT tm.user_id FROM public.team_members tm WHERE tm.team_id = _team_id AND tm.member_kind = 'client_external'),
  hrs AS (
    SELECT t.user_id, d.board_id, public._sp_month(t.started_at) m, sum(COALESCE(t.duration_seconds,0))/3600.0 h
    FROM public.demand_time_entries t JOIN public.demands d ON d.id = t.demand_id
    WHERE d.board_id IN (SELECT id FROM bs) AND t.started_at >= public._sp_month_start(_from) AND t.started_at < public._sp_month_start((date_trunc('month', _to) + interval '1 month')::date)
      AND NOT EXISTS (SELECT 1 FROM ext WHERE ext.user_id = t.user_id)
    GROUP BY 1,2,3
  ),
  priced AS (
    SELECT h.*, mc.monthly_cost, mc.productive_hours,
      CASE WHEN mc.productive_hours > 0 THEN h.h * mc.monthly_cost / mc.productive_hours END cost
    FROM hrs h LEFT JOIN LATERAL public._finance_member_cost(_team_id, h.user_id, h.m) mc ON true
  )
  SELECT p.user_id, pr.full_name, p.m, p.monthly_cost, p.productive_hours, p.board_id, bs.name, p.h, p.cost
  FROM priced p JOIN bs ON bs.id = p.board_id LEFT JOIN public.profiles pr ON pr.id = p.user_id, detail WHERE detail.ok
  UNION ALL
  SELECT c.user_id, pr.full_name, c.competence, c.monthly_cost, c.productive_hours, NULL, NULL, 0, NULL
  FROM public.finance_employee_costs c JOIN months ON months.m = c.competence LEFT JOIN public.profiles pr ON pr.id = c.user_id, detail
  WHERE detail.ok AND c.team_id = _team_id AND NOT EXISTS (SELECT 1 FROM hrs WHERE hrs.user_id = c.user_id AND hrs.m = c.competence)
    AND NOT EXISTS (SELECT 1 FROM ext WHERE ext.user_id = c.user_id)
  UNION ALL
  SELECT NULL, NULL, p.m, NULL, NULL, p.board_id, bs.name, sum(p.h),
    CASE WHEN count(DISTINCT p.user_id) >= 2 THEN sum(COALESCE(p.cost,0)) END
  FROM priced p JOIN bs ON bs.id = p.board_id, detail WHERE NOT detail.ok AND detail.agg GROUP BY p.m, p.board_id, bs.name
$function$;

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
    SELECT s.u, s.h,
      NOT EXISTS (SELECT 1 FROM finance_member_profiles mp WHERE mp.team_id = _team_id AND mp.user_id = s.u
        AND mp.valid_from <= (_comp + interval '1 month - 1 day')::date AND (mp.valid_to IS NULL OR mp.valid_to >= _comp)) mk,
      NOT EXISTS (SELECT 1 FROM public._finance_member_cost(_team_id, s.u, _comp) x WHERE x.monthly_cost IS NOT NULL) mc
    FROM s WHERE s.h > 0
      -- Externos do cliente ficam fora do financeiro.
      AND NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = _team_id AND tm.user_id = s.u AND tm.member_kind = 'client_external')
  )
  SELECT f.u, coalesce(p.full_name, 'Sem nome'), round(f.h, 2), f.mk, f.mc
  FROM f LEFT JOIN profiles p ON p.id = f.u WHERE f.mk OR f.mc ORDER BY f.h DESC;
END $function$;