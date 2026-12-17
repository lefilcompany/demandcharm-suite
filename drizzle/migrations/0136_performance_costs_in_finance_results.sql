-- O custo de performance é um quarto componente do rateio, mantido separado dos três custos gerais.
DO $do$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public._finance_project_month_live(uuid, date, jsonb, jsonb)'::regprocedure);
  IF position('_share jsonb; _n int; _active boolean;' in d) = 0 THEN RAISE EXCEPTION 'UNEXPECTED_PROJECT_MONTH_DECLARATIONS'; END IF;
  d := replace(d, '_share jsonb; _n int; _active boolean;',
    '_share jsonb; _n int; _active boolean; _performance_share jsonb; _alloc_performance numeric := 0; _performance_days int := 0; _performance_details jsonb := ''[]''::jsonb;');
  IF position('_share := coalesce(_share_in, public._finance_team_cost_share(_p.team_id, _comp));' in d) = 0 THEN RAISE EXCEPTION 'UNEXPECTED_PROJECT_MONTH_SHARE'; END IF;
  d := replace(d, '_share := coalesce(_share_in, public._finance_team_cost_share(_p.team_id, _comp));',
    '_share := coalesce(_share_in, public._finance_team_cost_share(_p.team_id, _comp));
  _performance_share := public._finance_performance_cost_share(_p.team_id, _comp);
  SELECT coalesce(sum((pr->>''amount'')::numeric, 0), 0), coalesce(max((pr->>''days'')::int), 0)
    INTO _alloc_performance, _performance_days
    FROM jsonb_array_elements(_performance_share->''projects'') pr WHERE (pr->>''id'')::uuid = _project_id;
  SELECT coalesce(jsonb_agg(d), ''[]''::jsonb) INTO _performance_details
    FROM jsonb_array_elements(_performance_share->''details'') d WHERE (d->>''project_id'')::uuid = _project_id;');
  IF position('|| jsonb_build_object(''revenue_entries'', _rev_n' in d) = 0 THEN RAISE EXCEPTION 'UNEXPECTED_PROJECT_MONTH_RETURN'; END IF;
  d := replace(d, '|| jsonb_build_object(''revenue_entries'', _rev_n',
    '|| jsonb_build_object(''alloc_performance'', round(_alloc_performance, 2),
      ''alloc_performance_details'', _performance_details, ''performance_active_days'', _performance_days)
    || jsonb_build_object(''revenue_entries'', _rev_n');
  EXECUTE d;
END $do$;

-- A visão por quadro recebe a mesma parcela do projeto, dividida pelos quadros vinculados como já ocorre com os demais custos.
DO $do$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public._finance_overview_all(uuid, date, date)'::regprocedure);
  IF position('  tc AS (' in d) = 0 OR position('UNION ALL SELECT board_id, m, amt FROM tc' in d) = 0 THEN
    RAISE EXCEPTION 'UNEXPECTED_OVERVIEW_READER';
  END IF;
  d := replace(d, '  tc AS (',
    '  performance_share AS (
    SELECT months.m, public._finance_performance_cost_share(_team_id, months.m) s FROM months
  ),
  pc AS (
    SELECT pbm.board_id, sh.m, sum((pr->>''amount'')::numeric / pbn.n) amt
    FROM performance_share sh
    CROSS JOIN LATERAL jsonb_array_elements(sh.s->''projects'') pr
    JOIN pbm ON pbm.project_id = (pr->>''id'')::uuid AND pbm.m = sh.m
    JOIN pbn ON pbn.project_id = pbm.project_id AND pbn.m = sh.m
    WHERE (sh.s->>''configured'')::boolean
    GROUP BY 1, 2
  ),
  tc AS (');
  d := replace(d, 'UNION ALL SELECT board_id, m, amt FROM tc',
    'UNION ALL SELECT board_id, m, amt FROM tc
    UNION ALL SELECT board_id, m, amt FROM pc');
  EXECUTE d;
END $do$;

-- Parcelas de performances sem projeto elegível não desaparecem do total da operação.
DO $do$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public._finance_operation_outside_live(uuid, date)'::regprocedure);
  IF position('RETURN jsonb_build_object(''gross''' in d) = 0 THEN RAISE EXCEPTION 'UNEXPECTED_OUTSIDE_READER'; END IF;
  d := replace(d, 'RETURN jsonb_build_object(''gross''',
    'allocated := round(allocated + coalesce((public._finance_performance_cost_share(_team, _comp)->>''unallocated'')::numeric, 0), 2);
 details := details || coalesce((
   SELECT jsonb_agg(jsonb_build_object(''id'', x->>''cost_id'', ''kind'', ''performance_cost'',
     ''description'', (x->>''cost_name'') || '' · '' || (x->>''performance_name'') || '' (sem projeto elegível)'',
     ''amount'', (x->>''unallocated'')::numeric))
   FROM jsonb_array_elements(public._finance_performance_cost_share(_team, _comp)->''performances'') x
   WHERE (x->>''unallocated'')::numeric <> 0
 ), ''[]''::jsonb);
 RETURN jsonb_build_object(''gross''');
  EXECUTE d;
END $do$;
