DROP FUNCTION IF EXISTS public.unlink_project_board(uuid, uuid, date);

CREATE OR REPLACE FUNCTION public.unlink_project_board(_project_id uuid, _board_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid());
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = _project_id) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  -- Sem histórico: o vínculo some por inteiro (abertos e encerrados). Meses fechados seguem pelo snapshot.
  DELETE FROM project_boards WHERE project_id = _project_id AND board_id = _board_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_LINKED'; END IF;
END $function$;

REVOKE ALL ON FUNCTION public.unlink_project_board(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_project_board(uuid, uuid) TO authenticated, service_role;