CREATE TABLE public.finance_member_rate_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  valid_from date NOT NULL CHECK (valid_from = date_trunc('month', valid_from)::date),
  input_mode text NOT NULL DEFAULT 'monthly' CHECK (input_mode IN ('monthly','hourly')),
  salary numeric NOT NULL DEFAULT 0 CHECK (salary >= 0),
  charges numeric NOT NULL DEFAULT 0 CHECK (charges >= 0),
  benefits numeric NOT NULL DEFAULT 0 CHECK (benefits >= 0),
  hourly_rate numeric NOT NULL DEFAULT 0 CHECK (hourly_rate >= 0),
  productive_hours numeric NOT NULL CHECK (productive_hours > 0 AND productive_hours <= 744),
  monthly_cost numeric GENERATED ALWAYS AS (
    CASE WHEN input_mode = 'hourly' THEN round(hourly_rate * productive_hours, 2) ELSE salary + charges + benefits END) STORED,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_id, user_id, valid_from)
);
CREATE INDEX finance_member_rate_versions_lookup ON public.finance_member_rate_versions (team_id, user_id, valid_from DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.finance_member_rate_versions TO authenticated;
GRANT ALL ON public.finance_member_rate_versions TO service_role;
ALTER TABLE public.finance_member_rate_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY fmrv_select ON public.finance_member_rate_versions FOR SELECT TO authenticated
  USING (public.has_finance_permission((select auth.uid()), 'finance.view_employee_costs', team_id, NULL::uuid));
CREATE POLICY fmrv_insert ON public.finance_member_rate_versions FOR INSERT TO authenticated
  WITH CHECK (public.has_finance_permission((select auth.uid()), 'finance.manage_settings', team_id, NULL::uuid));
CREATE POLICY fmrv_update ON public.finance_member_rate_versions FOR UPDATE TO authenticated
  USING (public.has_finance_permission((select auth.uid()), 'finance.manage_settings', team_id, NULL::uuid))
  WITH CHECK (public.has_finance_permission((select auth.uid()), 'finance.manage_settings', team_id, NULL::uuid));
CREATE POLICY fmrv_delete ON public.finance_member_rate_versions FOR DELETE TO authenticated
  USING (public.has_finance_permission((select auth.uid()), 'finance.manage_settings', team_id, NULL::uuid));

-- Backfill: current single rate becomes the first version, valid "since always".
INSERT INTO public.finance_member_rate_versions (team_id, user_id, valid_from, input_mode, salary, productive_hours, notes, created_by, created_at)
SELECT r.team_id, r.user_id, DATE '2000-01-01', 'monthly', r.monthly_cost, r.productive_hours, 'Valor inicial migrado', r.created_by, r.created_at
FROM public.finance_member_rates r ON CONFLICT DO NOTHING;

-- Guard: a version may not start in or before a closed month (would rewrite it).
CREATE OR REPLACE FUNCTION public.finance_guard_rate_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE _last date;
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.teams WHERE id = OLD.team_id) THEN RETURN OLD; END IF;
  SELECT max(competence) INTO _last FROM public.finance_periods WHERE team_id = COALESCE(NEW.team_id, OLD.team_id);
  IF _last IS NOT NULL THEN
    IF TG_OP <> 'INSERT' AND OLD.valid_from <= _last THEN
      RAISE EXCEPTION 'PERIOD_CLOSED' USING HINT = 'Esta vigência já cobre um mês fechado e não pode ser alterada.';
    END IF;
    IF TG_OP <> 'DELETE' AND NEW.valid_from <= _last THEN
      RAISE EXCEPTION 'PERIOD_CLOSED' USING HINT = 'Escolha um mês de início posterior ao último mês fechado.';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN NEW.updated_at := now(); END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER trg_fmrv_guard BEFORE INSERT OR UPDATE OR DELETE ON public.finance_member_rate_versions
  FOR EACH ROW EXECUTE FUNCTION public.finance_guard_rate_version();
CREATE TRIGGER trg_fmrv_audit AFTER INSERT OR UPDATE OR DELETE ON public.finance_member_rate_versions
  FOR EACH ROW EXECUTE FUNCTION public.finance_audit_trigger();

