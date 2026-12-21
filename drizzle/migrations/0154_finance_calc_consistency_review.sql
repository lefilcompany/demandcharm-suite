-- Revisão dos cálculos do financeiro (21/12/2026): correções de inconsistências encontradas na conferência.
-- 1) dias ativos seguem a situação escolhida na criação também nos dias anteriores ao cadastro (contrato retroativo);
-- 2) rateio aplicável do pró-bono calculado uma vez por mês (a consulta de 12 meses passava do limite de 8 s);
-- 3) horas das abas Pessoas e por quadro usam a mesma regra dos projetos (mês trabalhado, no máximo 16 h por dia);
-- 4) conferência de totais do fechamento compara custos lançados com o que foi distribuído em projetos e fora deles;
-- 5) o mês só termina na virada em São Paulo também no banco.


-- A situação registrada na criação vale desde o início do projeto: um projeto criado inativo com contrato retroativo
-- não recebe dias ativos (nem rateio) nos meses em que _project_active_in_month já o tratava como inativo.
CREATE OR REPLACE FUNCTION public._finance_project_active_days(_project_id uuid, _comp date)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH s AS (SELECT public._finance_project_start(_project_id) st)
  SELECT count(*)::int FROM generate_series(date_trunc('month', _comp)::date, (date_trunc('month', _comp) + interval '1 month - 1 day')::date, interval '1 day') d(day)
  CROSS JOIN LATERAL (SELECT ((d.day + interval '1 day')::timestamp AT TIME ZONE 'America/Sao_Paulo') e) b
  CROSS JOIN s
  WHERE s.st < b.e
    AND coalesce((SELECT h.status FROM project_status_history h WHERE h.project_id = _project_id AND (h.effective_at < b.e OR h.effective_at <= (SELECT p.created_at FROM projects p WHERE p.id = _project_id)) ORDER BY h.effective_at DESC, h.changed_at DESC LIMIT 1), 'active') = 'active'
$function$;

-- CTEs materializadas: embutida, a divisão dos custos gerais era refeita para cada linha e campo.
CREATE OR REPLACE FUNCTION public.get_pro_bono_applicable_allocation(_team_id uuid, _from date, _to date)
 RETURNS TABLE(project_id uuid, competence date, amount numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid());
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _to < _from OR _to > _from + interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  RETURN QUERY
  WITH mm AS (SELECT generate_series(date_trunc('month', _from), date_trunc('month', _to), interval '1 month')::date m),
  sh AS MATERIALIZED (SELECT mm.m, public._finance_team_cost_share(_team_id, mm.m) s FROM mm),
  tot AS MATERIALIZED (SELECT sh.m, coalesce((s->>'fixa')::numeric,0) + coalesce((s->>'operacional')::numeric,0) + coalesce((s->>'administrativa')::numeric,0) amt,
                 coalesce((s->>'total_days')::int, 0) n FROM sh),
  pb AS MATERIALIZED (SELECT p.id, mm.m, public._finance_project_active_days(p.id, mm.m) days FROM projects p CROSS JOIN mm
         WHERE p.team_id = _team_id AND p.is_pro_bono AND p.finance_enabled),
  pbt AS (SELECT m, sum(days) d FROM pb GROUP BY m)
  SELECT pb.id, pb.m, CASE WHEN tot.n + pbt.d > 0 THEN round(tot.amt * pb.days / (tot.n + pbt.d), 2) ELSE 0 END
  FROM pb JOIN tot ON tot.m = pb.m JOIN pbt ON pbt.m = pb.m;
END $function$;

