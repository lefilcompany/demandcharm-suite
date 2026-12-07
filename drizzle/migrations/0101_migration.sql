CREATE OR REPLACE FUNCTION public.finance_validate_direct_expense()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
    -- Projeto ainda sem quadro (ex.: importação na criação): o custo fica pendente
    -- e recebe o primeiro quadro vinculado via trg_project_board_attach_expenses.
  END IF;
  NEW.category := NEW.direct_category;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.finance_attach_pending_project_expenses()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.finance_expenses SET board_id = NEW.board_id
   WHERE project_id = NEW.project_id AND board_id IS NULL AND allocation_method IS NULL;
  RETURN NEW;
END $function$;
REVOKE EXECUTE ON FUNCTION public.finance_attach_pending_project_expenses() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_project_board_attach_expenses ON public.project_boards;
CREATE TRIGGER trg_project_board_attach_expenses AFTER INSERT ON public.project_boards
FOR EACH ROW EXECUTE FUNCTION public.finance_attach_pending_project_expenses();