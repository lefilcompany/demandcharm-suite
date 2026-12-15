CREATE OR REPLACE FUNCTION public.can_change_project_performance(_user_id uuid, _project_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT _user_id IS NOT NULL AND (
    public.is_project_finance_manager(_user_id, _project_id)
    OR (public.can_manage_project(_user_id, _project_id)
        AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = _project_id AND public.is_team_admin_strict(_user_id, p.team_id))));
$function$;
REVOKE ALL ON FUNCTION public.can_change_project_performance(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_change_project_performance(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_project_staff(_project_id uuid, _performance_id uuid, _user_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_team uuid; v_pteam uuid; v_bad int; v_cur uuid; v_uid uuid := (select auth.uid());
BEGIN
  SELECT team_id, performance_id INTO v_team, v_cur FROM projects WHERE id = _project_id FOR UPDATE;
  IF v_team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_manage_project(v_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT team_id INTO v_pteam FROM team_performances WHERE id = _performance_id;
  IF v_pteam IS DISTINCT FROM v_team THEN RAISE EXCEPTION 'PERFORMANCE_REQUIRED'; END IF;
  -- Trocar uma performance já definida é só do dono e do gestor financeiro.
  IF v_cur IS NOT NULL AND v_cur <> _performance_id
     AND NOT public.can_change_project_performance(v_uid, _project_id) THEN
    RAISE EXCEPTION 'PERFORMANCE_CHANGE_FORBIDDEN';
  END IF;
  IF coalesce(array_length(_user_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'PROJECT_MEMBERS_REQUIRED'; END IF;
  SELECT count(*) INTO v_bad FROM unnest(_user_ids) u(uid)
    WHERE NOT EXISTS (SELECT 1 FROM team_performance_members pm JOIN team_members tm ON tm.id = pm.team_member_id
      WHERE pm.performance_id = _performance_id AND tm.user_id = u.uid AND tm.team_id = v_team);
  IF v_bad > 0 THEN RAISE EXCEPTION 'MEMBER_NOT_IN_PERFORMANCE'; END IF;
  UPDATE projects SET performance_id = _performance_id WHERE id = _project_id;
  IF v_cur IS NOT NULL AND v_cur <> _performance_id THEN
    INSERT INTO finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (v_team, v_uid, 'change_project_performance', 'project', _project_id,
      jsonb_build_object('performance_id', v_cur, 'performance_name', (SELECT name FROM team_performances WHERE id = v_cur)),
      jsonb_build_object('performance_id', _performance_id, 'performance_name', (SELECT name FROM team_performances WHERE id = _performance_id)));
  END IF;
  DELETE FROM project_members WHERE project_id = _project_id AND NOT (user_id = ANY(_user_ids));
  INSERT INTO project_members(project_id, user_id, team_id, added_by)
    SELECT _project_id, u, v_team, v_uid FROM unnest(_user_ids) u ON CONFLICT DO NOTHING;
  -- Quem volta ao projeto deixa de ter saída registrada.
  DELETE FROM project_member_exits WHERE project_id = _project_id AND user_id = ANY(_user_ids);
END $function$;

CREATE OR REPLACE FUNCTION public.get_project_performance_info(_project_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := (select auth.uid());
BEGIN
  IF v_uid IS NULL OR NOT public.can_view_project(v_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  RETURN jsonb_build_object(
    'can_change', public.can_change_project_performance(v_uid, _project_id),
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'changed_at', a.created_at,
        'actor_name', coalesce(nullif(pr.full_name, ''), 'Sem nome'),
        'from_name', coalesce(a.before_data->>'performance_name',
          (SELECT name FROM team_performances WHERE id = nullif(a.before_data->>'performance_id', '')::uuid)),
        'to_name', coalesce(a.after_data->>'performance_name',
          (SELECT name FROM team_performances WHERE id = nullif(a.after_data->>'performance_id', '')::uuid), 'Performance removida')
      ) ORDER BY a.created_at DESC)
      FROM finance_audit_log a LEFT JOIN profiles pr ON pr.id = a.actor_id
      WHERE a.entity = 'project' AND a.entity_id = _project_id
        AND a.action IN ('change_project_performance', 'set_legacy_performance')), '[]'::jsonb));
END $function$;
REVOKE ALL ON FUNCTION public.get_project_performance_info(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_project_performance_info(uuid) TO authenticated;