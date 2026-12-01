ALTER TABLE public.finance_revenues
  ADD COLUMN parent_contract_id uuid,
  ADD COLUMN status text NOT NULL DEFAULT 'forecast',
  ADD COLUMN realized_at date;
ALTER TABLE public.finance_revenues ADD CONSTRAINT finance_revenues_status_chk CHECK (status IN ('forecast','realized'));
CREATE INDEX finance_revenues_parent_contract ON public.finance_revenues(parent_contract_id) WHERE parent_contract_id IS NOT NULL;

CREATE TABLE public.finance_contract_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL,
  project_id uuid NOT NULL,
  board_id uuid,
  contract_id uuid NOT NULL,
  changed_by uuid NOT NULL,
  effective_from date NOT NULL,
  old_total numeric(14,2), new_total numeric(14,2),
  old_duration integer, new_duration integer,
  old_unit text, new_unit text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX finance_contract_changes_contract ON public.finance_contract_changes(contract_id);
CREATE INDEX finance_contract_changes_project ON public.finance_contract_changes(project_id);
GRANT SELECT ON public.finance_contract_changes TO authenticated;
GRANT ALL ON public.finance_contract_changes TO service_role;
ALTER TABLE public.finance_contract_changes ENABLE ROW LEVEL SECURITY;
CREATE POLICY fcc_select ON public.finance_contract_changes FOR SELECT TO authenticated
  USING (public.can_view_finance_board((select auth.uid()), team_id, board_id));

-- Amend: _rows = jsonb [{competence, amount}] for the open months being rewritten
CREATE OR REPLACE FUNCTION public.finance_amend_contract(_contract_id uuid, _total numeric, _duration integer, _unit text, _effective_from date, _rows jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE h record; _kept numeric; _new numeric; _eff date := date_trunc('month', _effective_from)::date;
BEGIN
  IF _total IS NULL OR _total <= 0 OR _duration IS NULL OR _duration <= 0 OR _unit NOT IN ('days','months','years') THEN
    RAISE EXCEPTION 'INVALID_CONTRACT';
  END IF;
  SELECT * INTO h FROM public.finance_revenues WHERE contract_id = _contract_id ORDER BY competence LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'CONTRACT_NOT_FOUND'; END IF;
  IF NOT public.has_finance_permission((select auth.uid()), 'finance.manage_revenue', h.team_id, h.board_id) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT COALESCE(sum(gross_amount),0) INTO _kept FROM public.finance_revenues r
   WHERE r.contract_id = _contract_id AND (r.competence < _eff OR EXISTS (
     SELECT 1 FROM public.finance_periods p WHERE p.team_id = r.team_id AND p.competence = date_trunc('month', r.competence)::date));
  SELECT COALESCE(sum((x->>'amount')::numeric),0) INTO _new FROM jsonb_array_elements(_rows) x;
  IF round(_kept + _new, 2) <> round(_total, 2) THEN RAISE EXCEPTION 'AMOUNT_MISMATCH'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_rows) x WHERE (x->>'competence')::date < _eff OR (x->>'amount')::numeric < 0) THEN
    RAISE EXCEPTION 'INVALID_ROWS';
  END IF;
  DELETE FROM public.finance_revenues r WHERE r.contract_id = _contract_id AND r.competence >= _eff AND NOT EXISTS (
     SELECT 1 FROM public.finance_periods p WHERE p.team_id = r.team_id AND p.competence = date_trunc('month', r.competence)::date);
  INSERT INTO public.finance_revenues (team_id, board_id, project_id, competence, gross_amount, tax_rate, description, created_by,
     contract_id, contract_total, contract_start, contract_duration, contract_unit, parent_contract_id)
  SELECT h.team_id, h.board_id, h.project_id, (x->>'competence')::date, (x->>'amount')::numeric, h.tax_rate, h.description, (select auth.uid()),
     _contract_id, _total, h.contract_start, _duration, _unit, h.parent_contract_id
  FROM jsonb_array_elements(_rows) x WHERE (x->>'amount')::numeric > 0;
  UPDATE public.finance_revenues SET contract_total = _total, contract_duration = _duration, contract_unit = _unit
   WHERE contract_id = _contract_id AND (contract_total IS DISTINCT FROM _total OR contract_duration IS DISTINCT FROM _duration OR contract_unit IS DISTINCT FROM _unit)
     AND NOT EXISTS (SELECT 1 FROM public.finance_periods p WHERE p.team_id = finance_revenues.team_id AND p.competence = date_trunc('month', finance_revenues.competence)::date);
  INSERT INTO public.finance_contract_changes (team_id, project_id, board_id, contract_id, changed_by, effective_from, old_total, new_total, old_duration, new_duration, old_unit, new_unit)
  VALUES (h.team_id, h.project_id, h.board_id, _contract_id, (select auth.uid()), _eff, h.contract_total, _total, h.contract_duration, _duration, h.contract_unit, _unit);
END $$;

CREATE OR REPLACE FUNCTION public.finance_delete_contract(_contract_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE _kept integer;
BEGIN
  DELETE FROM public.finance_revenues r WHERE r.contract_id = _contract_id AND NOT EXISTS (
     SELECT 1 FROM public.finance_periods p WHERE p.team_id = r.team_id AND p.competence = date_trunc('month', r.competence)::date);
  SELECT count(*) INTO _kept FROM public.finance_revenues WHERE contract_id = _contract_id;
  RETURN _kept;
END $$;
REVOKE EXECUTE ON FUNCTION public.finance_amend_contract(uuid, numeric, integer, text, date, jsonb) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.finance_delete_contract(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.finance_amend_contract(uuid, numeric, integer, text, date, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.finance_delete_contract(uuid) TO authenticated;