CREATE OR REPLACE FUNCTION public.get_finance_people(_team_id uuid, _from date, _to date)
 RETURNS TABLE(user_id uuid, full_name text, competence date, monthly_cost numeric, productive_hours numeric, board_id uuid, board_name text, hours numeric, cost numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT auth.uid() uid),
  detail AS (SELECT public.has_finance_permission(me.uid, 'finance.view_employee_costs', _team_id) ok,
                    public.has_finance_permission(me.uid, 'finance.view_cost_details', _team_id) agg FROM me),
  months AS (SELECT generate_series(date_trunc('month', _from)::date, date_trunc('month', _to)::date, interval '1 month')::date AS m),
  bs AS (SELECT b.id, b.name FROM public.boards b, me WHERE b.team_id = _team_id AND public.can_view_finance_board(me.uid, _team_id, b.id)),
  -- Externos do cliente ficam fora do financeiro.
  ext AS (SELECT tm.user_id FROM public.team_members tm WHERE tm.team_id = _team_id AND tm.member_kind = 'client_external'),
  -- Mesma regra dos projetos (_finance_time_slices): hora conta no mês trabalhado, no máximo 16 h por dia por timer e por pessoa.
  hrs AS (
    SELECT s.user_id, d.board_id, months.m, sum(s.hours) h
    FROM months CROSS JOIN LATERAL public._finance_time_slices(_team_id, months.m) s
    JOIN public.demands d ON d.id = s.demand_id
    WHERE d.board_id IN (SELECT id FROM bs)
      AND NOT EXISTS (SELECT 1 FROM ext WHERE ext.user_id = s.user_id)
    GROUP BY 1,2,3 HAVING sum(s.hours) > 0
  ),
  priced AS (
    SELECT h.*, mc.monthly_cost, mc.productive_hours,
      CASE WHEN mc.productive_hours > 0 THEN h.h * mc.monthly_cost / mc.productive_hours END cost
    FROM hrs h LEFT JOIN LATERAL public._finance_member_cost(_team_id, h.user_id, h.m) mc ON true
  )
  SELECT p.user_id, pr.full_name, p.m, p.monthly_cost, p.productive_hours, p.board_id, bs.name, p.h, p.cost
  FROM priced p JOIN bs ON bs.id = p.board_id LEFT JOIN public.profiles pr ON pr.id = p.user_id, detail WHERE detail.ok
  UNION ALL
  SELECT c.user_id, pr.full_name, c.competence, c.monthly_cost, c.productive_hours, NULL, NULL, 0, NULL
  FROM public.finance_employee_costs c JOIN months ON months.m = c.competence LEFT JOIN public.profiles pr ON pr.id = c.user_id, detail
  WHERE detail.ok AND c.team_id = _team_id AND NOT EXISTS (SELECT 1 FROM hrs WHERE hrs.user_id = c.user_id AND hrs.m = c.competence)
    AND NOT EXISTS (SELECT 1 FROM ext WHERE ext.user_id = c.user_id)
  UNION ALL
  SELECT NULL, NULL, p.m, NULL, NULL, p.board_id, bs.name, sum(p.h),
    CASE WHEN count(DISTINCT p.user_id) >= 2 THEN sum(COALESCE(p.cost,0)) END
  FROM priced p JOIN bs ON bs.id = p.board_id, detail WHERE NOT detail.ok AND detail.agg GROUP BY p.m, p.board_id, bs.name
$function$;

