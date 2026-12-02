CREATE OR REPLACE FUNCTION public.finance_team_hourly_cost(_team_id uuid, _month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _uid uuid := (SELECT auth.uid()); _r jsonb; m date := date_trunc('month', _month)::date; _detail boolean;
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  _detail := public.has_finance_permission(_uid, 'finance.view_employee_costs', _team_id, NULL);
  WITH people AS (SELECT DISTINCT user_id FROM public.finance_member_rate_versions WHERE team_id = _team_id AND valid_from <= m),
  c AS (SELECT mc.* FROM people p CROSS JOIN LATERAL public._finance_member_cost(_team_id, p.user_id, m) mc WHERE mc.productive_hours > 0)
  SELECT jsonb_build_object('competence', m,
    'hourly_cost', CASE WHEN _detail OR count(*) >= 2 THEN round(sum(monthly_cost) / nullif(sum(productive_hours), 0), 2) END,
    'people', count(*))
    INTO _r FROM c;
  RETURN coalesce(_r, jsonb_build_object('competence', NULL, 'hourly_cost', NULL, 'people', 0));
END $$;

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
  hrs AS (
    SELECT t.user_id, d.board_id, public._sp_month(t.started_at) m, sum(COALESCE(t.duration_seconds,0))/3600.0 h
    FROM public.demand_time_entries t JOIN public.demands d ON d.id = t.demand_id
    WHERE d.board_id IN (SELECT id FROM bs) AND t.started_at >= public._sp_month_start(_from) AND t.started_at < public._sp_month_start((date_trunc('month', _to) + interval '1 month')::date)
    GROUP BY 1,2,3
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
  UNION ALL
  SELECT NULL, NULL, p.m, NULL, NULL, p.board_id, bs.name, sum(p.h),
    CASE WHEN count(DISTINCT p.user_id) >= 2 THEN sum(COALESCE(p.cost,0)) END
  FROM priced p JOIN bs ON bs.id = p.board_id, detail WHERE NOT detail.ok AND detail.agg GROUP BY p.m, p.board_id, bs.name
$function$;