-- Keep the legacy single-rate table mirroring the version valid today.
CREATE OR REPLACE FUNCTION public.finance_sync_member_rate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _t uuid := COALESCE(NEW.team_id, OLD.team_id); _u uuid := COALESCE(NEW.user_id, OLD.user_id); v record;
BEGIN
  SELECT monthly_cost, productive_hours INTO v FROM public.finance_member_rate_versions
   WHERE team_id = _t AND user_id = _u AND valid_from <= date_trunc('month', now())::date
   ORDER BY valid_from DESC LIMIT 1;
  IF v IS NULL THEN
    SELECT monthly_cost, productive_hours INTO v FROM public.finance_member_rate_versions
     WHERE team_id = _t AND user_id = _u ORDER BY valid_from LIMIT 1;
  END IF;
  IF v IS NULL THEN
    DELETE FROM public.finance_member_rates WHERE team_id = _t AND user_id = _u;
  ELSE
    INSERT INTO public.finance_member_rates (team_id, user_id, monthly_cost, productive_hours, created_by, updated_by, updated_at)
    VALUES (_t, _u, v.monthly_cost, v.productive_hours, auth.uid(), auth.uid(), now())
    ON CONFLICT (team_id, user_id) DO UPDATE SET monthly_cost = EXCLUDED.monthly_cost, productive_hours = EXCLUDED.productive_hours, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.finance_sync_member_rate() FROM anon, authenticated, public;
CREATE TRIGGER trg_fmrv_sync AFTER INSERT OR UPDATE OR DELETE ON public.finance_member_rate_versions
  FOR EACH ROW EXECUTE FUNCTION public.finance_sync_member_rate();

COMMENT ON TABLE public.finance_member_rates IS 'DEPRECATED as calculation source: mirror of the version valid today in finance_member_rate_versions (kept in sync by trigger).';

