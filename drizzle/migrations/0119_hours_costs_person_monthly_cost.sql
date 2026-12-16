DO $mig$
DECLARE
  d text := pg_get_functiondef('public.get_project_hours_costs(uuid,date)'::regprocedure);
  n text;
BEGIN
  n := replace(d,
    $a$'missing_cost', hourly IS NULL AND (hours > 0 OR actual > 0),$a$,
    $b$'missing_cost', hourly IS NULL AND (hours > 0 OR actual > 0),
      -- Custo mensal cheio da pessoa, para a tela mostrar a conta custo ÷ projetos = parte.
      'monthly_cost', CASE WHEN hourly IS NULL OR coalesce(share, 0) = 0 THEN NULL ELSE round(hours * hourly / share, 2) END,$b$);
  IF n = d THEN RAISE EXCEPTION 'PATCH_NOT_APPLIED'; END IF;
  EXECUTE n;
END
$mig$;