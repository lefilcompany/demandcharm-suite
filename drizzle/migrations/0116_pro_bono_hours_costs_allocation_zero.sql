DO $migration$
DECLARE s text;
BEGIN
  SELECT pg_get_functiondef('public.get_project_hours_costs(uuid,date)'::regprocedure) INTO s;
  IF position('_team uuid; _detail boolean;' in s) = 0
     OR position('SELECT team_id INTO _team FROM projects WHERE id = _project_id;' in s) = 0
     OR position('CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(sh.s->''projects'') x WHERE (x->>''id'')::uuid = _project_id)' in s) = 0
     OR position('WHERE al.board_id IN (SELECT board_id FROM pb) AND NOT EXISTS (SELECT 1 FROM tcs) GROUP BY e.expense_type' in s) = 0 THEN
    RAISE EXCEPTION 'UNEXPECTED_PROJECT_HOURS_COSTS_READER';
  END IF;
  s := replace(s, '_team uuid; _detail boolean;', '_team uuid; _pb boolean; _detail boolean;');
  s := replace(s, 'SELECT team_id INTO _team FROM projects WHERE id = _project_id;', 'SELECT team_id, coalesce(is_pro_bono, false) INTO _team, _pb FROM projects WHERE id = _project_id;');
  s := replace(s, 'CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(sh.s->''projects'') x WHERE (x->>''id'')::uuid = _project_id)', 'CASE WHEN NOT _pb AND EXISTS (SELECT 1 FROM jsonb_array_elements(sh.s->''projects'') x WHERE (x->>''id'')::uuid = _project_id)');
  s := replace(s, 'WHERE al.board_id IN (SELECT board_id FROM pb) AND NOT EXISTS (SELECT 1 FROM tcs) GROUP BY e.expense_type', 'WHERE al.board_id IN (SELECT board_id FROM pb) AND NOT _pb AND NOT EXISTS (SELECT 1 FROM tcs) GROUP BY e.expense_type');
  EXECUTE s;
END $migration$;