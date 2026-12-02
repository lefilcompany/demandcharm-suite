CREATE OR REPLACE FUNCTION public.is_team_admin_strict(_user_id uuid, _team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE user_id = _user_id AND team_id = _team_id AND role = 'admin')
$$;

CREATE OR REPLACE FUNCTION public.is_team_project_manager(_user_id uuid, _team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.member_access_profiles m
    JOIN public.access_profiles ap ON ap.id = m.profile_id
    JOIN public.team_members tm ON tm.team_id = m.team_id AND tm.user_id = m.user_id
    WHERE m.user_id = _user_id AND m.team_id = _team_id AND m.all_projects
      AND ap.system_key = 'project_manager' AND tm.member_kind IS DISTINCT FROM 'client_external')
$$;

CREATE OR REPLACE FUNCTION public.is_team_admin(_user_id uuid, _team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_team_admin_strict(_user_id, _team_id) OR public.is_team_project_manager(_user_id, _team_id)
$$;

CREATE OR REPLACE FUNCTION public.is_team_admin_or_moderator(_user_id uuid, _team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE user_id = _user_id AND team_id = _team_id AND role IN ('admin','moderator'))
      OR public.is_team_project_manager(_user_id, _team_id)
$$;

CREATE OR REPLACE FUNCTION public.is_team_admin_or_moderator_for_board(_user_id uuid, _board_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.boards b JOIN public.team_members tm ON tm.team_id = b.team_id
    WHERE b.id = _board_id AND tm.user_id = _user_id AND tm.role IN ('admin','moderator'))
  OR EXISTS (SELECT 1 FROM public.boards b WHERE b.id = _board_id AND public.is_team_project_manager(_user_id, b.team_id))
$$;

-- Finance stays owner-only (strict)
CREATE OR REPLACE FUNCTION public.can_manage_finance_access(_user_id uuid, _team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.has_role(_user_id, 'admin') OR public.is_team_admin_strict(_user_id, _team_id)
$$;

CREATE OR REPLACE FUNCTION public.get_my_finance_access(_team_id uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT auth.uid() AS uid),
  prof AS (SELECT m.id, m.all_projects, p.permissions FROM public.member_access_profiles m JOIN public.access_profiles p ON p.id = m.profile_id, me
           WHERE m.user_id = me.uid AND m.team_id = _team_id)
  SELECT jsonb_build_object(
    'is_global_admin', public.has_role((SELECT uid FROM me), 'admin'),
    'is_team_owner', public.is_team_admin_strict((SELECT uid FROM me), _team_id),
    'team_permissions', COALESCE((SELECT jsonb_agg(DISTINCT x) FROM (
        SELECT permission x FROM public.finance_permissions, me WHERE user_id = me.uid AND team_id = _team_id AND board_id IS NULL AND revoked_at IS NULL
        UNION SELECT unnest(permissions) FROM prof WHERE all_projects) q WHERE x LIKE 'finance.%'), '[]'::jsonb),
    'board_permissions', COALESCE((SELECT jsonb_agg(jsonb_build_object('board_id', b, 'permission', pm)) FROM (
        SELECT fp.board_id b, fp.permission pm FROM public.finance_permissions fp JOIN public.board_members bm ON bm.board_id = fp.board_id AND bm.user_id = fp.user_id AND bm.role::text <> 'requester', me
          WHERE fp.user_id = me.uid AND fp.team_id = _team_id AND fp.board_id IS NOT NULL AND fp.revoked_at IS NULL
        UNION
        SELECT DISTINCT pb.board_id, unnest(prof.permissions) FROM prof JOIN public.member_access_project_scope s ON s.assignment_id = prof.id
          JOIN public.project_boards pb ON pb.project_id = s.project_id AND (pb.valid_to IS NULL OR pb.valid_to >= current_date)
          WHERE NOT prof.all_projects AND NOT EXISTS (SELECT 1 FROM public.board_members bm, me WHERE bm.board_id = pb.board_id AND bm.user_id = me.uid AND bm.role::text = 'requester')
      ) q WHERE pm LIKE 'finance.%'), '[]'::jsonb)
  ) WHERE public.is_team_member(auth.uid(), _team_id) OR public.has_role(auth.uid(), 'admin')
$function$;

CREATE OR REPLACE FUNCTION public.grant_finance_permission(_team_id uuid, _user_id uuid, _permission text, _board_id uuid DEFAULT NULL::uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _me uuid := auth.uid(); _id uuid;
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED'; END IF;
  IF NOT public.has_role(_me, 'admin') THEN
    IF _me = _user_id THEN RAISE EXCEPTION 'CANNOT_GRANT_SELF'; END IF;
    IF NOT public.is_team_admin_strict(_me, _team_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  END IF;
  IF NOT public.is_team_member(_user_id, _team_id) THEN RAISE EXCEPTION 'USER_NOT_IN_TEAM'; END IF;
  IF _board_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.board_members WHERE board_id = _board_id AND user_id = _user_id AND role::text <> 'requester') THEN
    RAISE EXCEPTION 'USER_NOT_ON_BOARD';
  END IF;
  SELECT id INTO _id FROM public.finance_permissions WHERE team_id = _team_id AND user_id = _user_id AND permission = _permission
    AND board_id IS NOT DISTINCT FROM _board_id AND revoked_at IS NULL;
  IF _id IS NOT NULL THEN RETURN _id; END IF;
  INSERT INTO public.finance_permissions(team_id, board_id, user_id, permission, granted_by)
  VALUES (_team_id, _board_id, _user_id, _permission, _me) RETURNING id INTO _id;
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, after_data)
  VALUES (_team_id, _me, 'grant', 'finance_permissions', _id, jsonb_build_object('user_id', _user_id, 'permission', _permission, 'board_id', _board_id));
  RETURN _id;
END $function$;

DROP POLICY IF EXISTS "Team admins can manage API keys" ON public.api_keys;
CREATE POLICY "Team admins can manage API keys" ON public.api_keys FOR ALL TO authenticated
  USING (public.is_team_admin_strict((select auth.uid()), team_id));

-- Project managers join every team board as coordinator
CREATE OR REPLACE FUNCTION public.sync_project_manager_boards()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF public.is_team_project_manager(NEW.user_id, NEW.team_id) THEN
    INSERT INTO public.board_members (board_id, user_id, role, added_by)
    SELECT b.id, NEW.user_id, 'moderator'::team_role, NEW.user_id FROM public.boards b WHERE b.team_id = NEW.team_id
    ON CONFLICT (board_id, user_id) DO UPDATE SET role = 'moderator'::team_role WHERE board_members.role <> 'admin';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_sync_project_manager_boards ON public.member_access_profiles;
CREATE TRIGGER trg_sync_project_manager_boards AFTER INSERT OR UPDATE ON public.member_access_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_project_manager_boards();

CREATE OR REPLACE FUNCTION public.add_project_managers_to_new_board()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  INSERT INTO public.board_members (board_id, user_id, role, added_by)
  SELECT NEW.id, m.user_id, 'moderator'::team_role, NEW.created_by
  FROM public.member_access_profiles m WHERE m.team_id = NEW.team_id AND public.is_team_project_manager(m.user_id, NEW.team_id)
  ON CONFLICT (board_id, user_id) DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_add_project_managers_to_new_board ON public.boards;
CREATE TRIGGER trg_add_project_managers_to_new_board AFTER INSERT ON public.boards
  FOR EACH ROW EXECUTE FUNCTION public.add_project_managers_to_new_board();

REVOKE EXECUTE ON FUNCTION public.sync_project_manager_boards() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.add_project_managers_to_new_board() FROM PUBLIC, anon, authenticated;