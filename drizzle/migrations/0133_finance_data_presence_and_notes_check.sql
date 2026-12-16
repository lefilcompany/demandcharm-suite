-- Demanda 04 (reunião de 16/12/2026 11h43): validar impostos e resultados consolidados.
-- Aditivo: nenhum valor muda. O mês do projeto passa a informar QUANTOS lançamentos existem (faturamento, custos diretos)
-- e quantas pessoas estão alocadas, para as telas separarem dado ausente de valor zerado; o faturamento geral informa
-- a quantidade de notas e o imposto por projeto, para a conferência "notas × resultado dos projetos".

CREATE OR REPLACE FUNCTION public._finance_project_month_live(_project_id uuid, _competence date, _share_in jsonb DEFAULT NULL::jsonb, _staff_in jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
DECLARE
  _comp date := date_trunc('month', _competence)::date;
  _end date := (date_trunc('month', _competence) + interval '1 month - 1 day')::date;
  _p record;
  _boards uuid[]; _gross numeric; _tax numeric; _direct numeric; _fixa numeric; _oper numeric; _adm numeric;
  _hours numeric; _cost numeric; _miss_h numeric; _miss_p int; _status text; _tax_rate numeric; _target numeric; _var numeric;
  _share jsonb; _n int; _active boolean;
  _alloc_status text; _alloc_missing jsonb; _alloc_days int; _in_share boolean := false;
  _ded numeric; _shr numeric; _ded_n int; _shr_n int; _rev_n int; _dir_n int; _people_n int; _tech numeric; _third numeric; _travel numeric; _events numeric; _materials numeric;
BEGIN
  SELECT id, team_id, name, finance_enabled, unit_external_id, integration_key, is_pro_bono INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT r.tax_rate, r.variable_rate, r.margin_target INTO _tax_rate, _var, _target FROM public._finance_project_rates(_p.id, _p.team_id, _comp) r;

  SELECT coalesce(array_agg(DISTINCT board_id), '{}') INTO _boards FROM project_boards
    WHERE project_id = _project_id AND valid_from <= _end AND (valid_to IS NULL OR valid_to >= _comp);

  SELECT coalesce(sum(gross_amount), 0), count(*) INTO _gross, _rev_n
    FROM finance_revenues WHERE team_id = _p.team_id AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND public._finance_legacy_project(board_id, _comp) = _project_id));
  IF _p.is_pro_bono THEN _gross := 0; END IF;
  _tax := _gross * _tax_rate;
  SELECT coalesce(sum(amount), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'tecnologia'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'terceiros'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'viagens'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'eventos'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'materiais'), 0), count(*)
    INTO _direct, _tech, _third, _travel, _events, _materials, _dir_n FROM finance_expenses
    WHERE team_id = _p.team_id AND allocation_method IS NULL AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND public._finance_legacy_project(board_id, _comp) = _project_id));

  _share := coalesce(_share_in, public._finance_team_cost_share(_p.team_id, _comp));
  _active := public._project_active_in_month(_project_id, _comp);
  IF (_share->>'configured')::boolean THEN
    _n := (_share->>'active_projects')::int;
    SELECT coalesce((pr->>'fixa')::numeric, 0), coalesce((pr->>'operacional')::numeric, 0), coalesce((pr->>'administrativa')::numeric, 0)
      INTO _fixa, _oper, _adm FROM jsonb_array_elements(_share->'projects') pr WHERE (pr->>'id')::uuid = _project_id;
    _fixa := coalesce(_fixa, 0); _oper := coalesce(_oper, 0); _adm := coalesce(_adm, 0);
  ELSE
    SELECT coalesce(sum(al.amount) FILTER (WHERE e.expense_type = 'fixa'), 0),
           coalesce(sum(al.amount) FILTER (WHERE e.expense_type = 'operacional'), 0),
           coalesce(sum(al.amount) FILTER (WHERE e.expense_type NOT IN ('fixa','operacional')), 0)
      INTO _fixa, _oper, _adm
      FROM _finance_allocations(_p.team_id, _comp, _comp) al JOIN finance_expenses e ON e.id = al.expense_id
      WHERE public._finance_legacy_project(al.board_id, _comp) = _project_id;
  END IF;
  -- Pró-bono nunca recebe rateio real, inclusive quando o mês ainda usa o rateio legado.
  IF _p.is_pro_bono THEN _fixa := 0; _oper := 0; _adm := 0; END IF;

  -- Situação do rateio (demanda 07): diferencia valor zerado de não configurado / não se aplica.
  SELECT coalesce(jsonb_agg(t.x ORDER BY t.x), '[]'::jsonb) INTO _alloc_missing
    FROM (VALUES ('fixa'),('operacional'),('administrativa')) t(x)
    WHERE NOT (coalesce(_share->'configured_types', '[]'::jsonb) ? t.x);
  SELECT true, (pr->>'days')::int INTO _in_share, _alloc_days
    FROM jsonb_array_elements(coalesce(_share->'projects', '[]'::jsonb)) pr WHERE (pr->>'id')::uuid = _project_id;
  _in_share := coalesce(_in_share, false);
  _alloc_status := CASE
    WHEN _p.is_pro_bono THEN 'not_applicable'
    WHEN NOT (_share->>'configured')::boolean THEN CASE WHEN _fixa + _oper + _adm <> 0 THEN 'allocated' ELSE 'not_configured' END
    WHEN NOT _in_share THEN 'not_applicable'
    WHEN jsonb_array_length(_alloc_missing) > 0 THEN 'partial'
    WHEN _fixa + _oper + _adm = 0 THEN 'zero'
    ELSE 'allocated' END;

  IF _staff_in IS NULL THEN
    SELECT coalesce(sum(st.productive_hours * st.share) FILTER (WHERE st.monthly_cost IS NOT NULL), 0),
           coalesce(sum(st.monthly_cost * st.share), 0), 0, count(*) FILTER (WHERE st.monthly_cost IS NULL),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE st.dedicated), 0),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE NOT st.dedicated), 0),
           count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0), count(*) FILTER (WHERE st.share > 0)
      INTO _hours, _cost, _miss_h, _miss_p, _ded, _shr, _ded_n, _shr_n, _people_n
      FROM public._finance_project_staffing(_p.team_id, _comp) st WHERE st.project_id = _project_id;
  ELSE
    SELECT coalesce(sum(st.productive_hours * st.share) FILTER (WHERE st.monthly_cost IS NOT NULL), 0),
           coalesce(sum(st.monthly_cost * st.share), 0), 0, count(*) FILTER (WHERE st.monthly_cost IS NULL),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE st.dedicated), 0),
           coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE NOT st.dedicated), 0),
           count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0), count(*) FILTER (WHERE st.share > 0)
      INTO _hours, _cost, _miss_h, _miss_p, _ded, _shr, _ded_n, _shr_n, _people_n
      FROM jsonb_to_recordset(_staff_in) AS st(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
      WHERE st.project_id = _project_id;
  END IF;

  SELECT status INTO _status FROM finance_periods WHERE team_id = _p.team_id AND competence = _comp;

  RETURN jsonb_build_object(
    'project_id', _p.id, 'project_name', _p.name, 'team_id', _p.team_id,
    'unit_external_id', _p.unit_external_id, 'integration_key', _p.integration_key, 'finance_enabled', _p.finance_enabled,
    'competence', _comp, 'period_status', coalesce(_status, 'open'), 'board_ids', to_jsonb(_boards),
    'tax_rate', _tax_rate, 'variable_rate', _var, 'margin_target', _target,
    'gross', round(_gross, 2), 'tax', round(_tax, 2), 'variable_costs', round(_gross * _var, 2),
    'direct_expenses', round(_direct, 2), 'alloc_fixed', round(_fixa, 2), 'alloc_operational', round(_oper, 2), 'alloc_admin', round(_adm, 2),
    'active_in_month', _active, 'active_projects', (_share->>'active_projects')::int, 'cost_share_mode', CASE WHEN (_share->>'configured')::boolean THEN 'active_projects' ELSE 'legacy' END,
    'team_cost', round(_cost, 2), 'hours', round(_hours, 2), 'hours_without_cost', round(_miss_h, 2), 'people_without_cost', _miss_p,
    'team_cost_dedicated', round(_ded, 2), 'team_cost_shared', round(round(_cost, 2) - round(_ded, 2), 2),
    'people_dedicated', _ded_n, 'people_shared', _shr_n,
    'direct_tech', round(_tech, 2), 'direct_third', round(_third, 2),
    'direct_travel', round(_travel, 2), 'direct_events', round(_events, 2), 'direct_materials', round(_materials, 2),
    'direct_other', round(round(_direct, 2) - round(_tech, 2) - round(_third, 2) - round(_travel, 2) - round(_events, 2) - round(_materials, 2), 2))
    || jsonb_build_object('alloc_status', _alloc_status,
      'alloc_reason', CASE WHEN _alloc_status <> 'not_applicable' THEN NULL WHEN _p.is_pro_bono THEN 'pro_bono' ELSE 'inactive' END,
      'alloc_missing_types', CASE WHEN _alloc_status IN ('partial', 'not_configured') THEN _alloc_missing ELSE '[]'::jsonb END,
      'active_days', _alloc_days, 'days_in_month', (_share->>'days_in_month')::int)
    -- Presença dos dados (demanda 04): separa "nada lançado" de "valor zero". Contagens, nunca valores estimados.
    || jsonb_build_object('revenue_entries', _rev_n, 'direct_entries', _dir_n, 'people_allocated', _people_n, 'is_pro_bono', _p.is_pro_bono);
END $fn$;

CREATE OR REPLACE FUNCTION public.get_team_revenue_summary_range(_team_id uuid, _from date, _to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $fn$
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
    SELECT b.project_id, b.m, sum(b.gross_amount) gross, count(*) n FROM base b
    WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = b.resolved_project_id AND p.is_pro_bono)
    GROUP BY 1, 2
  ), rt AS (
    SELECT r.*, coalesce((SELECT tax_rate FROM finance_team_defaults d WHERE d.team_id = _team_id AND d.valid_from <= r.m ORDER BY d.valid_from DESC LIMIT 1),
                         (SELECT tax_rate FROM finance_settings s WHERE s.team_id = _team_id AND s.board_id IS NULL LIMIT 1), 0.21) t
    FROM r
  ), rows AS (
    SELECT rt.project_id, coalesce(p.name, 'Sem projeto') name, sum(rt.gross) gross, sum(round(rt.gross * rt.t, 2)) tax,
           sum(rt.n) entries, coalesce(bool_or(p.finance_enabled), false) finance_enabled
    FROM rt LEFT JOIN projects p ON p.id = rt.project_id GROUP BY 1, 2
  ), cur AS (
    SELECT coalesce((SELECT tax_rate FROM finance_team_defaults WHERE team_id = _team_id AND valid_from <= date_trunc('month', _to)::date ORDER BY valid_from DESC LIMIT 1),
                    (SELECT tax_rate FROM finance_settings WHERE team_id = _team_id AND board_id IS NULL LIMIT 1), 0.21) t
  )
  SELECT jsonb_build_object(
    'tax_rate', CASE WHEN coalesce((SELECT sum(gross) FROM rows), 0) > 0 THEN (SELECT sum(tax) / sum(gross) FROM rows) ELSE (SELECT t FROM cur) END,
    'gross', round(coalesce((SELECT sum(gross) FROM rows), 0), 2),
    'tax', round(coalesce((SELECT sum(tax) FROM rows), 0), 2),
    'entries', coalesce((SELECT sum(entries) FROM rows), 0),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', project_id, 'name', name, 'gross', round(gross, 2),
        'tax', round(tax, 2), 'entries', entries, 'finance_enabled', finance_enabled) ORDER BY project_id IS NULL, gross DESC) FROM rows), '[]'::jsonb))
