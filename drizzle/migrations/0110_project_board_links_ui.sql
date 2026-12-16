CREATE OR REPLACE FUNCTION public.can_link_project_board(_user_id uuid, _project_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT _user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.projects p WHERE p.id = _project_id AND (
      public.is_team_admin_strict(_user_id, p.team_id)
      OR public.has_finance_permission(_user_id, 'finance.manage_settings', p.team_id, NULL)
      OR public.has_module_permission(_user_id, p.team_id, 'projects.edit', p.id)));
$function$;
REVOKE EXECUTE ON FUNCTION public.can_link_project_board(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_link_project_board(uuid, uuid) TO authenticated, service_role;

-- Recalcula o destino das horas em todos os meses em aberto (demandas arquivadas com horas incluídas).
CREATE OR REPLACE FUNCTION public.trg_project_board_reattribute()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _d record; _board uuid := COALESCE(NEW.board_id, OLD.board_id);
BEGIN
  FOR _d IN SELECT d.id FROM public.demands d WHERE d.board_id = _board
            AND (COALESCE(d.archived, false) = false OR EXISTS (SELECT 1 FROM public.demand_time_entries te WHERE te.demand_id = d.id)) LOOP
    PERFORM public.finance_reattribute_demand_all_months(_d.id);
  END LOOP;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.link_project_board(_project_id uuid, _board_id uuid, _valid_from date)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _from date := date_trunc('month', COALESCE(_valid_from, now()::date))::date; _id uuid;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM boards WHERE id = _board_id AND team_id = _team) THEN RAISE EXCEPTION 'INVALID_BOARD'; END IF;
  IF EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = _team AND fp.competence = _from AND fp.closed_at IS NOT NULL) THEN RAISE EXCEPTION 'PERIOD_CLOSED'; END IF;
  IF EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = _project_id AND pb.board_id = _board_id
             AND (pb.valid_to IS NULL OR pb.valid_to >= _from)) THEN RAISE EXCEPTION 'ALREADY_LINKED'; END IF;
  INSERT INTO project_boards (project_id, board_id, team_id, valid_from, created_by)
  VALUES (_project_id, _board_id, _team, _from, _uid) RETURNING id INTO _id;
  RETURN _id;
END $function$;

CREATE OR REPLACE FUNCTION public.unlink_project_board(_project_id uuid, _board_id uuid, _valid_to date)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _row project_boards%ROWTYPE;
  _to date := COALESCE(_valid_to, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = _project_id) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT * INTO _row FROM project_boards WHERE project_id = _project_id AND board_id = _board_id AND valid_to IS NULL ORDER BY valid_from DESC LIMIT 1;
  IF _row.id IS NULL THEN RAISE EXCEPTION 'NOT_LINKED'; END IF;
  IF _to < _row.valid_from OR _to > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN RAISE EXCEPTION 'INVALID_DATE'; END IF;
  UPDATE project_boards SET valid_to = _to WHERE id = _row.id;
END $function$;

CREATE OR REPLACE FUNCTION public.get_project_board_links(_project_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _p projects%ROWTYPE; _can boolean; _closed date; _start date;
BEGIN
  SELECT * INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  _can := public.can_link_project_board(_uid, _project_id);
  IF NOT (_can OR public.can_view_project(_uid, _project_id)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = _p.team_id AND closed_at IS NOT NULL;
  _start := date_trunc('month', COALESCE(_p.validity_start, _p.created_at::date))::date;
  RETURN jsonb_build_object(
    'can_manage', _can,
    'finance_enabled', _p.finance_enabled,
    'has_staff', EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = _project_id),
    'project_start', _start,
    'last_closed', _closed,
    'links', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', pb.id, 'board_id', pb.board_id, 'board_name', b.name, 'valid_from', pb.valid_from, 'valid_to', pb.valid_to,
        'other_projects', COALESCE((SELECT jsonb_agg(op.name ORDER BY op.name) FROM project_boards o JOIN projects op ON op.id = o.project_id
            WHERE o.board_id = pb.board_id AND o.project_id <> _project_id
              AND (o.valid_to IS NULL OR o.valid_to >= (now() AT TIME ZONE 'America/Sao_Paulo')::date)), '[]'::jsonb)
      ) ORDER BY (pb.valid_to IS NOT NULL), b.name, pb.valid_from DESC)
      FROM project_boards pb JOIN boards b ON b.id = pb.board_id WHERE pb.project_id = _project_id), '[]'::jsonb),
    'boards', CASE WHEN _can THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name)
      FROM boards b WHERE b.team_id = _p.team_id), '[]'::jsonb) ELSE '[]'::jsonb END);
END $function$;

