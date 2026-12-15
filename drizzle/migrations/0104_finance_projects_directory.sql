CREATE OR REPLACE FUNCTION public.get_team_projects_setup(_team_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _uid uuid := (select auth.uid());
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'project_id', p.id, 'name', p.name, 'color', p.color, 'status', COALESCE(p.status, 'active'),
      'finance_enabled', p.finance_enabled, 'is_pro_bono', COALESCE(p.is_pro_bono, false),
      'performance_name', (SELECT tp.name FROM team_performances tp WHERE tp.id = p.performance_id),
      'client_name', (SELECT c.name FROM finance_clients c WHERE c.id = p.client_id),
      'boards', (SELECT count(*) FROM project_boards pb WHERE pb.project_id = p.id),
      'staff', (SELECT count(*) FROM project_members pm WHERE pm.project_id = p.id),
      'has_revenue', r.contract_end IS NOT NULL,
      'contract_end', r.contract_end,
      'can_open', public.can_view_project(_uid, p.id)
    ) ORDER BY lower(p.name))
    FROM projects p
    LEFT JOIN LATERAL (
      SELECT max(CASE
        WHEN fr.contract_id IS NOT NULL AND fr.contract_start IS NOT NULL AND fr.contract_duration > 0 THEN
          CASE fr.contract_unit
            WHEN 'days' THEN fr.contract_start + (fr.contract_duration - 1)
            WHEN 'years' THEN (fr.contract_start + make_interval(years => fr.contract_duration) - interval '1 day')::date
            ELSE (fr.contract_start + make_interval(months => fr.contract_duration) - interval '1 day')::date
          END
        ELSE (date_trunc('month', fr.competence) + interval '1 month' - interval '1 day')::date
      END) AS contract_end
      FROM finance_revenues fr
      WHERE fr.project_id = p.id
         OR (fr.project_id IS NULL AND fr.board_id IN (SELECT pb.board_id FROM project_boards pb WHERE pb.project_id = p.id))
    ) r ON true
    WHERE p.team_id = _team_id
  ), '[]'::jsonb);
END $$;

REVOKE EXECUTE ON FUNCTION public.get_team_projects_setup(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_team_projects_setup(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_project_finance_enabled(_project_id uuid, _enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _team uuid; _old boolean; _uid uuid := (select auth.uid());
BEGIN
  SELECT team_id, finance_enabled INTO _team, _old FROM projects WHERE id = _project_id;
  IF _team IS NULL OR NOT public.has_finance_permission(_uid, 'finance.manage_settings', _team, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _enabled IS NULL THEN RAISE EXCEPTION 'INVALID_VALUE'; END IF;
  IF _old IS NOT DISTINCT FROM _enabled THEN RETURN; END IF;
  UPDATE projects SET finance_enabled = _enabled WHERE id = _project_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, _uid, 'set_finance_enabled', 'projects', _project_id,
      jsonb_build_object('finance_enabled', _old), jsonb_build_object('finance_enabled', _enabled));
END $$;

REVOKE EXECUTE ON FUNCTION public.set_project_finance_enabled(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_finance_enabled(uuid, boolean) TO authenticated, service_role;