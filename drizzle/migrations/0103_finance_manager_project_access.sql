CREATE OR REPLACE FUNCTION public.is_project_finance_manager(_user_id uuid, _project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT _user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.projects p
    JOIN public.member_access_profiles m ON m.team_id = p.team_id AND m.user_id = _user_id
    JOIN public.access_profiles ap ON ap.id = m.profile_id
    JOIN public.team_members tm ON tm.team_id = m.team_id AND tm.user_id = m.user_id
    WHERE p.id = _project_id AND ap.system_key = 'finance_manager'
      AND tm.member_kind IS DISTINCT FROM 'client_external'
      AND (m.all_projects OR EXISTS (SELECT 1 FROM public.member_access_project_scope s WHERE s.assignment_id = m.id AND s.project_id = p.id)));
$$;

CREATE OR REPLACE FUNCTION public.can_manage_project(_user_id uuid, _project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT _user_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.projects WHERE id = _project_id AND created_by = _user_id)
    OR public.is_project_finance_manager(_user_id, _project_id));
$$;

CREATE OR REPLACE FUNCTION public.get_my_manageable_project_ids(_team_id uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT p.id FROM public.projects p
  WHERE p.team_id = _team_id AND public.can_manage_project((select auth.uid()), p.id);
$$;

REVOKE ALL ON FUNCTION public.is_project_finance_manager(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_manage_project(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_manageable_project_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_project_finance_manager(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_manage_project(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_manageable_project_ids(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_view_project(_user_id uuid, _project_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT _user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.projects p WHERE p.id = _project_id AND (
      p.created_by = _user_id
      OR public.has_role(_user_id,'admin')
      OR public.is_team_admin(_user_id, p.team_id)
      OR public.is_project_finance_manager(_user_id, p.id)
      OR EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = p.id AND pm.user_id = _user_id)
      OR EXISTS (
        SELECT 1 FROM public.member_access_profiles m JOIN public.access_profiles ap ON ap.id = m.profile_id
        WHERE m.user_id = _user_id AND m.team_id = p.team_id AND ap.system_key = 'project_manager'
          AND (m.all_projects OR EXISTS (SELECT 1 FROM public.member_access_project_scope s WHERE s.assignment_id = m.id AND s.project_id = p.id)))
    ));
$function$;

CREATE OR REPLACE FUNCTION public.has_project_edit_access(_user_id uuid, _project_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.can_manage_project(_user_id, _project_id)
    OR EXISTS (SELECT 1 FROM public.project_shares WHERE project_id = _project_id AND user_id = _user_id AND permission = 'edit')
$function$;

CREATE POLICY "Finance managers can update projects" ON public.projects FOR UPDATE TO authenticated
  USING (public.is_project_finance_manager((select auth.uid()), id))
  WITH CHECK (public.is_project_finance_manager((select auth.uid()), id));

CREATE OR REPLACE FUNCTION public.set_project_staff(_project_id uuid, _performance_id uuid, _user_ids uuid[])
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_team uuid; v_pteam uuid; v_bad int;
BEGIN
  SELECT team_id INTO v_team FROM projects WHERE id = _project_id;
  IF v_team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_manage_project((select auth.uid()), _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT team_id INTO v_pteam FROM team_performances WHERE id = _performance_id;
  IF v_pteam IS DISTINCT FROM v_team THEN RAISE EXCEPTION 'PERFORMANCE_REQUIRED'; END IF;
  IF coalesce(array_length(_user_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'PROJECT_MEMBERS_REQUIRED'; END IF;
  SELECT count(*) INTO v_bad FROM unnest(_user_ids) u(uid)
    WHERE NOT EXISTS (SELECT 1 FROM team_performance_members pm JOIN team_members tm ON tm.id = pm.team_member_id
      WHERE pm.performance_id = _performance_id AND tm.user_id = u.uid AND tm.team_id = v_team);
  IF v_bad > 0 THEN RAISE EXCEPTION 'MEMBER_NOT_IN_PERFORMANCE'; END IF;
  UPDATE projects SET performance_id = _performance_id WHERE id = _project_id;
  DELETE FROM project_members WHERE project_id = _project_id AND NOT (user_id = ANY(_user_ids));
  INSERT INTO project_members(project_id, user_id, team_id, added_by)
    SELECT _project_id, u, v_team, auth.uid() FROM unnest(_user_ids) u ON CONFLICT DO NOTHING;
END $function$;

CREATE OR REPLACE FUNCTION public.set_project_member_exclusive(_project_id uuid, _user_id uuid, _exclusive boolean, _from date, _note text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_team uuid;
BEGIN
  SELECT team_id INTO v_team FROM projects WHERE id = _project_id;
  IF v_team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_manage_project((select auth.uid()), _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM project_members WHERE project_id = _project_id AND user_id = _user_id) THEN RAISE EXCEPTION 'NOT_A_MEMBER'; END IF;
  IF _exclusive AND EXISTS (SELECT 1 FROM project_members WHERE team_id = v_team AND user_id = _user_id AND is_exclusive AND project_id <> _project_id) THEN
    RAISE EXCEPTION 'EXCLUSIVE_CONFLICT';
  END IF;
  IF _exclusive AND _from IS NULL THEN RAISE EXCEPTION 'EXCLUSIVE_FROM_REQUIRED'; END IF;
  UPDATE project_members SET is_exclusive = _exclusive,
    exclusive_from = CASE WHEN _exclusive THEN date_trunc('month', _from)::date END,
    exclusive_note = CASE WHEN _exclusive THEN nullif(trim(_note), '') END
  WHERE project_id = _project_id AND user_id = _user_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, after_data)
  VALUES (v_team, (select auth.uid()), CASE WHEN _exclusive THEN 'member_exclusive_on' ELSE 'member_exclusive_off' END, 'project_members', _project_id,
          jsonb_build_object('user_id', _user_id, 'from', _from, 'note', _note));
END $function$;