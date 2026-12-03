CREATE TABLE public.finance_converted_shared_expenses (
  id uuid PRIMARY KEY,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  description text, expense_type text NOT NULL, amount numeric NOT NULL, competence date NOT NULL,
  allocation_method text, allocation_pct numeric, original jsonb NOT NULL,
  converted_at timestamptz NOT NULL DEFAULT now(), converted_by uuid
);
GRANT SELECT ON public.finance_converted_shared_expenses TO authenticated;
GRANT ALL ON public.finance_converted_shared_expenses TO service_role;
ALTER TABLE public.finance_converted_shared_expenses ENABLE ROW LEVEL SECURITY;
CREATE POLICY "finance readers see converted shared expenses" ON public.finance_converted_shared_expenses
  FOR SELECT TO authenticated USING (public.has_finance_permission((select auth.uid()), 'finance.view_team', team_id, NULL));
COMMENT ON TABLE public.finance_converted_shared_expenses IS 'History of legacy shared expenses converted into finance_team_costs (1.0-17); never read by calculations.';
COMMENT ON COLUMN public.finance_expenses.allocation_method IS 'DEPRECATED for new shared expenses: general costs live in finance_team_costs; legacy rows are converted by finance_convert_shared_expense.';

CREATE OR REPLACE FUNCTION public.finance_convert_shared_expense(_expense_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x public.finance_expenses; m date; nxt date; cur numeric; after_val numeric; _closed date;
BEGIN
  SELECT * INTO x FROM public.finance_expenses WHERE id = _expense_id FOR UPDATE;
  IF NOT FOUND OR x.board_id IS NOT NULL THEN RAISE EXCEPTION 'NOT_SHARED_EXPENSE'; END IF;
  IF auth.uid() IS NOT NULL AND NOT public.has_finance_permission(auth.uid(), 'finance.manage_settings', x.team_id, NULL) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  m := date_trunc('month', x.competence)::date; nxt := (m + interval '1 month')::date;
  SELECT max(competence) INTO _closed FROM public.finance_periods WHERE team_id = x.team_id AND status = 'closed';
  IF _closed IS NOT NULL AND m <= _closed THEN RAISE EXCEPTION 'PERIOD_CLOSED'; END IF;
  SELECT monthly_amount INTO cur FROM public.finance_team_costs WHERE team_id = x.team_id AND cost_type = x.expense_type AND valid_from <= m ORDER BY valid_from DESC LIMIT 1;
  cur := coalesce(cur, 0);
  SELECT monthly_amount INTO after_val FROM public.finance_team_costs WHERE team_id = x.team_id AND cost_type = x.expense_type AND valid_from <= nxt ORDER BY valid_from DESC LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM public.finance_team_costs WHERE team_id = x.team_id AND cost_type = x.expense_type AND valid_from = nxt) THEN
    INSERT INTO public.finance_team_costs(team_id, cost_type, monthly_amount, valid_from, created_by)
    VALUES (x.team_id, x.expense_type, coalesce(after_val, 0), nxt, coalesce(auth.uid(), x.created_by));
  END IF;
  INSERT INTO public.finance_team_costs(team_id, cost_type, monthly_amount, valid_from, created_by)
  VALUES (x.team_id, x.expense_type, cur + x.amount, m, coalesce(auth.uid(), x.created_by))
  ON CONFLICT (team_id, cost_type, valid_from) DO UPDATE SET monthly_amount = public.finance_team_costs.monthly_amount + x.amount, updated_at = now();
  INSERT INTO public.finance_converted_shared_expenses(id, team_id, description, expense_type, amount, competence, allocation_method, allocation_pct, original, converted_by)
  VALUES (x.id, x.team_id, x.description, x.expense_type, x.amount, m, x.allocation_method, x.allocation_pct, to_jsonb(x), auth.uid());
  DELETE FROM public.finance_expenses WHERE id = x.id;
  RETURN jsonb_build_object('converted', true, 'cost_type', x.expense_type, 'month', m, 'amount', x.amount);
END $$;
REVOKE EXECUTE ON FUNCTION public.finance_convert_shared_expense(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.finance_convert_shared_expense(uuid) TO authenticated, service_role;