DO $do$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public._finance_project_month_live(uuid, date, jsonb, jsonb)'::regprocedure);
  IF position('coalesce(sum((pr->>''amount'')::numeric, 0), 0)' in d) = 0 THEN RAISE EXCEPTION 'UNEXPECTED_PERFORMANCE_SUM'; END IF;
  d := replace(d, 'coalesce(sum((pr->>''amount'')::numeric, 0), 0)', 'coalesce(sum((pr->>''amount'')::numeric), 0)');
  EXECUTE d;
END $do$;
