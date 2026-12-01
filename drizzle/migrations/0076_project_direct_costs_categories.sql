ALTER TABLE public.finance_expenses
  ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS direct_category text,
  ADD COLUMN IF NOT EXISTS tech_kind text,
  ADD COLUMN IF NOT EXISTS supplier text;
CREATE INDEX IF NOT EXISTS finance_expenses_project_idx ON public.finance_expenses (project_id, competence) WHERE project_id IS NOT NULL;

UPDATE public.finance_expenses SET direct_category = CASE
    WHEN lower(category) IN ('tecnologia','technology','tech') THEN 'tecnologia'
    WHEN lower(category) IN ('terceiros','third_party') THEN 'terceiros'
    ELSE 'outros' END
  WHERE allocation_method IS NULL AND direct_category IS NULL;

ALTER TABLE public.finance_expenses
  ADD CONSTRAINT finance_expenses_direct_category_chk CHECK (direct_category IS NULL OR direct_category IN ('tecnologia','terceiros','viagens','eventos','materiais','outros')),
  ADD CONSTRAINT finance_expenses_tech_kind_chk CHECK (tech_kind IS NULL OR (direct_category = 'tecnologia' AND tech_kind IN ('apis','infraestrutura','licencas','outro')));
COMMENT ON COLUMN public.finance_expenses.category IS 'DEPRECATED for direct costs: replaced by direct_category (fixed list).';

CREATE OR REPLACE FUNCTION public.finance_validate_direct_expense()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE _team uuid;
BEGIN
  IF NEW.allocation_method IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.direct_category IS NULL THEN NEW.direct_category := 'outros'; END IF;
  IF NEW.direct_category <> 'tecnologia' THEN NEW.tech_kind := NULL; END IF;
  IF NEW.direct_category = 'terceiros' AND coalesce(btrim(NEW.supplier), '') = '' THEN
    RAISE EXCEPTION 'SUPPLIER_REQUIRED' USING HINT = 'Informe o fornecedor externo.';
  END IF;
  IF coalesce(btrim(NEW.description), '') = '' THEN RAISE EXCEPTION 'DESCRIPTION_REQUIRED'; END IF;
  IF NEW.project_id IS NOT NULL THEN
    SELECT team_id INTO _team FROM public.projects WHERE id = NEW.project_id;
    IF _team IS DISTINCT FROM NEW.team_id THEN RAISE EXCEPTION 'PROJECT_TEAM_MISMATCH'; END IF;
    IF NEW.board_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.project_boards WHERE project_id = NEW.project_id AND board_id = NEW.board_id) THEN
      SELECT board_id INTO NEW.board_id FROM public.project_boards WHERE project_id = NEW.project_id ORDER BY valid_from LIMIT 1;
    END IF;
    IF NEW.board_id IS NULL THEN RAISE EXCEPTION 'PROJECT_WITHOUT_BOARD' USING HINT = 'O projeto precisa ter ao menos um quadro.'; END IF;
  END IF;
  NEW.category := NEW.direct_category;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_finance_validate_direct BEFORE INSERT OR UPDATE ON public.finance_expenses
  FOR EACH ROW EXECUTE FUNCTION public.finance_validate_direct_expense();

