CREATE OR REPLACE FUNCTION public._finance_project_rates(_project_id uuid, _team_id uuid, _comp date)
 RETURNS TABLE(tax_rate numeric, variable_rate numeric, margin_target numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Tax is a single team-wide rate (Configurações Gerais): the copy stored per project is never used for tax.
  SELECT tr.tax_rate, coalesce(ps.variable_rate, tr.variable_rate),
         coalesce(pt.margin_target, ct.margin_target, ps.margin_target, tr.margin_target)
  FROM public._finance_team_rates(_team_id, _comp) tr
  LEFT JOIN LATERAL (
    SELECT s.variable_rate, s.margin_target FROM public.finance_project_settings s
    JOIN public.projects p ON p.id = s.project_id AND p.finance_preset_id IS NOT NULL
    WHERE s.project_id = _project_id
    ORDER BY (s.valid_from <= _comp) DESC, CASE WHEN s.valid_from <= _comp THEN s.valid_from END DESC NULLS LAST, s.valid_from ASC
    LIMIT 1
  ) ps ON true
  LEFT JOIN LATERAL (
    SELECT t.margin_target FROM public.finance_project_targets t
    WHERE t.project_id = _project_id AND t.valid_from <= _comp ORDER BY t.valid_from DESC LIMIT 1
  ) pt ON true
  LEFT JOIN LATERAL (
    SELECT t.margin_target FROM public.projects p JOIN public.finance_contract_type_targets t ON t.contract_type_id = p.contract_type_id
    WHERE p.id = _project_id AND t.valid_from <= _comp ORDER BY t.valid_from DESC LIMIT 1
  ) ct ON true
$function$;

COMMENT ON COLUMN public.finance_project_settings.tax_rate IS 'DEPRECATED: tax always comes from the team rate in force (finance_team_defaults via _finance_team_rates)';