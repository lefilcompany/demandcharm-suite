CREATE TABLE public.finance_performance_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  valid_to date,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.finance_performance_costs TO authenticated;
GRANT ALL ON public.finance_performance_costs TO service_role;
ALTER TABLE public.finance_performance_costs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fpc_select" ON public.finance_performance_costs FOR SELECT TO authenticated
  USING (public.has_finance_permission((select auth.uid()), 'finance.view_team', team_id));
CREATE INDEX finance_performance_costs_team_idx ON public.finance_performance_costs(team_id);

CREATE TABLE public.finance_performance_cost_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cost_id uuid NOT NULL REFERENCES public.finance_performance_costs(id) ON DELETE CASCADE,
  monthly_amount numeric(14,2) NOT NULL CHECK (monthly_amount >= 0),
  valid_from date NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cost_id, valid_from)
);
GRANT SELECT ON public.finance_performance_cost_versions TO authenticated;
GRANT ALL ON public.finance_performance_cost_versions TO service_role;
ALTER TABLE public.finance_performance_cost_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fpcv_select" ON public.finance_performance_cost_versions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.finance_performance_costs c WHERE c.id = cost_id
    AND public.has_finance_permission((select auth.uid()), 'finance.view_team', c.team_id)));
CREATE INDEX finance_performance_cost_versions_cost_idx ON public.finance_performance_cost_versions(cost_id, valid_from DESC);

CREATE TABLE public.finance_performance_cost_targets (
  version_id uuid NOT NULL REFERENCES public.finance_performance_cost_versions(id) ON DELETE CASCADE,
  performance_id uuid NOT NULL REFERENCES public.team_performances(id) ON DELETE RESTRICT,
  PRIMARY KEY (version_id, performance_id)
);
GRANT SELECT ON public.finance_performance_cost_targets TO authenticated;
GRANT ALL ON public.finance_performance_cost_targets TO service_role;
ALTER TABLE public.finance_performance_cost_targets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fpct_select" ON public.finance_performance_cost_targets FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.finance_performance_cost_versions v
    JOIN public.finance_performance_costs c ON c.id = v.cost_id
    WHERE v.id = version_id AND public.has_finance_permission((select auth.uid()), 'finance.view_team', c.team_id)));
CREATE INDEX finance_performance_cost_targets_performance_idx ON public.finance_performance_cost_targets(performance_id);
CREATE INDEX IF NOT EXISTS projects_performance_id_idx ON public.projects(performance_id);

CREATE OR REPLACE FUNCTION public._finance_performance_cost_target_team()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _cost_team uuid; _performance_team uuid;
BEGIN
  SELECT c.team_id INTO _cost_team FROM public.finance_performance_cost_versions v
    JOIN public.finance_performance_costs c ON c.id = v.cost_id WHERE v.id = NEW.version_id;
  SELECT p.team_id INTO _performance_team FROM public.team_performances p WHERE p.id = NEW.performance_id;
  IF _cost_team IS NULL OR _performance_team IS NULL OR _cost_team <> _performance_team THEN
    RAISE EXCEPTION 'PERFORMANCE_TEAM_MISMATCH';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._finance_performance_cost_target_team() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_finance_performance_cost_target_team
  BEFORE INSERT OR UPDATE ON public.finance_performance_cost_targets
  FOR EACH ROW EXECUTE FUNCTION public._finance_performance_cost_target_team();

