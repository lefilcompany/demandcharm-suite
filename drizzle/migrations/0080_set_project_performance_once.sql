CREATE OR REPLACE FUNCTION public.set_project_performance_once(_project_id uuid, _performance_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _cur uuid;
BEGIN
  SELECT team_id, performance_id INTO _team, _cur FROM projects WHERE id = _project_id FOR UPDATE;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.has_module_permission(_uid, _team, 'projects.edit', _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _cur IS NOT NULL THEN RAISE EXCEPTION 'PERFORMANCE_ALREADY_SET'; END IF;
  IF NOT EXISTS (SELECT 1 FROM team_performances WHERE id = _performance_id AND team_id = _team) THEN RAISE EXCEPTION 'INVALID_PERFORMANCE'; END IF;
  UPDATE projects SET performance_id = _performance_id, updated_at = now() WHERE id = _project_id;
  INSERT INTO finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, _uid, 'set_legacy_performance', 'project', _project_id, jsonb_build_object('performance_id', null), jsonb_build_object('performance_id', _performance_id));
END $$;
REVOKE ALL ON FUNCTION public.set_project_performance_once(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_performance_once(uuid, uuid) TO authenticated;