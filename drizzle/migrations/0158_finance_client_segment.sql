ALTER TABLE public.finance_clients ADD COLUMN segment text;
ALTER TABLE public.finance_clients ADD CONSTRAINT finance_clients_segment_length CHECK (segment IS NULL OR (length(btrim(segment)) BETWEEN 1 AND 80));
COMMENT ON COLUMN public.finance_clients.segment IS 'Optional business segment used to group project profitability; existing client access policies apply.';