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
        OR EXISTS (
          SELECT 1 FROM public.member_access_profiles m
          JOIN public.access_profiles ap ON ap.id = m.profile_id
          JOIN public.team_members tm ON tm.team_id = m.team_id AND tm.user_id = m.user_id
          WHERE m.team_id = p.team_id AND m.user_id = _user_id
            AND ap.system_key IN ('finance_manager', 'project_manager')
            AND tm.member_kind IS DISTINCT FROM 'client_external'
            AND (m.all_projects OR EXISTS (SELECT 1 FROM public.member_access_project_scope s WHERE s.assignment_id = m.id AND s.project_id = p.id)))));
$function$;