ALTER TABLE public.finance_clients ADD COLUMN IF NOT EXISTS contract_kind text;
ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_contract_kind_check
  CHECK (contract_kind IS NULL OR contract_kind IN ('sazonal', 'fee_mensal'));

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS validity_start date,
  ADD COLUMN IF NOT EXISTS validity_end date;
ALTER TABLE public.projects ADD CONSTRAINT projects_validity_order_check
  CHECK (validity_start IS NULL OR validity_end IS NULL OR validity_end >= validity_start);
CREATE INDEX IF NOT EXISTS projects_validity_end_active_idx ON public.projects (validity_end) WHERE status = 'active' AND validity_end IS NOT NULL;

CREATE OR REPLACE FUNCTION public.set_project_validity(_project_id uuid, _start date, _end date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _os date; _oe date;
BEGIN
  SELECT team_id, validity_start, validity_end INTO _team, _os, _oe FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT (public.can_manage_project(_uid, _project_id) OR public.has_module_permission(_uid, _team, 'projects.edit', _project_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _start IS NOT NULL AND _end IS NOT NULL AND _end < _start THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  UPDATE projects SET validity_start = _start, validity_end = _end WHERE id = _project_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, _uid, 'set_validity', 'projects', _project_id,
      jsonb_build_object('validity_start', _os, 'validity_end', _oe), jsonb_build_object('validity_start', _start, 'validity_end', _end));
END $$;
REVOKE EXECUTE ON FUNCTION public.set_project_validity(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_validity(uuid, date, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.expire_projects_by_validity()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE _today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date; _p record; _eff timestamptz; _last timestamptz; _closed date; _n integer := 0; _u record;
BEGIN
  FOR _p IN SELECT id, name, team_id, created_by, created_at, validity_end FROM projects
            WHERE status = 'active' AND validity_end IS NOT NULL AND validity_end < _today LOOP
    _eff := ((_p.validity_end + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo');
    SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = _p.team_id AND status = 'closed';
    IF _closed IS NOT NULL AND date_trunc('month', _p.validity_end + 1)::date <= _closed THEN
      _eff := (((_closed + interval '1 month')::date)::timestamp AT TIME ZONE 'America/Sao_Paulo');
    END IF;
    SELECT max(effective_at) INTO _last FROM project_status_history WHERE project_id = _p.id;
    IF _last IS NOT NULL AND _eff < _last THEN _eff := _last; END IF;
    IF _eff < _p.created_at THEN _eff := _p.created_at; END IF;
    IF _eff > now() THEN _eff := now(); END IF;

    UPDATE demand_time_entries t SET ended_at = now()
      FROM demands d WHERE d.id = t.demand_id AND t.ended_at IS NULL
        AND d.board_id IN (SELECT board_id FROM project_boards WHERE project_id = _p.id AND valid_to IS NULL)
        AND NOT EXISTS (SELECT 1 FROM project_boards pb JOIN projects p2 ON p2.id = pb.project_id
          WHERE pb.board_id = d.board_id AND pb.valid_to IS NULL AND p2.id <> _p.id AND p2.status = 'active');
    UPDATE projects SET status = 'inactive', updated_at = now() WHERE id = _p.id;
    INSERT INTO project_status_history(project_id, status, changed_by, effective_at, reason)
      VALUES (_p.id, 'inactive', NULL, _eff, 'Fim da vigência em ' || to_char(_p.validity_end, 'DD/MM/YYYY') || ' (automático)');

    FOR _u IN SELECT DISTINCT tm.user_id FROM team_members tm
              WHERE tm.team_id = _p.team_id
                AND (tm.user_id = _p.created_by OR public.has_finance_permission(tm.user_id, 'finance.manage_settings', _p.team_id, NULL)) LOOP
      INSERT INTO notifications (user_id, title, message, type, link)
        VALUES (_u.user_id, 'Projeto inativado pelo fim da vigência',
          'O projeto "' || _p.name || '" foi inativado porque a vigência terminou em ' || to_char(_p.validity_end, 'DD/MM/YYYY') || '. Para continuar, prorrogue a vigência e reative o projeto.',
          'project_expired', '/app/projects/' || _p.id || '/finance');
    END LOOP;
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;
REVOKE EXECUTE ON FUNCTION public.expire_projects_by_validity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_projects_by_validity() TO service_role;

SELECT cron.schedule('expire-projects-by-validity-daily', '10 3 * * *', $cron$ SELECT public.expire_projects_by_validity(); $cron$);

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
      'validity_start', p.validity_start, 'validity_end', p.validity_end,
      'can_open', public.can_view_project(_uid, p.id),
      'can_manage', (public.can_manage_project(_uid, p.id) OR public.has_module_permission(_uid, _team_id, 'projects.edit', p.id))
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