CREATE OR REPLACE FUNCTION public.finance_save_performance_cost(
  _cost_id uuid,
  _team_id uuid,
  _name text,
  _monthly_amount numeric,
  _valid_from date,
  _performance_ids uuid[]
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _uid uuid := (select auth.uid());
  _month date := date_trunc('month', _valid_from)::date;
  _cost public.finance_performance_costs%ROWTYPE;
  _version_id uuid;
  _next date;
  _before jsonb;
  _after jsonb;
  _target_count int;
  _input_count int;
BEGIN
  IF _uid IS NULL OR NOT public.has_finance_permission(_uid, 'finance.manage_settings', _team_id, NULL) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _name IS NULL OR char_length(btrim(_name)) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'INVALID_NAME'; END IF;
  IF _monthly_amount IS NULL OR _monthly_amount < 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
  IF _valid_from IS NULL THEN RAISE EXCEPTION 'INVALID_MONTH'; END IF;
  SELECT count(DISTINCT x) INTO _input_count FROM unnest(coalesce(_performance_ids, '{}'::uuid[])) x;
  IF _input_count = 0 THEN RAISE EXCEPTION 'PERFORMANCE_REQUIRED'; END IF;
  SELECT count(*) INTO _target_count FROM public.team_performances p
    WHERE p.team_id = _team_id AND p.id = ANY(_performance_ids);
  IF _target_count <> _input_count THEN RAISE EXCEPTION 'INVALID_PERFORMANCE'; END IF;

  IF _cost_id IS NULL THEN
    INSERT INTO public.finance_performance_costs(team_id, name, created_by, updated_by)
      VALUES (_team_id, btrim(_name), _uid, _uid) RETURNING * INTO _cost;
  ELSE
    SELECT * INTO _cost FROM public.finance_performance_costs WHERE id = _cost_id AND team_id = _team_id FOR UPDATE;
    IF _cost.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  END IF;

  SELECT min(v.valid_from) INTO _next FROM public.finance_performance_cost_versions v
    WHERE v.cost_id = _cost.id AND v.valid_from > _month;
  IF EXISTS (SELECT 1 FROM public.finance_periods fp
    WHERE fp.team_id = _team_id AND fp.status <> 'open' AND fp.competence >= _month
      AND (_next IS NULL OR fp.competence < _next)
      AND (_cost.valid_to IS NULL OR fp.competence <= _cost.valid_to)) THEN
    RAISE EXCEPTION 'PERIOD_CLOSED';
  END IF;

  SELECT to_jsonb(v) INTO _before FROM public.finance_performance_cost_versions v
    WHERE v.cost_id = _cost.id AND v.valid_from = _month;
  INSERT INTO public.finance_performance_cost_versions(cost_id, monthly_amount, valid_from, created_by, updated_by)
    VALUES (_cost.id, round(_monthly_amount, 2), _month, _uid, _uid)
  ON CONFLICT (cost_id, valid_from) DO UPDATE
    SET monthly_amount = excluded.monthly_amount, updated_by = excluded.updated_by, updated_at = now()
  RETURNING id INTO _version_id;
  DELETE FROM public.finance_performance_cost_targets WHERE version_id = _version_id;
  INSERT INTO public.finance_performance_cost_targets(version_id, performance_id)
    SELECT _version_id, x FROM (SELECT DISTINCT unnest(_performance_ids) x) s;
  UPDATE public.finance_performance_costs SET name = btrim(_name), updated_by = _uid, updated_at = now() WHERE id = _cost.id;

  SELECT jsonb_build_object('cost_id', _cost.id, 'name', btrim(_name), 'version_id', _version_id,
    'monthly_amount', round(_monthly_amount, 2), 'valid_from', _month,
    'performance_ids', (SELECT jsonb_agg(t.performance_id ORDER BY t.performance_id) FROM public.finance_performance_cost_targets t WHERE t.version_id = _version_id))
    INTO _after;
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team_id, _uid, CASE WHEN _before IS NULL THEN 'create' ELSE 'update' END,
      'finance_performance_costs', _cost.id, _before, _after);
  RETURN _cost.id;
