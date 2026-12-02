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
  sh AS (SELECT mm.m, public._finance_team_cost_share(_team_id, mm.m) s FROM mm),
  tot AS (SELECT sh.m, coalesce((s->>'fixa')::numeric,0) + coalesce((s->>'operacional')::numeric,0) + coalesce((s->>'administrativa')::numeric,0) amt,
                 coalesce((s->>'total_days')::int, 0) n FROM sh),
  pb AS (SELECT p.id, mm.m, public._finance_project_active_days(p.id, mm.m) days FROM projects p CROSS JOIN mm
         WHERE p.team_id = _team_id AND p.is_pro_bono AND p.finance_enabled),
  pbt AS (SELECT m, sum(days) d FROM pb GROUP BY m)
  SELECT pb.id, pb.m, CASE WHEN tot.n + pbt.d > 0 THEN round(tot.amt * pb.days / (tot.n + pbt.d), 2) ELSE 0 END
  FROM pb JOIN tot ON tot.m = pb.m JOIN pbt ON pbt.m = pb.m;
END $function$;
REVOKE ALL ON FUNCTION public.get_pro_bono_applicable_allocation(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pro_bono_applicable_allocation(uuid, date, date) TO authenticated;