ALTER TABLE public.finance_scenarios
  ADD COLUMN direct_tech numeric NOT NULL DEFAULT 0 CHECK (direct_tech >= 0),
  ADD COLUMN direct_third numeric NOT NULL DEFAULT 0 CHECK (direct_third >= 0),
  ADD COLUMN direct_other numeric NOT NULL DEFAULT 0 CHECK (direct_other >= 0),
  ADD COLUMN discount_pct numeric NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct < 1);
UPDATE public.finance_scenarios SET direct_other = direct_expenses WHERE direct_expenses > 0;
COMMENT ON COLUMN public.finance_scenarios.direct_expenses IS 'Sum of direct_tech + direct_third + direct_other (kept in sync by client for legacy readers)';
COMMENT ON COLUMN public.finance_scenarios.gross IS 'List price (before discount_pct)';