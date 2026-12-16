DO $migration$
DECLARE s text;
BEGIN
  -- Papel de equipe "requester" não significa cliente: quem é externo é definido por member_kind.
  SELECT pg_get_functiondef('public._finance_project_staffing(uuid,date)'::regprocedure) INTO s;
  IF position('AND tm.member_kind = ''internal'' AND tm.role <> ''requester''' in s) = 0 THEN
    RAISE EXCEPTION 'UNEXPECTED_PROJECT_STAFFING';
  END IF;
  s := replace(s, 'AND tm.member_kind = ''internal'' AND tm.role <> ''requester''', 'AND tm.member_kind = ''internal''');
  EXECUTE s;

  -- Horas e custos lê a parte do projeto em projects[] (dias ativos), sem redividir o total.
  SELECT pg_get_functiondef('public.get_project_hours_costs(uuid,date)'::regprocedure) INTO s;
  IF position('THEN (sh.s->>t.k)::numeric / nullif((sh.s->>''active_projects'')::int, 0) ELSE 0 END v' in s) = 0 THEN
    RAISE EXCEPTION 'UNEXPECTED_PROJECT_HOURS_COSTS_READER';
  END IF;
  s := replace(s, 'THEN (sh.s->>t.k)::numeric / nullif((sh.s->>''active_projects'')::int, 0) ELSE 0 END v',
    'THEN coalesce((SELECT (x->>t.k)::numeric FROM jsonb_array_elements(sh.s->''projects'') x WHERE (x->>''id'')::uuid = _project_id), 0) ELSE 0 END v');
  EXECUTE s;
END $migration$;