END $$;
REVOKE ALL ON FUNCTION public.finance_save_performance_cost(uuid, uuid, text, numeric, date, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_save_performance_cost(uuid, uuid, text, numeric, date, uuid[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finance_end_performance_cost(_cost_id uuid, _end_from date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _uid uuid := (select auth.uid());
  _month date := date_trunc('month', _end_from)::date;
  _cost public.finance_performance_costs%ROWTYPE;
  _before jsonb;
BEGIN
  IF _end_from IS NULL THEN RAISE EXCEPTION 'INVALID_MONTH'; END IF;
  SELECT * INTO _cost FROM public.finance_performance_costs WHERE id = _cost_id FOR UPDATE;
  IF _cost.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF _uid IS NULL OR NOT public.has_finance_permission(_uid, 'finance.manage_settings', _cost.team_id, NULL) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _cost.valid_to IS NOT NULL AND _cost.valid_to < _month THEN RAISE EXCEPTION 'ALREADY_ENDED'; END IF;
  IF EXISTS (SELECT 1 FROM public.finance_periods fp WHERE fp.team_id = _cost.team_id
    AND fp.status <> 'open' AND fp.competence >= _month
    AND (_cost.valid_to IS NULL OR fp.competence <= _cost.valid_to)) THEN
    RAISE EXCEPTION 'PERIOD_CLOSED';
  END IF;
  _before := to_jsonb(_cost);
  UPDATE public.finance_performance_costs
    SET valid_to = (_month - interval '1 month')::date, updated_by = _uid, updated_at = now()
    WHERE id = _cost.id;
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data, after_data)
    SELECT _cost.team_id, _uid, 'end', 'finance_performance_costs', _cost.id, _before, to_jsonb(c)
      FROM public.finance_performance_costs c WHERE c.id = _cost.id;
END $$;
REVOKE ALL ON FUNCTION public.finance_end_performance_cost(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_end_performance_cost(uuid, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public._finance_performance_cost_share(_team_id uuid, _comp date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH mm AS (SELECT date_trunc('month', _comp)::date m),
  active AS (
    SELECT c.id cost_id, c.name cost_name, v.id version_id, v.monthly_amount
    FROM public.finance_performance_costs c CROSS JOIN mm
    JOIN LATERAL (
      SELECT v.id, v.monthly_amount FROM public.finance_performance_cost_versions v
      WHERE v.cost_id = c.id AND v.valid_from <= mm.m ORDER BY v.valid_from DESC LIMIT 1
    ) v ON true
    WHERE c.team_id = _team_id AND (c.valid_to IS NULL OR c.valid_to >= mm.m)
  ),
  target_counts AS (
    SELECT a.cost_id, count(*)::int n FROM active a
      JOIN public.finance_performance_cost_targets t ON t.version_id = a.version_id
      GROUP BY a.cost_id
  ),
  targeted AS (
    SELECT a.cost_id, a.cost_name, a.monthly_amount, t.performance_id, p.name performance_name, tc.n target_count
    FROM active a
    JOIN target_counts tc ON tc.cost_id = a.cost_id
    JOIN public.finance_performance_cost_targets t ON t.version_id = a.version_id
    JOIN public.team_performances p ON p.id = t.performance_id
  ),
  perf_raw AS (
    SELECT t.*, round(t.monthly_amount / t.target_count, 2) raw_amount,
      row_number() OVER (PARTITION BY t.cost_id ORDER BY t.performance_name, t.performance_id) rn
    FROM targeted t
  ),
  perf_adjusted AS (
    SELECT t.*, t.raw_amount + CASE WHEN t.rn = 1
      THEN t.monthly_amount - sum(t.raw_amount) OVER (PARTITION BY t.cost_id) ELSE 0 END performance_amount
    FROM perf_raw t
  ),
  perf AS (SELECT cost_id, cost_name, monthly_amount, performance_id, performance_name, performance_amount FROM perf_adjusted),
  eligible AS (
    SELECT p.id project_id, p.name project_name, p.performance_id,
      public._finance_project_active_days(p.id, (SELECT m FROM mm)) days
    FROM public.projects p
    WHERE p.team_id = _team_id AND p.performance_id IS NOT NULL
      AND (p.finance_enabled OR EXISTS (SELECT 1 FROM public.project_status_history h WHERE h.project_id = p.id AND h.status = 'inactive'))
  ),
  active_projects AS (SELECT * FROM eligible WHERE days > 0),
  performance_days AS (
    SELECT performance_id, sum(days)::int total_days FROM active_projects GROUP BY performance_id
  ),
  project_raw AS (
    SELECT p.cost_id, p.cost_name, p.monthly_amount, p.performance_id, p.performance_name, p.performance_amount,
      e.project_id, e.project_name, e.days, d.total_days,
      round(p.performance_amount * e.days / d.total_days, 2) raw_amount,
      row_number() OVER (PARTITION BY p.cost_id, p.performance_id ORDER BY e.days DESC, e.project_name, e.project_id) rn
    FROM perf p
    JOIN performance_days d ON d.performance_id = p.performance_id
    JOIN active_projects e ON e.performance_id = p.performance_id
  ),
  project_adjusted AS (
    SELECT p.*, p.raw_amount + CASE WHEN p.rn = 1
      THEN p.performance_amount - sum(p.raw_amount) OVER (PARTITION BY p.cost_id, p.performance_id) ELSE 0 END amount
    FROM project_raw p
  ),
  project_totals AS (
    SELECT project_id, project_name, performance_id, performance_name, max(days)::int days,
      sum(amount) amount
    FROM project_adjusted
    GROUP BY project_id, project_name, performance_id, performance_name
  ),
  performance_totals AS (
    SELECT p.cost_id, p.cost_name, p.monthly_amount, p.performance_id, p.performance_name, p.performance_amount,
      coalesce(sum(j.amount), 0) distributed,
      p.performance_amount - coalesce(sum(j.amount), 0) unallocated,
      coalesce(max(j.total_days), 0)::int total_days
    FROM perf p LEFT JOIN project_adjusted j ON j.cost_id = p.cost_id AND j.performance_id = p.performance_id
    GROUP BY p.cost_id, p.cost_name, p.monthly_amount, p.performance_id, p.performance_name, p.performance_amount
  )
  SELECT jsonb_build_object(
    'configured', EXISTS (SELECT 1 FROM active),
    'competence', (SELECT m FROM mm),
    'days_in_month', (SELECT extract(day FROM (m + interval '1 month - 1 day'))::int FROM mm),
    'total', coalesce((SELECT sum(monthly_amount) FROM active), 0),
    'distributed', coalesce((SELECT sum(amount) FROM project_adjusted), 0),
    'unallocated', coalesce((SELECT sum(unallocated) FROM performance_totals), 0),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', project_id, 'name', project_name, 'performance_id', performance_id,
      'performance_name', performance_name, 'days', days, 'amount', amount) ORDER BY project_name) FROM project_totals), '[]'::jsonb),
    'performances', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'cost_id', cost_id, 'cost_name', cost_name, 'source_amount', monthly_amount,
      'performance_id', performance_id, 'performance_name', performance_name,
      'amount', performance_amount, 'distributed', distributed, 'unallocated', unallocated,
      'total_days', total_days) ORDER BY cost_name, performance_name) FROM performance_totals), '[]'::jsonb),
    'details', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'cost_id', cost_id, 'cost_name', cost_name, 'source_amount', monthly_amount,
      'performance_id', performance_id, 'performance_name', performance_name,
      'performance_amount', performance_amount, 'project_id', project_id, 'project_name', project_name,
      'days', days, 'total_days', total_days, 'amount', amount)
      ORDER BY cost_name, performance_name, project_name) FROM project_adjusted), '[]'::jsonb)
  )
$$;
REVOKE ALL ON FUNCTION public._finance_performance_cost_share(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._finance_performance_cost_share(uuid, date) TO service_role;

CREATE OR REPLACE FUNCTION public.get_performance_cost_share(_team_id uuid, _competence date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_finance_permission((select auth.uid()), 'finance.view_team', _team_id, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  RETURN public._finance_performance_cost_share(_team_id, _competence);
END $$;
REVOKE ALL ON FUNCTION public.get_performance_cost_share(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_performance_cost_share(uuid, date) TO authenticated, service_role;
