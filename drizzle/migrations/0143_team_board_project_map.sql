CREATE OR REPLACE FUNCTION public.get_team_board_project_map(_team_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _wide boolean; _from date; _out jsonb;
BEGIN
  _wide := public.can_read_finance_structure(_uid, _team_id)
        OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)
        OR public.is_team_admin(_uid, _team_id);
  IF NOT (_wide OR EXISTS (SELECT 1 FROM projects p WHERE p.team_id = _team_id AND public.can_link_project_board(_uid, p.id))) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT coalesce(public._sp_month(min(te.started_at)), public._sp_month(now())) INTO _from
  FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id JOIN boards b ON b.id = d.board_id
  WHERE b.team_id = _team_id AND te.started_at >= timestamptz '2020-01-01 00:00:00-03' AND te.started_at <= now();

  WITH h AS MATERIALIZED (
    SELECT x.board_id, x.project_id, sum(x.hours) AS hrs
    FROM public._finance_project_hours(_team_id, _from, public._sp_month(now())) x GROUP BY 1, 2
  ), vp AS MATERIALIZED (
    SELECT p.id, p.name, coalesce(p.status, 'active') AS status, p.finance_enabled, p.client_id,
           public.can_link_project_board(_uid, p.id) AS can_manage
    FROM projects p WHERE p.team_id = _team_id
      AND (_wide OR public.can_link_project_board(_uid, p.id) OR public.can_view_project(_uid, p.id))
  ), bs AS MATERIALIZED (
    SELECT b.id, b.name,
      (SELECT count(*) FROM demands d WHERE d.board_id = b.id AND NOT coalesce(d.archived, false)) AS demands,
      (SELECT count(*) FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id WHERE d.board_id = b.id) AS entries,
      (SELECT min(te.started_at) FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id
        WHERE d.board_id = b.id AND te.started_at >= timestamptz '2020-01-01 00:00:00-03' AND te.started_at <= now()) AS first_entry,
      (SELECT max(te.started_at) FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id
        WHERE d.board_id = b.id AND te.started_at <= now()) AS last_entry,
      round(coalesce((SELECT sum(h.hrs) FROM h WHERE h.board_id = b.id), 0), 2) AS hours,
      round(coalesce((SELECT sum(h.hrs) FROM h WHERE h.board_id = b.id AND h.project_id IS NULL), 0), 2) AS pending_hours,
      (SELECT count(DISTINCT pb.project_id) FROM project_boards pb WHERE pb.board_id = b.id) AS links
    FROM boards b WHERE b.team_id = _team_id
  )
  SELECT jsonb_build_object(
    'boards', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', bs.id, 'name', bs.name, 'demands', bs.demands, 'entries', bs.entries, 'first_entry', bs.first_entry, 'last_entry', bs.last_entry,
        'hours', bs.hours, 'pending_hours', bs.pending_hours,
        'undistributed_demands', CASE WHEN bs.links > 1 THEN (SELECT count(*) FROM demands d
            WHERE d.board_id = bs.id AND NOT coalesce(d.archived, false)
              AND (SELECT count(*) FROM project_demands pd JOIN project_boards pb ON pb.project_id = pd.project_id AND pb.board_id = bs.id
                   WHERE pd.demand_id = d.id) <> 1) ELSE 0 END,
        'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name)
            FROM project_boards pb JOIN projects p ON p.id = pb.project_id WHERE pb.board_id = bs.id), '[]'::jsonb)
      ) ORDER BY bs.name) FROM bs), '[]'::jsonb),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', vp.id, 'name', vp.name, 'status', vp.status, 'finance_enabled', vp.finance_enabled, 'can_manage', vp.can_manage,
        'client', (SELECT c.name FROM finance_clients c WHERE c.id = vp.client_id),
        'added_demands', (SELECT count(*) FROM project_demands pd WHERE pd.project_id = vp.id),
        'hours', round(coalesce((SELECT sum(h.hrs) FROM h WHERE h.project_id = vp.id), 0), 2),
        'boards', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name)
            FROM project_boards pb JOIN boards b ON b.id = pb.board_id WHERE pb.project_id = vp.id), '[]'::jsonb)
      ) ORDER BY vp.name) FROM vp), '[]'::jsonb),
    'hours', jsonb_build_object(
      'registered', round(coalesce((SELECT sum(h.hrs) FROM h), 0), 2),
      'in_projects', round(coalesce((SELECT sum(h.hrs) FROM h WHERE h.project_id IS NOT NULL), 0), 2),
      'pending', round(coalesce((SELECT sum(h.hrs) FROM h JOIN bs ON bs.id = h.board_id WHERE h.project_id IS NULL AND bs.links > 0), 0), 2),
      'unlinked', round(coalesce((SELECT sum(h.hrs) FROM h JOIN bs ON bs.id = h.board_id WHERE h.project_id IS NULL AND bs.links = 0), 0), 2))
  ) INTO _out;
  RETURN _out;
END $function$;

REVOKE ALL ON FUNCTION public.get_team_board_project_map(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_team_board_project_map(uuid) TO authenticated, service_role;