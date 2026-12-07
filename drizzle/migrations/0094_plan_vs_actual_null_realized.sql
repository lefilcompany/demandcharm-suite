CREATE OR REPLACE FUNCTION public.get_team_plan_vs_actual(_team_id uuid, _from date, _to date, _project_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE _uid uuid := (select auth.uid()); _now date := public._sp_month(now()); _out jsonb;
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _to < _from OR _to > _from + interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', p.id, 'competence', m.m,
      'is_future', m.m > _now,
      'gross_realized', CASE WHEN m.m > _now THEN NULL ELSE (SELECT round(sum(r.gross_amount), 2) FROM finance_revenues r
          WHERE r.team_id = _team_id AND r.status = 'realized' AND date_trunc('month', r.competence)::date = m.m
            AND (r.project_id = p.id OR (r.project_id IS NULL AND public._finance_legacy_project(r.board_id, m.m) = p.id))) END,
      'hours_realized', (SELECT round(sum(e.duration_seconds) / 3600.0, 2) FROM demand_time_entries e
          JOIN demands d ON d.id = e.demand_id
          WHERE public._sp_month(e.started_at) = m.m
            AND (EXISTS (SELECT 1 FROM project_demands pd WHERE pd.project_id = p.id AND pd.demand_id = d.id)
              OR EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = p.id AND pb.board_id = d.board_id))),
      'installments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'contract_id', r.contract_id, 'gross', r.gross_amount, 'status', r.status, 'description', r.description) ORDER BY r.gross_amount DESC), '[]'::jsonb)
          FROM finance_revenues r
          WHERE r.team_id = _team_id AND date_trunc('month', r.competence)::date = m.m
            AND (r.project_id = p.id OR (r.project_id IS NULL AND public._finance_legacy_project(r.board_id, m.m) = p.id)))
    ) ORDER BY p.name, m.m), '[]'::jsonb) INTO _out
  FROM projects p
  CROSS JOIN LATERAL (SELECT generate_series(date_trunc('month', _from), date_trunc('month', _to), interval '1 month')::date m) m
  WHERE p.team_id = _team_id AND p.finance_enabled AND (_project_id IS NULL OR p.id = _project_id);
  RETURN _out;
END $$;
REVOKE EXECUTE ON FUNCTION public.get_team_plan_vs_actual(uuid, date, date, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_team_plan_vs_actual(uuid, date, date, uuid) TO authenticated, service_role;