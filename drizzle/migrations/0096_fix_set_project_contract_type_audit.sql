CREATE OR REPLACE FUNCTION public.set_project_contract_type(_project_id uuid, _contract_type_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _team uuid; _old uuid;
BEGIN
  SELECT team_id, contract_type_id INTO _team, _old FROM projects WHERE id = _project_id;
  IF _team IS NULL OR NOT public.has_finance_permission((select auth.uid()), 'finance.manage_settings', _team, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _contract_type_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM finance_contract_types WHERE id = _contract_type_id AND team_id = _team) THEN RAISE EXCEPTION 'TEAM_MISMATCH'; END IF;
  UPDATE projects SET contract_type_id = _contract_type_id WHERE id = _project_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, (select auth.uid()), 'set_contract_type', 'projects', _project_id,
      jsonb_build_object('contract_type_id', _old), jsonb_build_object('contract_type_id', _contract_type_id));
END $$;