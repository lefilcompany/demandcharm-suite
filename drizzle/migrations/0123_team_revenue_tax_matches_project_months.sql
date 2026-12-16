CREATE OR REPLACE FUNCTION public.get_team_revenue_summary_range(_team_id uuid, _from date, _to date)
 RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH base AS (
    SELECT fr.project_id, fr.gross_amount, date_trunc('month', fr.competence)::date m,
      CASE WHEN fr.project_id IS NOT NULL THEN fr.project_id ELSE (
        SELECT CASE WHEN count(DISTINCT lp.id) = 1 THEN (array_agg(DISTINCT lp.id))[1] END
        FROM projects lp JOIN project_boards lpb ON lpb.project_id = lp.id
        WHERE lp.team_id = _team_id AND lp.finance_enabled AND lpb.board_id = fr.board_id
          AND lpb.valid_from <= (date_trunc('month', fr.competence) + interval '1 month - 1 day')::date
          AND (lpb.valid_to IS NULL OR lpb.valid_to >= date_trunc('month', fr.competence)::date)
      ) END resolved_project_id
    FROM finance_revenues fr
    WHERE fr.team_id = _team_id
      AND date_trunc('month', fr.competence) BETWEEN date_trunc('month', _from) AND date_trunc('month', _to)
  ), r AS (
    SELECT b.project_id, b.m, sum(b.gross_amount) gross FROM base b
    WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = b.resolved_project_id AND p.is_pro_bono)
    GROUP BY 1, 2
  ), rt AS (
    SELECT r.*, coalesce((SELECT tax_rate FROM finance_team_defaults d WHERE d.team_id = _team_id AND d.valid_from <= r.m ORDER BY d.valid_from DESC LIMIT 1),
                         (SELECT tax_rate FROM finance_settings s WHERE s.team_id = _team_id AND s.board_id IS NULL LIMIT 1), 0.21) t
    FROM r
  ), rows AS (
    SELECT rt.project_id, coalesce(p.name, 'Sem projeto') name, sum(rt.gross) gross, sum(round(rt.gross * rt.t, 2)) tax
    FROM rt LEFT JOIN projects p ON p.id = rt.project_id GROUP BY 1, 2
  ), cur AS (
    SELECT coalesce((SELECT tax_rate FROM finance_team_defaults WHERE team_id = _team_id AND valid_from <= date_trunc('month', _to)::date ORDER BY valid_from DESC LIMIT 1),
                    (SELECT tax_rate FROM finance_settings WHERE team_id = _team_id AND board_id IS NULL LIMIT 1), 0.21) t
  )
  SELECT jsonb_build_object(
    'tax_rate', CASE WHEN coalesce((SELECT sum(gross) FROM rows), 0) > 0 THEN (SELECT sum(tax) / sum(gross) FROM rows) ELSE (SELECT t FROM cur) END,
    'gross', round(coalesce((SELECT sum(gross) FROM rows), 0), 2),
    'tax', round(coalesce((SELECT sum(tax) FROM rows), 0), 2),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', project_id, 'name', name, 'gross', round(gross, 2)) ORDER BY project_id IS NULL, gross DESC) FROM rows), '[]'::jsonb))
$function$;