CREATE OR REPLACE FUNCTION public.get_project_direct_costs(_project_id uuid, _from date, _to date)
RETURNS TABLE(id uuid, competence date, direct_category text, tech_kind text, supplier text, description text, amount numeric, board_id uuid, created_by uuid, created_at timestamptz, legacy boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT e.id, date_trunc('month', e.competence)::date, coalesce(e.direct_category, 'outros'), e.tech_kind, e.supplier, e.description, e.amount, e.board_id, e.created_by, e.created_at, e.project_id IS NULL
  FROM public.finance_expenses e JOIN public.projects p ON p.id = _project_id AND p.team_id = e.team_id
  WHERE e.allocation_method IS NULL
    AND date_trunc('month', e.competence)::date BETWEEN date_trunc('month', _from)::date AND date_trunc('month', _to)::date
    AND (e.project_id = _project_id OR (e.project_id IS NULL AND EXISTS (
      SELECT 1 FROM public.project_boards pb WHERE pb.project_id = _project_id AND pb.board_id = e.board_id
        AND pb.valid_from <= (date_trunc('month', e.competence) + interval '1 month - 1 day')::date
        AND (pb.valid_to IS NULL OR pb.valid_to >= date_trunc('month', e.competence)::date))))
  ORDER BY e.competence DESC, e.created_at DESC;
$$;
GRANT EXECUTE ON FUNCTION public.get_project_direct_costs(uuid, date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public._finance_project_month_live(_project_id uuid, _competence date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _comp date := date_trunc('month', _competence)::date;
  _end date := (date_trunc('month', _competence) + interval '1 month - 1 day')::date;
  _p record;
  _boards uuid[]; _gross numeric; _tax numeric; _direct numeric; _fixa numeric; _oper numeric; _adm numeric;
  _hours numeric; _cost numeric; _miss_h numeric; _miss_p int; _status text; _tax_rate numeric; _target numeric; _var numeric;
  _share jsonb; _n int; _active boolean;
  _ded numeric; _shr numeric; _ded_n int; _shr_n int; _tech numeric; _third numeric; _travel numeric; _events numeric; _materials numeric;
BEGIN
  SELECT id, team_id, name, finance_enabled, unit_external_id, integration_key INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT r.tax_rate, r.variable_rate, r.margin_target INTO _tax_rate, _var, _target FROM public._finance_project_rates(_p.id, _p.team_id, _comp) r;

  SELECT coalesce(array_agg(DISTINCT board_id), '{}') INTO _boards FROM project_boards
    WHERE project_id = _project_id AND valid_from <= _end AND (valid_to IS NULL OR valid_to >= _comp);

  SELECT coalesce(sum(gross_amount), 0) INTO _gross
    FROM finance_revenues WHERE team_id = _p.team_id AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND board_id = ANY(_boards)));
  _tax := _gross * _tax_rate;
  SELECT coalesce(sum(amount), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'tecnologia'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'terceiros'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'viagens'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'eventos'), 0),
         coalesce(sum(amount) FILTER (WHERE direct_category = 'materiais'), 0)
    INTO _direct, _tech, _third, _travel, _events, _materials FROM finance_expenses
    WHERE team_id = _p.team_id AND allocation_method IS NULL AND date_trunc('month', competence)::date = _comp
      AND (project_id = _project_id OR (project_id IS NULL AND board_id = ANY(_boards)));

  _share := public._finance_team_cost_share(_p.team_id, _comp);
  _active := public._project_active_in_month(_project_id, _comp);
  IF (_share->>'configured')::boolean THEN
    _n := (_share->>'active_projects')::int;
    IF _active AND _p.finance_enabled AND _n > 0 THEN
      _fixa := (_share->>'fixa')::numeric / _n; _oper := (_share->>'operacional')::numeric / _n; _adm := (_share->>'administrativa')::numeric / _n;
    ELSE _fixa := 0; _oper := 0; _adm := 0; END IF;
  ELSE
    SELECT coalesce(sum(al.amount) FILTER (WHERE e.expense_type = 'fixa'), 0),
           coalesce(sum(al.amount) FILTER (WHERE e.expense_type = 'operacional'), 0),
           coalesce(sum(al.amount) FILTER (WHERE e.expense_type NOT IN ('fixa','operacional')), 0)
      INTO _fixa, _oper, _adm
      FROM _finance_allocations(_p.team_id, _comp, _comp) al JOIN finance_expenses e ON e.id = al.expense_id
      WHERE al.board_id = ANY(_boards);
  END IF;

  SELECT coalesce(sum(st.productive_hours * st.share) FILTER (WHERE st.monthly_cost IS NOT NULL), 0),
         coalesce(sum(st.monthly_cost * st.share), 0), 0, count(*) FILTER (WHERE st.monthly_cost IS NULL)
    INTO _hours, _cost, _miss_h, _miss_p
    FROM public._finance_project_staffing(_p.team_id, _comp) st WHERE st.project_id = _project_id;
  SELECT coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE st.dedicated), 0),
         coalesce(sum(st.monthly_cost * st.share) FILTER (WHERE NOT st.dedicated), 0),
         count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0)
    INTO _ded, _shr, _ded_n, _shr_n
    FROM public._finance_project_staffing(_p.team_id, _comp) st WHERE st.project_id = _project_id;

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
    'direct_other', round(round(_direct, 2) - round(_tech, 2) - round(_third, 2) - round(_travel, 2) - round(_events, 2) - round(_materials, 2), 2));
END $function$;