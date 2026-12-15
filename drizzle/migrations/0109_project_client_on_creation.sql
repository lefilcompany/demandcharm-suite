CREATE OR REPLACE FUNCTION public.list_project_client_options(_team_id uuid)
 RETURNS TABLE(id uuid, name text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT c.id, c.name FROM public.finance_clients c
  WHERE c.team_id = _team_id AND c.is_active
    AND (select auth.uid()) IS NOT NULL
    AND public.is_team_member((select auth.uid()), _team_id)
    AND (public.has_module_permission((select auth.uid()), _team_id, 'projects.edit')
         OR public.has_finance_permission((select auth.uid()), 'finance.manage_settings', _team_id, NULL))
  ORDER BY c.name;
$function$;
REVOKE ALL ON FUNCTION public.list_project_client_options(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_project_client_options(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_project_client(_project_id uuid, _client_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _team uuid; _old uuid; _creator uuid; _uid uuid := (select auth.uid());
BEGIN
  SELECT team_id, client_id, created_by INTO _team, _old, _creator FROM projects WHERE id = _project_id FOR UPDATE;
  IF _team IS NULL OR _uid IS NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  -- Gestor financeiro/dono alteram sempre; quem criou o projeto só define o primeiro cliente.
  IF NOT public.has_finance_permission(_uid, 'finance.manage_settings', _team, NULL)
     AND NOT (_creator = _uid AND _old IS NULL AND _client_id IS NOT NULL
              AND public.has_module_permission(_uid, _team, 'projects.edit')) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _client_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM finance_clients WHERE id = _client_id AND team_id = _team) THEN RAISE EXCEPTION 'TEAM_MISMATCH'; END IF;
  UPDATE projects SET client_id = _client_id WHERE id = _project_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, _uid, 'set_client', 'projects', _project_id,
      jsonb_build_object('client_id', _old), jsonb_build_object('client_id', _client_id));
END $function$;