$fn$;

-- Todo lançamento de faturamento nasce com o modelo (mensal ou global), mesmo vindo de uma tela antiga ou de importação:
-- segue os demais lançamentos do mesmo contrato e, sem eles, o tipo de contrato do cliente do projeto.
CREATE OR REPLACE FUNCTION public.finance_revenue_default_billing_model()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
BEGIN
  IF NEW.billing_model IS NULL THEN
    IF NEW.contract_id IS NOT NULL THEN
      SELECT fr.billing_model INTO NEW.billing_model FROM public.finance_revenues fr
        WHERE fr.contract_id = NEW.contract_id AND fr.billing_model IS NOT NULL LIMIT 1;
    END IF;
    IF NEW.billing_model IS NULL AND NEW.project_id IS NOT NULL THEN
      SELECT CASE WHEN c.contract_kind = 'sazonal' THEN 'global' ELSE 'monthly' END INTO NEW.billing_model
        FROM public.projects p LEFT JOIN public.finance_clients c ON c.id = p.client_id WHERE p.id = NEW.project_id;
    END IF;
    NEW.billing_model := coalesce(NEW.billing_model, 'monthly');
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.finance_revenue_default_billing_model() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_finance_revenue_billing_model ON public.finance_revenues;
CREATE TRIGGER trg_finance_revenue_billing_model BEFORE INSERT ON public.finance_revenues
  FOR EACH ROW EXECUTE FUNCTION public.finance_revenue_default_billing_model();

-- Lançamentos gravados sem modelo depois da classificação (tela aberta antes da atualização): mesma regra, só meses abertos.
UPDATE public.finance_revenues r
   SET billing_model = coalesce(
     (SELECT o.billing_model FROM public.finance_revenues o WHERE o.contract_id = r.contract_id AND o.billing_model IS NOT NULL LIMIT 1),
     (SELECT CASE WHEN c.contract_kind = 'sazonal' THEN 'global' ELSE 'monthly' END
        FROM public.projects p LEFT JOIN public.finance_clients c ON c.id = p.client_id WHERE p.id = r.project_id),
     'monthly')
 WHERE r.billing_model IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.finance_periods fp WHERE fp.team_id = r.team_id AND fp.competence = date_trunc('month', r.competence)::date);
