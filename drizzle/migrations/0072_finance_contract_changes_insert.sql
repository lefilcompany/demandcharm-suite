GRANT INSERT ON public.finance_contract_changes TO authenticated;
CREATE POLICY fcc_insert ON public.finance_contract_changes FOR INSERT TO authenticated
  WITH CHECK (changed_by = (select auth.uid()) AND public.has_finance_permission((select auth.uid()), 'finance.manage_revenue', team_id, board_id));