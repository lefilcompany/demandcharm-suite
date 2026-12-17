DO $do$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.finance_api_v1_page(uuid, date, uuid, integer)'::regprocedure);
  IF position('DECLARE _items jsonb' in d) = 0 OR position('_items := _items || jsonb_build_array(public._finance_project_month(_r.id, _competence));' in d) = 0 THEN
    RAISE EXCEPTION 'UNEXPECTED_FINANCE_API_READER';
  END IF;
  d := replace(d, 'DECLARE _items jsonb := ''[]''::jsonb; _last uuid;', 'DECLARE _items jsonb := ''[]''::jsonb; _last uuid; _month jsonb;');
  d := replace(d, '_items := _items || jsonb_build_array(public._finance_project_month(_r.id, _competence));',
    '_month := public._finance_project_month(_r.id, _competence);
    _items := _items || jsonb_build_array(_month || jsonb_build_object(''alloc_performance'', coalesce((_month->>''alloc_performance'')::numeric, 0)));');
  EXECUTE d;
END $do$;
