CREATE OR REPLACE FUNCTION public.requester_can_read_work(_uid uuid, _board uuid, _team uuid, _creator uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT _uid IS NOT NULL AND (_creator = _uid OR NOT (
   COALESCE((SELECT bm.role = 'requester' FROM board_members bm WHERE bm.board_id=_board AND bm.user_id=_uid),
     EXISTS (SELECT 1 FROM board_members bm JOIN boards b ON b.id=bm.board_id WHERE bm.user_id=_uid AND bm.role='requester' AND b.team_id=_team)
     OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.user_id=_uid AND tm.team_id=_team AND tm.role='requester'))
 ));
$$;
REVOKE ALL ON FUNCTION public.requester_can_read_work(uuid,uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.requester_can_read_work(uuid,uuid,uuid,uuid) TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.requester_can_read_demand(_uid uuid, _demand uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM demands d WHERE d.id=_demand AND public.requester_can_read_work(_uid,d.board_id,d.team_id,d.created_by));
$$;
REVOKE ALL ON FUNCTION public.requester_can_read_demand(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.requester_can_read_demand(uuid,uuid) TO authenticated, service_role;
CREATE POLICY requester_own_demands ON public.demands AS RESTRICTIVE FOR SELECT TO authenticated USING (public.requester_can_read_work((select auth.uid()),board_id,team_id,created_by));
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['demand_interactions','demand_attachments','demand_assignees','demand_subtasks','demand_time_entries','demand_due_date_changes','demand_github_issues'] LOOP
 EXECUTE format('CREATE POLICY requester_own_demand_details ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (public.requester_can_read_demand((select auth.uid()),demand_id))',t);
END LOOP; END $$;
CREATE POLICY requester_search_scope ON public.search_documents AS RESTRICTIVE FOR SELECT TO authenticated USING (
 CASE WHEN entity_type='demand' THEN public.requester_can_read_demand((select auth.uid()),entity_id)
 WHEN entity_type='request' THEN EXISTS(SELECT 1 FROM demand_requests r WHERE r.id=entity_id AND public.requester_can_read_work((select auth.uid()),r.board_id,r.team_id,r.created_by)) ELSE true END);
CREATE POLICY requester_attachment_scope ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING (
 bucket_id <> 'demand-attachments' OR (
 NOT EXISTS(SELECT 1 FROM public.demand_attachments a WHERE a.file_path=name AND NOT public.requester_can_read_demand((select auth.uid()),a.demand_id))
 AND NOT EXISTS(SELECT 1 FROM public.demand_request_attachments a JOIN public.demand_requests r ON r.id=a.demand_request_id WHERE a.file_path=name AND NOT public.requester_can_read_work((select auth.uid()),r.board_id,r.team_id,r.created_by))
 ));
CREATE OR REPLACE FUNCTION public.can_access_demand(_user_id uuid,_demand_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM demands d WHERE d.id=_demand_id AND (d.created_by=_user_id OR d.board_id IN(SELECT get_user_board_ids(_user_id))) AND public.requester_can_read_work(_user_id,d.board_id,d.team_id,d.created_by));
$$;
DO $$ DECLARE f record; old text; fresh text; BEGIN
 FOR f IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('board_demand_facts','get_project_board_demands','get_user_project_demand_ids','match_board_documents') LOOP
 old := pg_get_functiondef(f.oid); fresh := old;
 IF f.proname='board_demand_facts' THEN fresh:=replace(old,'AND dm.archived = false','AND dm.archived = false AND public.requester_can_read_work((select auth.uid()),dm.board_id,dm.team_id,dm.created_by)');
 ELSIF f.proname='get_project_board_demands' THEN fresh:=replace(old,'WHERE d.board_id = _board_id AND NOT COALESCE(d.archived, false)','WHERE d.board_id = _board_id AND NOT COALESCE(d.archived, false) AND public.requester_can_read_work(_uid,d.board_id,d.team_id,d.created_by)');
 ELSIF f.proname='get_user_project_demand_ids' THEN fresh:=replace(replace(old,'b.team_id=d.team_id','b.team_id=d.team_id AND public.requester_can_read_work((select auth.uid()),d.board_id,d.team_id,d.created_by)'), 'd.team_id=vp.team_id;', 'd.team_id=vp.team_id AND public.requester_can_read_work((select auth.uid()),d.board_id,d.team_id,d.created_by);');
 ELSIF f.proname='match_board_documents' THEN fresh:=replace(old,'AND d.embedding IS NOT NULL','AND d.embedding IS NOT NULL AND (CASE WHEN d.entity_type=''demand'' THEN public.requester_can_read_demand((select auth.uid()),d.entity_id) WHEN d.entity_type=''request'' THEN EXISTS(SELECT 1 FROM demand_requests r WHERE r.id=d.entity_id AND public.requester_can_read_work((select auth.uid()),r.board_id,r.team_id,r.created_by)) ELSE true END)'); END IF;
 IF fresh=old THEN RAISE EXCEPTION 'Visibility patch did not match %',f.proname; END IF; EXECUTE fresh;
 END LOOP;
END $$;