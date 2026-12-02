ALTER TABLE public.project_status_history ADD COLUMN IF NOT EXISTS effective_at timestamptz, ADD COLUMN IF NOT EXISTS reason text;
UPDATE public.project_status_history SET effective_at = changed_at WHERE effective_at IS NULL;
ALTER TABLE public.project_status_history ALTER COLUMN effective_at SET DEFAULT now();
ALTER TABLE public.project_status_history ALTER COLUMN effective_at SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_project_status_history_effective ON public.project_status_history(project_id, effective_at);

CREATE OR REPLACE FUNCTION public._finance_project_active_days(_project_id uuid, _comp date)
 RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT count(*)::int FROM generate_series(date_trunc('month', _comp)::date, (date_trunc('month', _comp) + interval '1 month - 1 day')::date, interval '1 day') d(day)
  CROSS JOIN LATERAL (SELECT ((d.day + interval '1 day')::timestamp AT TIME ZONE 'America/Sao_Paulo') e) b
  WHERE EXISTS (SELECT 1 FROM projects p WHERE p.id = _project_id AND p.created_at < b.e)
    AND coalesce((SELECT h.status FROM project_status_history h WHERE h.project_id = _project_id AND h.effective_at < b.e ORDER BY h.effective_at DESC, h.changed_at DESC LIMIT 1), 'active') = 'active'
$function$;

