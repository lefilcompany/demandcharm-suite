CREATE OR REPLACE FUNCTION public.finance_guard_closed_validity()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _closed date;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = OLD.team_id AND status = 'closed';
    IF _closed IS NOT NULL AND date_trunc('month', OLD.valid_from)::date <= _closed THEN
      IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM teams WHERE id = OLD.team_id) THEN RETURN OLD; END IF;
      RAISE EXCEPTION 'PERIOD_CLOSED' USING HINT = 'Crie uma nova vigência a partir de um mês aberto.';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_TABLE_NAME IN ('finance_team_defaults','finance_team_costs') OR TG_OP = 'UPDATE') THEN
    SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = NEW.team_id AND status = 'closed';
    IF _closed IS NOT NULL AND date_trunc('month', NEW.valid_from)::date <= _closed THEN
      RAISE EXCEPTION 'PERIOD_CLOSED' USING HINT = 'Crie uma nova vigência a partir de um mês aberto.';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $function$;

DROP TRIGGER IF EXISTS trg_finance_team_costs_closed ON public.finance_team_costs;
CREATE TRIGGER trg_finance_team_costs_closed BEFORE INSERT OR UPDATE OR DELETE ON public.finance_team_costs
FOR EACH ROW EXECUTE FUNCTION public.finance_guard_closed_validity();