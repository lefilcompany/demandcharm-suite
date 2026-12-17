-- The per-month cost splits were inlined by the planner: each reference to the jsonb result (and the WHERE evaluated for
-- every project element) re-ran _finance_performance_cost_share. With performance costs registered the 12-month board
-- overview passed the 8 s statement timeout. MATERIALIZED computes each split once per month. No change in results.
CREATE OR REPLACE FUNCTION public._finance_overview_all(_team_id uuid, _from date, _to date)
 RETURNS TABLE(board_id uuid, board_name text, competence date, gross numeric, tax numeric, direct_expenses numeric, allocated_expenses numeric, team_cost numeric, hours_realized numeric, hours_planned numeric, hours_without_cost numeric, margin_target numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH months AS (SELECT generate_series(date_trunc('month', _from)::date, date_trunc('month', _to)::date, interval '1 month')::date AS m),
  bs AS (SELECT b.id, b.name FROM public.boards b WHERE b.team_id = _team_id),
  pbm AS (
    SELECT DISTINCT pb.project_id, pb.board_id, months.m FROM months
    JOIN public.project_boards pb ON pb.team_id = _team_id AND pb.valid_from <= (months.m + interval '1 month - 1 day')::date
      AND (pb.valid_to IS NULL OR pb.valid_to >= months.m)
  ),
  pbn AS (SELECT project_id, m, count(*) n FROM pbm GROUP BY 1, 2),
  -- projeto financeiro único de cada quadro no mês (mesma regra de _finance_legacy_project), calculado uma vez
  one AS MATERIALIZED (
    SELECT pbm.board_id, pbm.m, CASE WHEN count(DISTINCT pbm.project_id) = 1 THEN (array_agg(DISTINCT pbm.project_id))[1] END project_id
    FROM pbm JOIN public.projects p ON p.id = pbm.project_id AND p.finance_enabled
    GROUP BY 1, 2
  ),
  tgt_p AS MATERIALIZED (
    SELECT x.project_id, x.m, r.margin_target
    FROM (SELECT DISTINCT project_id, m FROM one WHERE project_id IS NOT NULL) x
    CROSS JOIN LATERAL public._finance_project_rates(x.project_id, _team_id, x.m) r
  ),
  tgt_t AS MATERIALIZED (SELECT months.m, r.margin_target FROM months CROSS JOIN LATERAL public._finance_team_rates(_team_id, months.m) r),
  rev0 AS (
    SELECT r.board_id, date_trunc('month', r.competence)::date m, r.gross_amount gross,
      r.gross_amount * trl.tax_rate tax,
      r.gross_amount * COALESCE(trl.variable_rate, 0) var
    FROM public.finance_revenues r
    CROSS JOIN LATERAL public._finance_project_rates(public._finance_legacy_project(r.board_id, date_trunc('month', r.competence)::date), _team_id, date_trunc('month', r.competence)::date) trl
    WHERE r.team_id = _team_id AND r.project_id IS NULL AND r.board_id IN (SELECT id FROM bs)
      AND r.competence BETWEEN date_trunc('month', _from)::date AND _to
      -- quadro de um único projeto pró-bono ou com o financeiro desligado: o faturamento antigo fica fora, como no faturamento geral da equipe
      AND NOT EXISTS (
        SELECT 1 FROM public.projects pp
        WHERE pp.id = COALESCE(
            public._finance_legacy_project(r.board_id, date_trunc('month', r.competence)::date),
            (SELECT CASE WHEN count(DISTINCT x.project_id) = 1 THEN (array_agg(DISTINCT x.project_id))[1] END
             FROM pbm x WHERE x.board_id = r.board_id AND x.m = date_trunc('month', r.competence)::date))
          AND (pp.is_pro_bono OR NOT pp.finance_enabled))
    UNION ALL
    SELECT pbm.board_id, pbm.m, r.gross_amount / pbn.n, r.gross_amount / pbn.n * tr.tax_rate, r.gross_amount / pbn.n * COALESCE(tr.variable_rate, 0)
    FROM public.finance_revenues r
    JOIN pbm ON pbm.project_id = r.project_id AND pbm.m = date_trunc('month', r.competence)::date
    JOIN pbn ON pbn.project_id = r.project_id AND pbn.m = pbm.m
    JOIN public.projects pp ON pp.id = pbm.project_id AND NOT pp.is_pro_bono AND pp.finance_enabled
    CROSS JOIN LATERAL public._finance_project_rates(pbm.project_id, _team_id, pbm.m) tr
    WHERE r.team_id = _team_id AND r.project_id IS NOT NULL
      AND r.competence BETWEEN date_trunc('month', _from)::date AND _to
  ),
  rev AS (SELECT board_id, m, sum(gross) gross, sum(tax) tax, sum(var) var FROM rev0 GROUP BY 1, 2),
  exp0 AS (
    SELECT pbm.board_id, pbm.m, sum(e.amount / pbn.n) amt
    FROM public.finance_expenses e
    JOIN pbm ON pbm.project_id = e.project_id AND pbm.m = date_trunc('month', e.competence)::date
    JOIN pbn ON pbn.project_id = e.project_id AND pbn.m = pbm.m
    WHERE e.team_id = _team_id AND e.project_id IS NOT NULL AND e.allocation_method IS NULL
      AND e.competence BETWEEN date_trunc('month', _from)::date AND _to
    GROUP BY 1, 2
    UNION ALL
    SELECT pbm.board_id, pbm.m, sum(e.amount / pbn.n) amt
    FROM public.finance_expenses e
    JOIN pbm ON pbm.project_id = public._finance_legacy_project(e.board_id, date_trunc('month', e.competence)::date)
      AND pbm.m = date_trunc('month', e.competence)::date
    JOIN pbn ON pbn.project_id = pbm.project_id AND pbn.m = pbm.m
    WHERE e.team_id = _team_id AND e.project_id IS NULL AND e.board_id IN (SELECT id FROM bs) AND e.allocation_method IS NULL
      AND e.competence BETWEEN date_trunc('month', _from)::date AND _to
    GROUP BY 1, 2
    UNION ALL
    SELECT e.board_id, date_trunc('month', e.competence)::date m, sum(e.amount) amt
    FROM public.finance_expenses e
    WHERE e.team_id = _team_id AND e.project_id IS NULL AND e.board_id IN (SELECT id FROM bs) AND e.allocation_method IS NULL
      AND public._finance_legacy_project(e.board_id, date_trunc('month', e.competence)::date) IS NULL
      AND e.competence BETWEEN date_trunc('month', _from)::date AND _to
    GROUP BY 1, 2
  ),
  exp AS (SELECT board_id, m, sum(amt) amt FROM exp0 GROUP BY 1, 2),
  share AS MATERIALIZED (
    SELECT months.m, public._finance_team_cost_share(_team_id, months.m) s FROM months
  ),
  performance_share AS MATERIALIZED (
    SELECT months.m, public._finance_performance_cost_share(_team_id, months.m) s FROM months
  ),
  pc AS (
    SELECT pbm.board_id, sh.m, sum((pr->>'amount')::numeric / pbn.n) amt
    FROM performance_share sh
    CROSS JOIN LATERAL jsonb_array_elements(sh.s->'projects') pr
    JOIN pbm ON pbm.project_id = (pr->>'id')::uuid AND pbm.m = sh.m
    JOIN pbn ON pbn.project_id = pbm.project_id AND pbn.m = sh.m
    WHERE (sh.s->>'configured')::boolean
    GROUP BY 1, 2
  ),
  tc AS (
    SELECT pbm.board_id, sh.m,
      sum(((pr->>'fixa')::numeric + (pr->>'operacional')::numeric + (pr->>'administrativa')::numeric) / pbn.n) amt
    FROM share sh
    CROSS JOIN LATERAL jsonb_array_elements(sh.s->'projects') pr
    JOIN pbm ON pbm.project_id = (pr->>'id')::uuid AND pbm.m = sh.m
    JOIN pbn ON pbn.project_id = pbm.project_id AND pbn.m = sh.m
    WHERE (sh.s->>'configured')::boolean AND (sh.s->>'active_projects')::int > 0
    GROUP BY 1, 2
  ),
  alloc0 AS (
    SELECT a.board_id, a.competence m, sum(a.amount) amt FROM public._finance_allocations(_team_id, _from, _to) a
    WHERE NOT EXISTS (SELECT 1 FROM share sh WHERE sh.m = a.competence AND (sh.s->>'configured')::boolean)
      AND NOT EXISTS (SELECT 1 FROM public.projects pp WHERE pp.id = public._finance_legacy_project(a.board_id, a.competence) AND pp.is_pro_bono)
    GROUP BY 1, 2
    UNION ALL SELECT board_id, m, amt FROM tc
    UNION ALL SELECT board_id, m, amt FROM pc
  ),
  alloc AS (SELECT board_id, m, sum(amt) amt FROM alloc0 GROUP BY 1, 2),
  hrs AS (
    SELECT d.board_id, public._sp_month(t.started_at) m, t.user_id, sum(COALESCE(t.duration_seconds, 0)) / 3600.0 h
    FROM public.demand_time_entries t JOIN public.demands d ON d.id = t.demand_id
    WHERE d.board_id IN (SELECT id FROM bs) AND t.started_at >= public._sp_month_start(_from) AND t.started_at < public._sp_month_start((date_trunc('month', _to) + interval '1 month')::date)
    GROUP BY 1, 2, 3
  ),
  staff AS MATERIALIZED (
    SELECT months.m, st.* FROM months CROSS JOIN LATERAL public._finance_project_staffing(_team_id, months.m) st
  ),
  scost AS (
    SELECT pbm.board_id, s.m, sum(coalesce(s.monthly_cost, 0) * s.share / pbn.n) cost
    FROM staff s JOIN pbm ON pbm.project_id = s.project_id AND pbm.m = s.m
    JOIN pbn ON pbn.project_id = s.project_id AND pbn.m = s.m
    GROUP BY 1, 2
  ),
  hsum AS (SELECT board_id, m, sum(h) h_total FROM hrs GROUP BY 1, 2),
  cost AS (
    SELECT coalesce(sc.board_id, hs.board_id) board_id, coalesce(sc.m, hs.m) m,
      coalesce(hs.h_total, 0) h_total, coalesce(sc.cost, 0) cost, 0::numeric h_missing
    FROM scost sc FULL JOIN hsum hs ON hs.board_id = sc.board_id AND hs.m = sc.m
  ),
  plan AS (
    SELECT d.board_id, public._sp_month(d.created_at) m, sum(COALESCE(s.estimated_hours, s.hours_max, 0)) h
    FROM public.demands d JOIN public.services s ON s.id = d.service_id
    WHERE d.board_id IN (SELECT id FROM bs) AND d.archived = false
      AND d.created_at >= public._sp_month_start(_from) AND d.created_at < public._sp_month_start((date_trunc('month', _to) + interval '1 month')::date)
    GROUP BY 1, 2
  )
  SELECT bs.id, bs.name, months.m,
    COALESCE(rev.gross, 0), COALESCE(rev.tax, 0), COALESCE(exp.amt, 0) + round(COALESCE(rev.var, 0), 2), COALESCE(alloc.amt, 0),
    COALESCE(cost.cost, 0), COALESCE(cost.h_total, 0), COALESCE(plan.h, 0), COALESCE(cost.h_missing, 0),
    -- Meta do quadro: a do projeto financeiro único do quadro no mês (ajuste do projeto, tipo de contrato, perfil copiado)
    -- e, sem projeto único, o padrão da equipe em vigor — a mesma precedência das telas por projeto.
    COALESCE((SELECT margin_target FROM public.finance_settings fs WHERE fs.team_id = _team_id AND fs.board_id = bs.id),
             (SELECT t.margin_target FROM one o JOIN tgt_p t ON t.project_id = o.project_id AND t.m = o.m WHERE o.board_id = bs.id AND o.m = months.m),
             (SELECT t.margin_target FROM tgt_t t WHERE t.m = months.m),
             0.40)
  FROM bs CROSS JOIN months
  LEFT JOIN rev ON rev.board_id = bs.id AND rev.m = months.m
  LEFT JOIN exp ON exp.board_id = bs.id AND exp.m = months.m
  LEFT JOIN alloc ON alloc.board_id = bs.id AND alloc.m = months.m
  LEFT JOIN cost ON cost.board_id = bs.id AND cost.m = months.m
  LEFT JOIN plan ON plan.board_id = bs.id AND plan.m = months.m
$function$;
