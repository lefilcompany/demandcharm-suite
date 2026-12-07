CREATE OR REPLACE FUNCTION public.get_project_finance_overview(_project_id uuid, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _out jsonb := '[]'::jsonb; _m date; _row jsonb; _detail boolean; _n numeric;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT (public.can_read_finance_structure(_uid, _team) OR public.has_finance_permission(_uid, 'finance.view_project', _team, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _to < _from OR _to > _from + interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  _detail := public.has_finance_permission(_uid, 'finance.view_employee_costs', _team, NULL);
  FOR _m IN SELECT generate_series(date_trunc('month', _from), date_trunc('month', _to), interval '1 month')::date LOOP
    _row := public._finance_project_month(_project_id, _m);
    IF NOT _detail AND _row IS NOT NULL THEN
      _n := coalesce((_row->>'people_dedicated')::numeric, 0) + coalesce((_row->>'people_shared')::numeric, 0);
      _row := (_row - 'team_cost_dedicated' - 'team_cost_shared' - 'people_dedicated' - 'people_shared')
        || jsonb_build_object('staff_masked', true, 'staff_restricted', _n <= 1 AND coalesce((_row->>'team_cost')::numeric, 0) <> 0);
    END IF;
    _out := _out || jsonb_build_array(_row);
  END LOOP;
  RETURN _out;
END $$;
REVOKE ALL ON FUNCTION public.get_project_finance_overview(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_project_finance_overview(uuid, date, date) TO authenticated, service_role;