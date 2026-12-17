CREATE OR REPLACE FUNCTION public._finance_operation_outside_live(_team uuid, _comp date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE g numeric; tax numeric; direct numeric; allocated numeric; share jsonb; details jsonb; rate numeric;
BEGIN
 SELECT coalesce((SELECT tax_rate FROM finance_team_defaults WHERE team_id=_team AND valid_from<=_comp ORDER BY valid_from DESC LIMIT 1),
   (SELECT tax_rate FROM finance_settings WHERE team_id=_team AND board_id IS NULL LIMIT 1),0.21) INTO rate;
 SELECT coalesce(sum(fr.gross_amount),0),coalesce(jsonb_agg(jsonb_build_object('id',fr.id,'kind','revenue','description',fr.description,'amount',fr.gross_amount)), '[]')
 INTO g,details FROM finance_revenues fr
 WHERE fr.team_id=_team AND date_trunc('month',fr.competence)::date=_comp
 AND NOT EXISTS(
   SELECT 1 FROM projects p
   WHERE p.team_id=_team
     AND p.id=coalesce(
       fr.project_id,
       public._finance_legacy_project(fr.board_id,_comp),
       (SELECT CASE WHEN count(DISTINCT lp.id)=1 THEN (array_agg(DISTINCT lp.id))[1] END
        FROM projects lp JOIN project_boards lpb ON lpb.project_id=lp.id
        WHERE lp.team_id=_team AND lpb.board_id=fr.board_id
          AND lpb.valid_from <= (date_trunc('month',fr.competence)+interval '1 month - 1 day')::date
          AND (lpb.valid_to IS NULL OR lpb.valid_to>=date_trunc('month',fr.competence)::date))
     )
 );
 tax:=round(g*rate,2);
 SELECT coalesce(sum(e.amount),0), details || coalesce(jsonb_agg(jsonb_build_object('id',e.id,'kind','expense','description',e.description,'amount',e.amount)), '[]')
 INTO direct,details FROM finance_expenses e WHERE e.team_id=_team AND e.allocation_method IS NULL
 AND date_trunc('month',e.competence)::date=_comp
 AND NOT EXISTS(SELECT 1 FROM projects p WHERE p.finance_enabled AND p.team_id=_team
 AND p.id=coalesce(e.project_id,public._finance_legacy_project(e.board_id,_comp)));
 share:=public._finance_team_cost_share(_team,_comp);
 IF coalesce((share->>'configured')::boolean,false) THEN
   SELECT round(coalesce((share->>'fixa')::numeric,0)+coalesce((share->>'operacional')::numeric,0)+coalesce((share->>'administrativa')::numeric,0)
    -coalesce(sum((x->>'fixa')::numeric+(x->>'operacional')::numeric+(x->>'administrativa')::numeric),0),2)
   INTO allocated FROM jsonb_array_elements(share->'projects') x
   WHERE EXISTS(SELECT 1 FROM projects p WHERE p.id=(x->>'id')::uuid AND p.finance_enabled);
 ELSE
   SELECT round(coalesce((SELECT sum(amount) FROM finance_expenses e WHERE e.team_id=_team AND e.allocation_method IS NOT NULL
     AND date_trunc('month',e.competence)::date=_comp),0)-coalesce(sum(a.amount) FILTER(WHERE public._finance_legacy_project(a.board_id,_comp) IS NOT NULL),0),2)
   INTO allocated FROM public._finance_allocations(_team,_comp,_comp) a;
 END IF;
 allocated := round(allocated + coalesce((public._finance_performance_cost_share(_team, _comp)->>'unallocated')::numeric, 0), 2);
 details := details || coalesce((
   SELECT jsonb_agg(jsonb_build_object('id', (x->>'cost_id') || '-' || (x->>'performance_id'), 'kind', 'performance_cost',
     'description', (x->>'cost_name') || ' · ' || (x->>'performance_name') || ' (sem projeto elegível)',
     'amount', (x->>'unallocated')::numeric))
   FROM jsonb_array_elements(public._finance_performance_cost_share(_team, _comp)->'performances') x
   WHERE (x->>'unallocated')::numeric <> 0
 ), '[]'::jsonb);
 RETURN jsonb_build_object('gross',round(g,2),'tax',tax,'direct_expenses',round(direct,2),'team_cost',0,'allocated_expenses',allocated,'sources',details);
END $function$;
REVOKE ALL ON FUNCTION public._finance_operation_outside_live(uuid,date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_team_revenue_summary_range(_team_id uuid, _from date, _to date)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  WITH base AS (
    SELECT fr.project_id, fr.gross_amount, date_trunc('month', fr.competence)::date m,
      CASE WHEN fr.project_id IS NOT NULL THEN fr.project_id ELSE (
        SELECT CASE WHEN count(DISTINCT lp.id) = 1 THEN (array_agg(DISTINCT lp.id))[1] END
        FROM projects lp JOIN project_boards lpb ON lpb.project_id = lp.id
        WHERE lp.team_id = _team_id AND lp.finance_enabled AND lpb.board_id = fr.board_id
          AND lpb.valid_from <= (date_trunc('month', fr.competence) + interval '1 month - 1 day')::date
          AND (lpb.valid_to IS NULL OR lpb.valid_to >= date_trunc('month', fr.competence)::date)
      ) END resolved_project_id,
      CASE WHEN fr.project_id IS NOT NULL THEN fr.project_id ELSE (
        SELECT CASE WHEN count(DISTINCT lp.id) = 1 THEN (array_agg(DISTINCT lp.id))[1] END
        FROM projects lp JOIN project_boards lpb ON lpb.project_id = lp.id
        WHERE lp.team_id = _team_id AND lpb.board_id = fr.board_id
          AND lpb.valid_from <= (date_trunc('month', fr.competence) + interval '1 month - 1 day')::date
          AND (lpb.valid_to IS NULL OR lpb.valid_to >= date_trunc('month', fr.competence)::date)
      ) END any_state_project_id
    FROM finance_revenues fr
    WHERE fr.team_id = _team_id
      AND date_trunc('month', fr.competence) BETWEEN date_trunc('month', _from) AND date_trunc('month', _to)
  ), r AS (
    SELECT b.project_id, b.m, sum(b.gross_amount) gross, count(*) n FROM base b
    WHERE NOT EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = coalesce(b.resolved_project_id, b.any_state_project_id)
        AND (p.is_pro_bono OR NOT p.finance_enabled)
    )
    GROUP BY 1, 2
  ), rt AS (
    SELECT r.*, coalesce((SELECT tax_rate FROM finance_team_defaults d WHERE d.team_id = _team_id AND d.valid_from <= r.m ORDER BY valid_from DESC LIMIT 1),
                         (SELECT tax_rate FROM finance_settings s WHERE s.team_id = _team_id AND s.board_id IS NULL LIMIT 1), 0.21) t
    FROM r
  ), rows AS (
    SELECT rt.project_id, coalesce(p.name, 'Sem projeto') name, sum(rt.gross) gross, sum(round(rt.gross * rt.t, 2)) tax,
           sum(rt.n) entries, coalesce(bool_or(p.finance_enabled), false) finance_enabled
    FROM rt LEFT JOIN projects p ON p.id = rt.project_id GROUP BY 1, 2
  ), cur AS (
    SELECT coalesce((SELECT tax_rate FROM finance_team_defaults WHERE team_id = _team_id AND valid_from <= date_trunc('month', _to)::date ORDER BY valid_from DESC LIMIT 1),
                    (SELECT tax_rate FROM finance_settings s WHERE s.team_id = _team_id AND s.board_id IS NULL LIMIT 1), 0.21) t
  )
  SELECT jsonb_build_object(
    'tax_rate', CASE WHEN coalesce((SELECT sum(gross) FROM rows), 0) > 0 THEN (SELECT sum(tax) / sum(gross) FROM rows) ELSE (SELECT t FROM cur) END,
    'gross', round(coalesce((SELECT sum(gross) FROM rows), 0), 2),
    'tax', round(coalesce((SELECT sum(tax) FROM rows), 0), 2),
    'entries', coalesce((SELECT sum(entries) FROM rows), 0),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', project_id, 'name', name, 'gross', round(gross, 2),
        'tax', round(tax, 2), 'entries', entries, 'finance_enabled', finance_enabled) ORDER BY project_id IS NULL, gross DESC) FROM rows), '[]'::jsonb))
$function$;