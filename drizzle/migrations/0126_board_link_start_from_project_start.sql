CREATE OR REPLACE FUNCTION public.link_project_board(_project_id uuid, _board_id uuid, _valid_from date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _from date := date_trunc('month', COALESCE(_valid_from, now()::date))::date; _id uuid;
  _row project_boards%ROWTYPE;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM boards WHERE id = _board_id AND team_id = _team) THEN RAISE EXCEPTION 'INVALID_BOARD'; END IF;
  IF EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = _team AND fp.competence >= _from AND fp.closed_at IS NOT NULL) THEN RAISE EXCEPTION 'PERIOD_CLOSED'; END IF;

  -- Vínculo do mesmo quadro que alcança o período pedido: ajusta-o em vez de recusar
  -- (antecipa o início e reabre um vínculo encerrado).
  SELECT * INTO _row FROM project_boards pb
  WHERE pb.project_id = _project_id AND pb.board_id = _board_id AND (pb.valid_to IS NULL OR pb.valid_to >= _from)
  ORDER BY pb.valid_from LIMIT 1;
  IF _row.id IS NOT NULL THEN
    IF _row.valid_to IS NULL AND _row.valid_from <= _from THEN RAISE EXCEPTION 'ALREADY_LINKED'; END IF;
    DELETE FROM project_boards pb
    WHERE pb.project_id = _project_id AND pb.board_id = _board_id AND pb.id <> _row.id
      AND (pb.valid_to IS NULL OR pb.valid_to >= _from);
    UPDATE project_boards SET valid_from = least(valid_from, _from), valid_to = NULL WHERE id = _row.id;
    RETURN _row.id;
  END IF;

  INSERT INTO project_boards (project_id, board_id, team_id, valid_from, created_by)
  VALUES (_project_id, _board_id, _team, _from, _uid) RETURNING id INTO _id;
  RETURN _id;
END $function$;

CREATE OR REPLACE FUNCTION public.get_project_board_links(_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _p projects%ROWTYPE; _can boolean; _closed date; _start date;
BEGIN
  SELECT * INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  _can := public.can_link_project_board(_uid, _project_id);
  IF NOT (_can OR public.can_view_project(_uid, _project_id)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = _p.team_id AND closed_at IS NOT NULL;
  -- Mesmo início usado no custo e no rateio: contrato retroativo conta desde o primeiro contrato.
  _start := public._sp_month(public._finance_project_start(_project_id));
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