CREATE OR REPLACE FUNCTION public.get_project_board_demands(_project_id uuid, _board_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _can boolean; _board_name text;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  _can := public.can_link_project_board(_uid, _project_id);
  IF NOT (_can OR public.can_view_project(_uid, _project_id)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT b.name INTO _board_name FROM boards b WHERE b.id = _board_id AND b.team_id = _team;
  IF _board_name IS NULL THEN RAISE EXCEPTION 'INVALID_BOARD'; END IF;
  IF NOT EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = _project_id AND pb.board_id = _board_id) THEN RAISE EXCEPTION 'BOARD_NOT_LINKED'; END IF;

  RETURN jsonb_build_object(
    'can_manage', _can,
    'board', jsonb_build_object('id', _board_id, 'name', _board_name),
    'projects', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'can_manage', public.can_link_project_board(_uid, p.id)) ORDER BY p.name)
      FROM projects p WHERE p.team_id = _team
        AND EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = p.id AND pb.board_id = _board_id)), '[]'::jsonb),
    'demands', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', d.id, 'number', d.board_sequence_number, 'title', d.title, 'created_at', d.created_at,
        'service', s.name, 'stage', st.name, 'parent_id', d.parent_demand_id,
        'hours', COALESCE(h.hours, 0),
        'project_ids', COALESCE((SELECT jsonb_agg(pd.project_id ORDER BY pd.project_id) FROM project_demands pd
            WHERE pd.demand_id = d.id
              AND EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = pd.project_id AND pb.board_id = _board_id)), '[]'::jsonb)
      ) ORDER BY d.created_at DESC, d.id)
      FROM demands d
      LEFT JOIN services s ON s.id = d.service_id
      LEFT JOIN demand_statuses st ON st.id = d.status_id
      LEFT JOIN LATERAL (
        SELECT round(sum(extract(epoch FROM (least(coalesce(te.ended_at, now()), now()) - te.started_at)) / 3600.0)::numeric, 2) AS hours
        FROM demand_time_entries te WHERE te.demand_id = d.id AND te.started_at <= now()) h ON true
      WHERE d.board_id = _board_id AND NOT COALESCE(d.archived, false)), '[]'::jsonb));
END $function$;

CREATE OR REPLACE FUNCTION public.move_board_demands_to_project(_demand_ids uuid[], _project_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _board uuid; _boards int; _ids uuid[]; _siblings uuid[];
  _src uuid; _before jsonb; _inserted int := 0; _removed int := 0;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'INVALID_PROJECT'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _demand_ids IS NULL OR cardinality(_demand_ids) = 0 THEN RAISE EXCEPTION 'NO_DEMANDS'; END IF;

  -- subdemandas acompanham a demanda principal
  SELECT array_agg(DISTINCT d.id), count(DISTINCT d.board_id), min(d.board_id::text)::uuid INTO _ids, _boards, _board
  FROM demands d JOIN boards b ON b.id = d.board_id AND b.team_id = _team
  WHERE d.id = ANY(_demand_ids) OR d.parent_demand_id = ANY(_demand_ids);
  IF _ids IS NULL OR NOT (_demand_ids <@ _ids) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF _boards <> 1 THEN RAISE EXCEPTION 'MIXED_BOARDS'; END IF;
  IF NOT EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = _project_id AND pb.board_id = _board) THEN RAISE EXCEPTION 'BOARD_NOT_LINKED'; END IF;

  -- só os outros projetos que compartilham este quadro perdem a demanda
  SELECT COALESCE(array_agg(DISTINCT pb.project_id), '{}'::uuid[]) INTO _siblings
  FROM project_boards pb WHERE pb.board_id = _board AND pb.project_id <> _project_id;

  FOR _src IN SELECT DISTINCT pd.project_id FROM project_demands pd WHERE pd.demand_id = ANY(_ids) AND pd.project_id = ANY(_siblings) LOOP
    IF NOT public.can_link_project_board(_uid, _src) THEN RAISE EXCEPTION 'FORBIDDEN_SOURCE'; END IF;
  END LOOP;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('demand_id', x.id, 'projects', x.projects)), '[]'::jsonb) INTO _before
  FROM (SELECT i.id, COALESCE((SELECT jsonb_agg(pd.project_id ORDER BY pd.project_id) FROM project_demands pd
          WHERE pd.demand_id = i.id AND (pd.project_id = _project_id OR pd.project_id = ANY(_siblings))), '[]'::jsonb) AS projects
        FROM unnest(_ids) AS i(id)) x
  WHERE x.projects <> jsonb_build_array(_project_id);

  WITH ins AS (
    INSERT INTO project_demands (project_id, demand_id)
    SELECT _project_id, i.id FROM unnest(_ids) AS i(id)
    ON CONFLICT (project_id, demand_id) DO NOTHING RETURNING 1)
  SELECT count(*) INTO _inserted FROM ins;

  WITH del AS (
    DELETE FROM project_demands pd WHERE pd.demand_id = ANY(_ids) AND pd.project_id = ANY(_siblings) RETURNING 1)
  SELECT count(*) INTO _removed FROM del;

  -- escolhas manuais antigas de mês aberto seguem a demanda; meses fechados não mudam
  UPDATE finance_demand_attributions a
     SET project_id = _project_id, decided_by = _uid, updated_at = now()
   WHERE a.demand_id = ANY(_ids) AND a.status = 'manual' AND a.project_id = ANY(_siblings)
     AND NOT EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = a.team_id AND fp.competence = a.competence AND fp.closed_at IS NOT NULL);

  IF _inserted > 0 OR _removed > 0 THEN
    INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, _uid, 'move_demands', 'project_demands', _project_id,
            jsonb_build_object('board_id', _board, 'demands', _before),
            jsonb_build_object('project_id', _project_id, 'added', _inserted, 'removed_from_other_projects', _removed));
  END IF;

  RETURN jsonb_build_object('demands', cardinality(_ids), 'changed', jsonb_array_length(_before),
    'already', cardinality(_ids) - jsonb_array_length(_before), 'added', _inserted, 'removed', _removed);
END $function$;

REVOKE EXECUTE ON FUNCTION public.get_project_board_demands(uuid, uuid), public.move_board_demands_to_project(uuid[], uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.get_project_board_demands(uuid, uuid), public.move_board_demands_to_project(uuid[], uuid) TO authenticated, service_role;