-- Cost of a person in a month: closed month -> frozen snapshot; otherwise the version valid in that month.
CREATE OR REPLACE FUNCTION public._finance_member_cost(_team_id uuid, _user_id uuid, _month date)
 RETURNS TABLE(monthly_cost numeric, productive_hours numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT date_trunc('month', _month)::date AS m),
  closed AS (SELECT 1 FROM public.finance_periods p, m WHERE p.team_id = _team_id AND p.competence = m.m AND p.status = 'closed'),
  rec AS (SELECT c.monthly_cost, c.productive_hours FROM public.finance_employee_costs c, m
            WHERE c.team_id = _team_id AND c.user_id = _user_id AND c.competence = m.m AND c.productive_hours > 0),
  ver AS (SELECT v.monthly_cost, v.productive_hours FROM public.finance_member_rate_versions v, m
            WHERE v.team_id = _team_id AND v.user_id = _user_id AND v.valid_from <= m.m
            ORDER BY v.valid_from DESC LIMIT 1)
  SELECT monthly_cost, productive_hours FROM (
    SELECT 1 AS ord, rec.monthly_cost, rec.productive_hours FROM rec WHERE EXISTS (SELECT 1 FROM closed)
    UNION ALL SELECT 2, ver.monthly_cost, ver.productive_hours FROM ver
    UNION ALL SELECT 3, rec.monthly_cost, rec.productive_hours FROM rec WHERE NOT EXISTS (SELECT 1 FROM ver)
  ) t ORDER BY ord LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.finance_team_hourly_cost(_team_id uuid, _month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := (SELECT auth.uid()); _r jsonb; m date := date_trunc('month', _month)::date;
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  WITH people AS (SELECT DISTINCT user_id FROM public.finance_member_rate_versions WHERE team_id = _team_id AND valid_from <= m),
  c AS (SELECT mc.* FROM people p CROSS JOIN LATERAL public._finance_member_cost(_team_id, p.user_id, m) mc WHERE mc.productive_hours > 0)
  SELECT jsonb_build_object('competence', m, 'hourly_cost', round(sum(monthly_cost) / nullif(sum(productive_hours), 0), 2), 'people', count(*))
    INTO _r FROM c;
  RETURN coalesce(_r, jsonb_build_object('competence', NULL, 'hourly_cost', NULL, 'people', 0));
END $$;

-- Freeze each person's cost when a month is closed (before the period row exists, so the closed-period guard allows it).
CREATE OR REPLACE FUNCTION public.finance_freeze_member_costs(_team_id uuid, _month date)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.finance_employee_costs (team_id, user_id, competence, monthly_cost, productive_hours, notes, created_by)
  SELECT _team_id, p.user_id, date_trunc('month', _month)::date, mc.monthly_cost, mc.productive_hours, 'Congelado no fechamento', auth.uid()
  FROM (SELECT DISTINCT user_id FROM public.finance_member_rate_versions WHERE team_id = _team_id AND valid_from <= date_trunc('month', _month)::date) p
  CROSS JOIN LATERAL public._finance_member_cost(_team_id, p.user_id, _month) mc
  WHERE mc.productive_hours > 0
  ON CONFLICT (team_id, user_id, competence) DO NOTHING;
$$;
REVOKE EXECUTE ON FUNCTION public.finance_freeze_member_costs(uuid, date) FROM anon, authenticated, public;

CREATE OR REPLACE FUNCTION public.finance_close_period(_team_id uuid, _month date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE _me uuid := auth.uid(); m date := date_trunc('month', _month)::date; e date := (date_trunc('month', _month) + interval '1 month - 1 day')::date;
  _chk jsonb; _id uuid; _totals jsonb;
BEGIN
  IF NOT public.has_finance_permission(_me, 'finance.close_period', _team_id, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF m >= date_trunc('month', now())::date THEN RAISE EXCEPTION 'PERIOD_NOT_ENDED'; END IF;
  IF EXISTS (SELECT 1 FROM public.finance_periods WHERE team_id = _team_id AND competence = m) THEN RAISE EXCEPTION 'PERIOD_ALREADY_CLOSED'; END IF;
  _chk := public._finance_close_checklist(_team_id, m);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_chk) i WHERE i->>'severity' = 'block' AND (i->>'count')::int > 0) THEN
    RAISE EXCEPTION 'CHECKLIST_BLOCKED';
  END IF;
  PERFORM public.finance_freeze_member_costs(_team_id, m);
  SELECT jsonb_build_object('gross', sum(gross), 'tax', sum(tax), 'direct_expenses', sum(direct_expenses), 'allocated_expenses', sum(allocated_expenses), 'team_cost', sum(team_cost), 'hours_realized', sum(hours_realized))
    INTO _totals FROM public._finance_overview_all(_team_id, m, e);
  INSERT INTO public.finance_periods(team_id, competence, settings, checklist, totals, closed_by)
  VALUES (_team_id, m,
    jsonb_build_object('settings', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM public.finance_settings s WHERE s.team_id = _team_id), '[]'::jsonb),
      'expenses', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'board_id', x.board_id, 'amount', x.amount, 'allocation_method', x.allocation_method, 'hours_weight', x.hours_weight, 'allocation_board_ids', x.allocation_board_ids))
        FROM public.finance_expenses x WHERE x.team_id = _team_id AND x.competence BETWEEN m AND e), '[]'::jsonb)),
    _chk, _totals, _me) RETURNING id INTO _id;
  INSERT INTO public.finance_period_snapshots(period_id, team_id, board_id, board_name, competence, gross, tax, direct_expenses, allocated_expenses, team_cost, hours_realized, hours_planned, hours_without_cost, margin_target, allocations)
  SELECT _id, _team_id, o.board_id, o.board_name, m, o.gross, o.tax, o.direct_expenses, o.allocated_expenses, o.team_cost, o.hours_realized, o.hours_planned, o.hours_without_cost, o.margin_target,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('expense_id', a.expense_id, 'amount', a.amount, 'share', a.share)) FROM public._finance_allocations(_team_id, m, e) a WHERE a.board_id = o.board_id), '[]'::jsonb)
  FROM public._finance_overview_all(_team_id, m, e) o;
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, after_data)
  VALUES (_team_id, _me, 'close', 'finance_periods', _id, jsonb_build_object('competence', m, 'totals', _totals));
  RETURN _id;
END $function$;