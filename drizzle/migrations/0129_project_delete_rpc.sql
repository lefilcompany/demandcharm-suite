CREATE OR REPLACE FUNCTION public.can_delete_project(_user_id uuid, _project_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT _user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = _project_id
      AND (p.created_by = _user_id
        OR public.is_team_admin_strict(_user_id, p.team_id)
        OR public.is_project_finance_manager(_user_id, p.id)));
$function$;
REVOKE ALL ON FUNCTION public.can_delete_project(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_project(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_my_deletable_project_ids(_team_id uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.id FROM public.projects p
  WHERE p.team_id = _team_id AND public.can_delete_project((select auth.uid()), p.id);
$function$;
REVOKE ALL ON FUNCTION public.get_my_deletable_project_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_deletable_project_ids(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.delete_project(_project_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _p public.projects%ROWTYPE;
BEGIN
  SELECT * INTO _p FROM public.projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_delete_project(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  -- Meses fechados guardam o retrato do projeto: não some com eles.
  IF EXISTS (SELECT 1 FROM public.finance_project_snapshots WHERE project_id = _project_id) THEN RAISE EXCEPTION 'PERIOD_CLOSED'; END IF;
  -- O faturamento do projeto sai junto (senão viraria receita "Sem projeto" no painel da equipe).
  -- finance_guard_closed_period recusa linhas de mês fechado e desfaz tudo.
  DELETE FROM public.finance_revenues WHERE project_id = _project_id;
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data)
  VALUES (_p.team_id, _uid, 'delete', 'projects', _p.id, to_jsonb(_p));
  DELETE FROM public.projects WHERE id = _project_id;
END $function$;
REVOKE ALL ON FUNCTION public.delete_project(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_project(uuid) TO authenticated, service_role;