CREATE OR REPLACE FUNCTION public._finance_overview_all(_team_id uuid, _from date, _to date)
 RETURNS TABLE(board_id uuid, board_name text, competence date, gross numeric, tax numeric, direct_expenses numeric, allocated_expenses numeric, team_cost numeric, hours_realized numeric, hours_planned numeric, hours_without_cost numeric, margin_target numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH months AS (SELECT generate_series(date_trunc('month', _from)::date, date_trunc('month', _to)::date, interval '1 month')::date AS m),
  bs AS (SELECT b.id, b.name FROM public.boards b WHERE b.team_id = _team_id),
  pbm0 AS (
    SELECT DISTINCT pb.project_id, pb.board_id, months.m FROM months
    JOIN public.project_boards pb ON pb.team_id = _team_id AND pb.valid_from <= (months.m + interval '1 month - 1 day')::date
      AND (pb.valid_to IS NULL OR pb.valid_to >= months.m)
  ),
  -- chave única: projeto inativo o mês inteiro fica fora de receita, custos, pessoal e rateio do quadro
  pbm AS MATERIALIZED (SELECT x.* FROM pbm0 x WHERE NOT public._finance_project_off(x.project_id, x.m)),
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
             FROM pbm0 x WHERE x.board_id = r.board_id AND x.m = date_trunc('month', r.competence)::date))
          AND (pp.is_pro_bono OR NOT pp.finance_enabled OR public._finance_project_off(pp.id, date_trunc('month', r.competence)::date)))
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
  -- Horas realizadas pela mesma regra dos projetos (_finance_time_slices), não mais pela duração bruta no mês de início.
  hrs AS (
    SELECT d.board_id, months.m, s.user_id, sum(s.hours) h
    FROM months CROSS JOIN LATERAL public._finance_time_slices(_team_id, months.m) s
    JOIN public.demands d ON d.id = s.demand_id
    WHERE d.board_id IN (SELECT id FROM bs)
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

CREATE OR REPLACE FUNCTION public._finance_close_checklist(_team_id uuid, _month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE m date := date_trunc('month', _month)::date; e date := (date_trunc('month', _month) + interval '1 month - 1 day')::date;
  ts_from timestamptz := public._sp_month_start(date_trunc('month', _month)::date);
  ts_to timestamptz := public._sp_month_start((date_trunc('month', _month) + interval '1 month')::date);
  _running int; _uncls int; _norev int; _nocost int; _nocost_h numeric; _badscope int; _unalloc_n int; _unalloc numeric;
  _exp_total numeric; _exp_dist numeric; _surplus numeric; _noincome int;
  d_running jsonb; d_uncls jsonb; d_norev jsonb; d_nocost jsonb; d_badscope jsonb; d_unalloc jsonb; d_noincome jsonb;
  _share jsonb; _perf jsonb; _staff jsonb; _outside jsonb; _p_direct numeric; _p_general numeric; _p_perf numeric;
  _src_direct numeric; _df_direct numeric; _df_general numeric; _df_perf numeric; d_totals jsonb;
BEGIN
  SELECT count(*), coalesce(jsonb_agg(jsonb_build_object('label', coalesce(p.full_name,'Colaborador'), 'detail', coalesce(d.title,'Demanda') || ' · ' || b.name, 'value', to_char(t.started_at AT TIME ZONE 'America/Sao_Paulo','DD/MM HH24:MI')) ORDER BY t.started_at), '[]')
    INTO _running, d_running
    FROM public.demand_time_entries t JOIN public.demands d ON d.id = t.demand_id JOIN public.boards b ON b.id = d.board_id
    LEFT JOIN public.profiles p ON p.id = t.user_id
    WHERE b.team_id = _team_id AND t.ended_at IS NULL AND t.started_at < ts_to;
  SELECT count(*), coalesce(jsonb_agg(jsonb_build_object('label', coalesce(nullif(btrim(x.description),''),'(sem descrição)'), 'detail', coalesce(nullif(btrim(x.category),''),'(sem categoria)'), 'value', x.amount::text, 'kind','money')), '[]')
    INTO _uncls, d_uncls FROM public.finance_expenses x WHERE x.team_id = _team_id AND x.competence BETWEEN m AND e
    AND (coalesce(btrim(x.category), '') = '' OR coalesce(btrim(x.description), '') = '');
  SELECT count(*), coalesce(jsonb_agg(jsonb_build_object('label', coalesce(b.name,'Sem quadro'), 'detail', to_char(r.competence,'MM/YYYY'), 'value', null)), '[]')
    INTO _norev, d_norev FROM public.finance_revenues r LEFT JOIN public.boards b ON b.id = r.board_id
    WHERE r.team_id = _team_id AND r.competence BETWEEN m AND e AND r.gross_amount = 0;
  -- Horas pela regra dos projetos (mês trabalhado, 16 h por dia); externos do cliente ficam fora do financeiro.
  WITH s AS (
    SELECT sl.user_id, sum(sl.hours) h
    FROM public._finance_time_slices(_team_id, m) sl
    WHERE coalesce(public._finance_member_kind(_team_id, sl.user_id, m), '') <> 'client_external'
      AND NOT EXISTS (SELECT 1 FROM public._finance_member_cost(_team_id, sl.user_id, m) x WHERE x.monthly_cost IS NOT NULL)
    GROUP BY 1 HAVING sum(sl.hours) > 0)
  SELECT count(*), coalesce(sum(s.h), 0),
    coalesce(jsonb_agg(jsonb_build_object('label', coalesce(p.full_name,'Colaborador'), 'detail', CASE WHEN tm.id IS NULL THEN 'fora da equipe' END,
      'value', round(coalesce(s.h,0), 2)::text, 'kind','hours', 'user_id', s.user_id, 'month', to_char(m, 'YYYY-MM')) ORDER BY s.h DESC), '[]')
    INTO _nocost, _nocost_h, d_nocost FROM s LEFT JOIN public.profiles p ON p.id = s.user_id
    LEFT JOIN public.team_members tm ON tm.team_id = _team_id AND tm.user_id = s.user_id;
  SELECT count(*), coalesce(jsonb_agg(jsonb_build_object('label', coalesce(nullif(btrim(x.description),''),'Despesa'), 'detail', 'Filtro de quadros vazio ou de fora da equipe', 'value', x.amount::text, 'kind','money')), '[]')
    INTO _badscope, d_badscope FROM public.finance_expenses x WHERE x.team_id = _team_id AND x.board_id IS NULL AND x.competence BETWEEN m AND e
    AND x.allocation_board_ids IS NOT NULL AND (cardinality(x.allocation_board_ids) = 0 OR EXISTS (
      SELECT 1 FROM unnest(x.allocation_board_ids) bid WHERE NOT EXISTS (SELECT 1 FROM public.boards b WHERE b.id = bid AND b.team_id = _team_id)));
  WITH a AS (SELECT expense_id, sum(amount) s FROM public._finance_allocations(_team_id, m, e) GROUP BY 1)
  SELECT count(*), coalesce(sum(x.amount - coalesce(a.s, 0)), 0),
    coalesce(jsonb_agg(jsonb_build_object('label', coalesce(nullif(btrim(x.description),''),'Despesa'), 'detail', 'Parte não distribuída', 'value', round(x.amount - coalesce(a.s,0), 2)::text, 'kind','money'))
      FILTER (WHERE x.amount - coalesce(a.s, 0) > 0.004), '[]')
    INTO _unalloc_n, _unalloc, d_unalloc
    FROM public.finance_expenses x LEFT JOIN a ON a.expense_id = x.id
    WHERE x.team_id = _team_id AND x.board_id IS NULL AND x.competence BETWEEN m AND e AND x.amount - coalesce(a.s, 0) > 0.004;
  WITH a AS (SELECT expense_id, sum(amount) s FROM public._finance_allocations(_team_id, m, e) GROUP BY 1)
  SELECT coalesce(sum(a.s - x.amount), 0) INTO _surplus
    FROM public.finance_expenses x JOIN a ON a.expense_id = x.id
    WHERE x.team_id = _team_id AND x.board_id IS NULL AND x.competence BETWEEN m AND e AND a.s - x.amount > 0.004;
  SELECT coalesce(sum(amount), 0) INTO _exp_total FROM public.finance_expenses WHERE team_id = _team_id AND competence BETWEEN m AND e;
  SELECT coalesce(sum(o.direct_expenses + o.allocated_expenses), 0), count(*) FILTER (WHERE o.gross = 0 AND (o.team_cost + o.direct_expenses + o.allocated_expenses) > 0 AND NOT public._finance_board_pro_bono_only(o.board_id)),
    coalesce(jsonb_agg(jsonb_build_object('label', coalesce(b.name,'Quadro'), 'detail', 'Custo sem receita', 'value', round(o.team_cost + o.direct_expenses + o.allocated_expenses, 2)::text, 'kind','money'))
      FILTER (WHERE o.gross = 0 AND (o.team_cost + o.direct_expenses + o.allocated_expenses) > 0 AND NOT public._finance_board_pro_bono_only(o.board_id)), '[]')
    INTO _exp_dist, _noincome, d_noincome FROM public._finance_overview_all(_team_id, m, e) o LEFT JOIN public.boards b ON b.id = o.board_id;
  -- Conferência dos totais: cada custo lançado (gerais, por performance e diretos) precisa aparecer nos meses dos
  -- projetos — os mesmos valores que o fechamento fotografa — ou em "fora dos projetos". Custos gerais e por
  -- performance não são linhas de finance_expenses, por isso não se compara mais com o total daquela tabela.
  _share := public._finance_team_cost_share(_team_id, m);
  _perf := public._finance_performance_cost_share(_team_id, m);
  SELECT coalesce(jsonb_agg(to_jsonb(st)), '[]'::jsonb) INTO _staff FROM public._finance_project_staffing(_team_id, m) st;
  _outside := public._finance_operation_outside_live(_team_id, m);
  SELECT coalesce(sum((x.d->>'direct_expenses')::numeric), 0),
         coalesce(sum((x.d->>'alloc_fixed')::numeric + (x.d->>'alloc_operational')::numeric + (x.d->>'alloc_admin')::numeric), 0),
         coalesce(sum((x.d->>'alloc_performance')::numeric), 0)
    INTO _p_direct, _p_general, _p_perf
    FROM (SELECT public._finance_project_month_live(p.id, m, _share, _staff, _perf) d
          FROM public.projects p WHERE p.team_id = _team_id AND p.finance_enabled) x;
  -- despesa direta de projeto inativo o mês inteiro não conta em lugar nenhum (chave única), então sai da origem também
  SELECT coalesce(sum(x.amount), 0) INTO _src_direct FROM public.finance_expenses x
    WHERE x.team_id = _team_id AND x.allocation_method IS NULL AND x.competence BETWEEN m AND e
      AND NOT (x.project_id IS NOT NULL AND public._finance_project_off(x.project_id, m));
  _df_direct := round(_src_direct - _p_direct - coalesce((_outside->>'direct_expenses')::numeric, 0), 2);
  _df_perf := round(coalesce((_perf->>'total')::numeric, 0) - _p_perf - coalesce((_perf->>'unallocated')::numeric, 0), 2);
  _df_general := CASE WHEN coalesce((_share->>'configured')::boolean, false) THEN
      round(coalesce((_share->>'fixa')::numeric, 0) + coalesce((_share->>'operacional')::numeric, 0) + coalesce((_share->>'administrativa')::numeric, 0)
        - _p_general - (coalesce((_outside->>'allocated_expenses')::numeric, 0) - coalesce((_perf->>'unallocated')::numeric, 0)), 2)
    ELSE 0 END;
  SELECT coalesce(jsonb_agg(jsonb_build_object('label', t.label, 'detail', 'Lançado menos distribuído', 'value', t.v::text, 'kind', 'money')), '[]'::jsonb)
    INTO d_totals FROM (VALUES ('Custos diretos', _df_direct), ('Custos gerais da equipe', _df_general), ('Custos por performance', _df_perf)) t(label, v)
    WHERE abs(t.v) > 0.01;
  RETURN jsonb_build_array(
    jsonb_build_object('code','running_timers','severity','block','count',_running,'amount',null,'details',d_running),
    jsonb_build_object('code','unclassified_expenses','severity','block','count',_uncls,'amount',null,'details',d_uncls),
    jsonb_build_object('code','revenue_without_value','severity','warn','count',_norev,'amount',null,'details',d_norev),
    jsonb_build_object('code','hours_without_cost','severity','block','count',_nocost,'amount',round(_nocost_h, 2),'details',d_nocost),
    jsonb_build_object('code','incomplete_allocations','severity','block','count',_badscope,'amount',null,'details',d_badscope),
    jsonb_build_object('code','unallocated_amount','severity','block','count',_unalloc_n,'amount',round(_unalloc, 2),'details',d_unalloc),
    jsonb_build_object('code','totals_mismatch','severity','block','count',jsonb_array_length(d_totals),'amount',round(_df_direct + _df_general + _df_perf, 2),'details',d_totals),
    jsonb_build_object('code','boards_without_revenue','severity','warn','count',_noincome,'amount',null,'details',d_noincome)
  );
END $function$;

-- O mês só termina na virada em São Paulo (mesmo corte das telas); em UTC ele "terminava" 3 horas antes.
CREATE OR REPLACE FUNCTION public.finance_close_period(_team_id uuid, _month date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _me uuid := auth.uid(); m date := date_trunc('month', _month)::date; e date := (date_trunc('month', _month) + interval '1 month - 1 day')::date;
  _chk jsonb; _id uuid; _totals jsonb; _operation jsonb;
BEGIN
  IF NOT public.has_finance_permission(_me, 'finance.close_period', _team_id, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF m >= public._sp_month(now()) THEN RAISE EXCEPTION 'PERIOD_NOT_ENDED'; END IF;
  IF EXISTS (SELECT 1 FROM public.finance_periods WHERE team_id = _team_id AND competence = m) THEN RAISE EXCEPTION 'PERIOD_ALREADY_CLOSED'; END IF;
  _chk := public._finance_close_checklist(_team_id, m);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_chk) i WHERE i->>'severity' = 'block' AND (i->>'count')::int > 0) THEN
    RAISE EXCEPTION 'CHECKLIST_BLOCKED';
  END IF;
  _operation := public._finance_operation_outside_live(_team_id, m); PERFORM public.finance_freeze_member_costs(_team_id, m);
  SELECT jsonb_build_object('gross', sum(gross), 'tax', sum(tax), 'direct_expenses', sum(direct_expenses), 'allocated_expenses', sum(allocated_expenses), 'team_cost', sum(team_cost), 'hours_realized', sum(hours_realized))
    INTO _totals FROM public._finance_overview_all(_team_id, m, e);
  INSERT INTO public.finance_periods(team_id, competence, settings, checklist, totals, closed_by, operation_data)
  VALUES (_team_id, m,
    jsonb_build_object('settings', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM public.finance_settings s WHERE s.team_id = _team_id), '[]'::jsonb),
      'expenses', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'board_id', x.board_id, 'amount', x.amount, 'allocation_method', x.allocation_method, 'hours_weight', x.hours_weight, 'allocation_board_ids', x.allocation_board_ids))
        FROM public.finance_expenses x WHERE x.team_id = _team_id AND x.competence BETWEEN m AND e), '[]'::jsonb)),
    _chk, _totals, _me, _operation) RETURNING id INTO _id;
  INSERT INTO public.finance_period_snapshots(period_id, team_id, board_id, board_name, competence, gross, tax, direct_expenses, allocated_expenses, team_cost, hours_realized, hours_planned, hours_without_cost, margin_target, allocations)
  SELECT _id, _team_id, o.board_id, o.board_name, m, o.gross, o.tax, o.direct_expenses, o.allocated_expenses, o.team_cost, o.hours_realized, o.hours_planned, o.hours_without_cost, o.margin_target,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('expense_id', a.expense_id, 'amount', a.amount, 'share', a.share)) FROM public._finance_allocations(_team_id, m, e) a WHERE a.board_id = o.board_id), '[]'::jsonb)
  FROM public._finance_overview_all(_team_id, m, e) o;
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, after_data)
  VALUES (_team_id, _me, 'close', 'finance_periods', _id, jsonb_build_object('competence', m, 'totals', _totals));
  RETURN _id;
END $function$;