-- Demandas com horas no mês, em quadros deste projeto, ainda sem destino.
CREATE OR REPLACE FUNCTION public.get_project_pending_hours(_project_id uuid, _competence date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _comp date := date_trunc('month', _competence)::date;
  _end date := (date_trunc('month', _competence) + interval '1 month - 1 day')::date; _can boolean;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  _can := public.can_link_project_board(_uid, _project_id);
  IF NOT (_can OR public.can_view_project(_uid, _project_id)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  RETURN jsonb_build_object(
    'can_manage', _can,
    'closed', EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = _team AND fp.competence = _comp AND fp.closed_at IS NOT NULL),
    'demands', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'demand_id', x.demand_id, 'title', x.title, 'board_id', x.board_id, 'board_name', x.board_name, 'hours', x.hours,
        'reason', CASE WHEN jsonb_array_length(x.candidates) > 1 THEN 'MULTIPLE_PROJECTS' ELSE 'NO_PROJECT' END,
        'candidates', x.candidates) ORDER BY x.board_name, x.hours DESC)
      FROM (
        SELECT d.id AS demand_id, d.title, d.board_id, b.name AS board_name, round(sum(s.hours), 2) AS hours,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name)
             FROM (SELECT DISTINCT pp.id, pp.name FROM project_boards o JOIN projects pp ON pp.id = o.project_id AND pp.finance_enabled
                   WHERE o.board_id = d.board_id AND o.valid_from <= _end AND (o.valid_to IS NULL OR o.valid_to >= _comp)) p), '[]'::jsonb) AS candidates
        FROM public._finance_time_slices(_team, _comp) s
        JOIN demands d ON d.id = s.demand_id
        JOIN boards b ON b.id = d.board_id
        LEFT JOIN finance_demand_attributions a ON a.demand_id = d.id AND a.competence = _comp
        WHERE a.project_id IS NULL
          AND EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = _project_id AND pb.board_id = d.board_id
                      AND pb.valid_from <= _end AND (pb.valid_to IS NULL OR pb.valid_to >= _comp))
        GROUP BY d.id, d.title, d.board_id, b.name
        HAVING sum(s.hours) > 0
      ) x), '[]'::jsonb));
END $function$;

CREATE OR REPLACE FUNCTION public.assign_demand_project(_demand_id uuid, _competence date, _project_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _board uuid; _comp date := date_trunc('month', _competence)::date;
  _end date := (date_trunc('month', _competence) + interval '1 month - 1 day')::date;
BEGIN
  SELECT b.team_id, d.board_id INTO _team, _board FROM demands d JOIN boards b ON b.id = d.board_id WHERE d.id = _demand_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = _project_id AND team_id = _team AND finance_enabled) THEN RAISE EXCEPTION 'INVALID_PROJECT'; END IF;
  IF NOT EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = _project_id AND pb.board_id = _board
                 AND pb.valid_from <= _end AND (pb.valid_to IS NULL OR pb.valid_to >= _comp)) THEN RAISE EXCEPTION 'BOARD_NOT_LINKED'; END IF;
  IF EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = _team AND fp.competence = _comp AND fp.closed_at IS NOT NULL) THEN RAISE EXCEPTION 'PERIOD_CLOSED'; END IF;
  INSERT INTO finance_demand_attributions (team_id, demand_id, competence, project_id, status, decided_by)
  VALUES (_team, _demand_id, _comp, _project_id, 'manual', _uid)
  ON CONFLICT (demand_id, competence) DO UPDATE SET project_id = EXCLUDED.project_id, status = 'manual', reason = NULL, decided_by = _uid, updated_at = now();
END $function$;

-- Mesmo destino para todas as demandas do quadro com horas no mês e ainda sem projeto.
CREATE OR REPLACE FUNCTION public.assign_board_pending_to_project(_board_id uuid, _competence date, _project_id uuid)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _team uuid; _comp date := date_trunc('month', _competence)::date; _d record; _n integer := 0;
BEGIN
  SELECT team_id INTO _team FROM boards WHERE id = _board_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board((select auth.uid()), _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  FOR _d IN
    SELECT DISTINCT s.demand_id FROM public._finance_time_slices(_team, _comp) s
    JOIN demands d ON d.id = s.demand_id AND d.board_id = _board_id
    LEFT JOIN finance_demand_attributions a ON a.demand_id = d.id AND a.competence = _comp
    WHERE a.project_id IS NULL AND s.hours > 0
  LOOP
    PERFORM public.assign_demand_project(_d.demand_id, _comp, _project_id);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $function$;

REVOKE EXECUTE ON FUNCTION public.link_project_board(uuid, uuid, date), public.unlink_project_board(uuid, uuid, date),
  public.get_project_board_links(uuid), public.get_project_pending_hours(uuid, date),
  public.assign_demand_project(uuid, date, uuid), public.assign_board_pending_to_project(uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_project_board(uuid, uuid, date), public.unlink_project_board(uuid, uuid, date),
  public.get_project_board_links(uuid), public.get_project_pending_hours(uuid, date),
  public.assign_demand_project(uuid, date, uuid), public.assign_board_pending_to_project(uuid, date, uuid) TO authenticated, service_role;