CREATE OR REPLACE FUNCTION public._project_active_in_month(_project_id uuid, _comp date)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH b AS (SELECT (date_trunc('month', _comp)::timestamp AT TIME ZONE 'America/Sao_Paulo') s,
                    ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') e)
  SELECT EXISTS (SELECT 1 FROM projects p, b WHERE p.id = _project_id AND p.created_at < b.e)
    AND (
      coalesce((SELECT h.status FROM project_status_history h, b WHERE h.project_id = _project_id AND h.effective_at < b.s ORDER BY h.effective_at DESC, h.changed_at DESC LIMIT 1), 'active') = 'active'
      OR EXISTS (SELECT 1 FROM project_status_history h, b WHERE h.project_id = _project_id AND h.status = 'active' AND h.effective_at >= b.s AND h.effective_at < b.e)
    )
$function$;

-- Pessoal segue no projeto inativo (regra aprovada): staffing não depende mais do status, só da existência no mês.
CREATE OR REPLACE FUNCTION public._finance_project_staffing(_team_id uuid, _comp date)
 RETURNS TABLE(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT date_trunc('month', _comp)::date c, (date_trunc('month', _comp) + interval '1 month - 1 day')::date e,
                    ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') ets),
  proj AS (SELECT p.id, EXISTS (SELECT 1 FROM project_members x WHERE x.project_id = p.id) staffed
           FROM projects p, m WHERE p.team_id = _team_id AND p.finance_enabled AND p.created_at < m.ets),
  raw AS (
    SELECT pr.id project_id, pm.user_id FROM proj pr JOIN project_members pm ON pm.project_id = pr.id WHERE pr.staffed
    UNION
    SELECT pr.id, bm.user_id
    FROM proj pr CROSS JOIN m
    JOIN project_boards pb ON pb.project_id = pr.id AND pb.valid_from <= m.e AND (pb.valid_to IS NULL OR pb.valid_to >= m.c)
    JOIN board_members bm ON bm.board_id = pb.board_id AND bm.role <> 'requester' AND bm.joined_at < m.ets
    WHERE NOT pr.staffed
  ),
  mem AS (
    SELECT DISTINCT raw.project_id, raw.user_id FROM raw CROSS JOIN m
    JOIN team_members tm ON tm.team_id = _team_id AND tm.user_id = raw.user_id AND tm.member_kind = 'internal' AND tm.role <> 'requester'
    WHERE NOT EXISTS (SELECT 1 FROM finance_member_profiles mp WHERE mp.team_id = _team_id AND mp.user_id = raw.user_id
      AND mp.kind <> 'internal' AND mp.valid_from <= m.e AND (mp.valid_to IS NULL OR mp.valid_to >= m.c))
  ),
  ex AS (
    SELECT pm.user_id, pm.project_id FROM project_members pm CROSS JOIN m
    JOIN mem ON mem.project_id = pm.project_id AND mem.user_id = pm.user_id
    WHERE pm.team_id = _team_id AND pm.is_exclusive AND pm.exclusive_from <= m.e
  ),
  n AS (SELECT mem.user_id, count(*) n FROM mem GROUP BY 1)
  SELECT mem.project_id, mem.user_id,
    CASE WHEN ex.user_id IS NULL THEN 1.0 / n.n WHEN ex.project_id = mem.project_id THEN 1.0 ELSE 0.0 END,
    mc.monthly_cost, mc.productive_hours,
    coalesce(ex.project_id = mem.project_id, false)
  FROM mem JOIN n ON n.user_id = mem.user_id
  LEFT JOIN ex ON ex.user_id = mem.user_id
  CROSS JOIN m
  LEFT JOIN LATERAL public._finance_member_cost(_team_id, mem.user_id, m.c) mc ON true
$function$;

DROP FUNCTION IF EXISTS public.set_project_status(uuid, text);
CREATE FUNCTION public.set_project_status(_project_id uuid, _status text, _effective_date date DEFAULT NULL, _reason text DEFAULT NULL)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _cur text; _today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  _d date := coalesce(_effective_date, (now() AT TIME ZONE 'America/Sao_Paulo')::date); _eff timestamptz; _last timestamptz; _closed date; _created timestamptz;
BEGIN
  IF _status NOT IN ('active','inactive') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  SELECT team_id, status, created_at INTO _team, _cur, _created FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.has_module_permission(_uid, _team, 'projects.edit', _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _cur = _status THEN RETURN; END IF;
  IF _d > _today THEN RAISE EXCEPTION 'EFFECTIVE_IN_FUTURE'; END IF;
  SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = _team AND status = 'closed';
  IF _closed IS NOT NULL AND date_trunc('month', _d)::date <= _closed THEN RAISE EXCEPTION 'PERIOD_CLOSED'; END IF;
  _eff := CASE WHEN _d = _today THEN now() ELSE (_d::timestamp AT TIME ZONE 'America/Sao_Paulo') END;
  IF _eff < _created THEN _eff := _created; END IF;
  SELECT max(effective_at) INTO _last FROM project_status_history WHERE project_id = _project_id;
  IF _last IS NOT NULL AND _eff < _last THEN RAISE EXCEPTION 'EFFECTIVE_BEFORE_LAST_CHANGE'; END IF;
  IF _status = 'inactive' THEN
    UPDATE demand_time_entries t SET ended_at = now()
      FROM demands d WHERE d.id = t.demand_id AND t.ended_at IS NULL
        AND d.board_id IN (SELECT board_id FROM project_boards WHERE project_id = _project_id AND valid_to IS NULL)
        AND NOT EXISTS (SELECT 1 FROM project_boards pb JOIN projects p ON p.id = pb.project_id
          WHERE pb.board_id = d.board_id AND pb.valid_to IS NULL AND p.id <> _project_id AND p.status = 'active');
  END IF;
  UPDATE projects SET status = _status, updated_at = now() WHERE id = _project_id;
  INSERT INTO project_status_history(project_id, status, changed_by, effective_at, reason) VALUES (_project_id, _status, _uid, _eff, nullif(btrim(_reason), ''));
END $function$;
REVOKE ALL ON FUNCTION public.set_project_status(uuid, text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_status(uuid, text, date, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.finance_guard_closed_validity()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _closed date;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = OLD.team_id AND status = 'closed';
    IF _closed IS NOT NULL AND date_trunc('month', OLD.valid_from)::date <= _closed THEN
      IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM teams WHERE id = OLD.team_id) THEN RETURN OLD; END IF;
      RAISE EXCEPTION 'PERIOD_CLOSED' USING HINT = 'Crie uma nova vigência a partir de um mês aberto.';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_TABLE_NAME = 'finance_team_defaults' OR TG_OP = 'UPDATE') THEN
    SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = NEW.team_id AND status = 'closed';
    IF _closed IS NOT NULL AND date_trunc('month', NEW.valid_from)::date <= _closed THEN
      RAISE EXCEPTION 'PERIOD_CLOSED' USING HINT = 'Crie uma nova vigência a partir de um mês aberto.';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;
DROP TRIGGER IF EXISTS trg_finance_team_defaults_closed ON public.finance_team_defaults;
CREATE TRIGGER trg_finance_team_defaults_closed BEFORE INSERT OR UPDATE OR DELETE ON public.finance_team_defaults FOR EACH ROW EXECUTE FUNCTION public.finance_guard_closed_validity();
DROP TRIGGER IF EXISTS trg_finance_project_settings_closed ON public.finance_project_settings;
CREATE TRIGGER trg_finance_project_settings_closed BEFORE UPDATE OR DELETE ON public.finance_project_settings FOR EACH ROW EXECUTE FUNCTION public.finance_guard_closed_validity();