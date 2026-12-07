CREATE OR REPLACE FUNCTION public._finance_allocated_people(_team_id uuid, _comp date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH s AS (
    SELECT DISTINCT st.user_id, p.performance_id
    FROM public._finance_project_staffing(_team_id, _comp) st
    JOIN projects p ON p.id = st.project_id
    WHERE public._project_active_in_month(p.id, _comp)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(DISTINCT user_id) FROM s),
    'by_performance', coalesce((SELECT jsonb_object_agg(coalesce(performance_id::text,'none'), n)
       FROM (SELECT performance_id, count(DISTINCT user_id) n FROM s GROUP BY 1) x), '{}'::jsonb))
$$;
REVOKE EXECUTE ON FUNCTION public._finance_allocated_people(uuid, date) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_team_allocated_people(_team_id uuid, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE m date; d jsonb; out jsonb := '[]'; fp record;
BEGIN
  IF NOT public.has_finance_permission((select auth.uid()), 'finance.view_team', _team_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _to < _from OR _to > _from + interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  FOR m IN SELECT generate_series(date_trunc('month',_from), date_trunc('month',_to), interval '1 month')::date LOOP
    SELECT status, operation_data INTO fp FROM finance_periods WHERE team_id = _team_id AND competence = m;
    IF fp.status IS NOT NULL AND fp.status <> 'open' AND fp.operation_data ? 'allocated_people' THEN
      d := fp.operation_data->'allocated_people';
      out := out || jsonb_build_array(jsonb_build_object('competence', m, 'frozen', true) || d);
    ELSE
      out := out || jsonb_build_array(jsonb_build_object('competence', m, 'frozen', false) || public._finance_allocated_people(_team_id, m));
    END IF;
    fp := NULL;
  END LOOP;
  RETURN out;
END $$;
REVOKE EXECUTE ON FUNCTION public.get_team_allocated_people(uuid, date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_team_allocated_people(uuid, date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.finance_freeze_allocated_people()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.status <> 'open' AND (TG_OP = 'INSERT' OR OLD.status = 'open') AND NOT (coalesce(NEW.operation_data,'{}'::jsonb) ? 'allocated_people') THEN
    NEW.operation_data := coalesce(NEW.operation_data, '{}'::jsonb) || jsonb_build_object('allocated_people', public._finance_allocated_people(NEW.team_id, NEW.competence));
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.finance_freeze_allocated_people() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS trg_finance_freeze_allocated_people ON public.finance_periods;
CREATE TRIGGER trg_finance_freeze_allocated_people BEFORE INSERT OR UPDATE OF status ON public.finance_periods
FOR EACH ROW EXECUTE FUNCTION public.finance_freeze_allocated_people();