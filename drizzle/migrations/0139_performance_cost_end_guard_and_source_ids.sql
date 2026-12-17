DO $do$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.finance_save_performance_cost(uuid, uuid, text, numeric, date, uuid[])'::regprocedure);
  IF position('IF _cost.id IS NULL THEN RAISE EXCEPTION ''NOT_FOUND''; END IF;' in d) = 0 THEN RAISE EXCEPTION 'UNEXPECTED_COST_SAVE_GUARD'; END IF;
  d := replace(d, 'IF _cost.id IS NULL THEN RAISE EXCEPTION ''NOT_FOUND''; END IF;',
    'IF _cost.id IS NULL THEN RAISE EXCEPTION ''NOT_FOUND''; END IF;
    IF _cost.valid_to IS NOT NULL AND _month > _cost.valid_to THEN RAISE EXCEPTION ''COST_ENDED''; END IF;');
  EXECUTE d;

  d := pg_get_functiondef('public._finance_operation_outside_live(uuid, date)'::regprocedure);
  IF position('''id'', x->>''cost_id''' in d) = 0 THEN RAISE EXCEPTION 'UNEXPECTED_OUTSIDE_SOURCE_ID'; END IF;
  d := replace(d, '''id'', x->>''cost_id''', '''id'', (x->>''cost_id'') || ''-'' || (x->>''performance_id'')');
  EXECUTE d;
END $do$;
