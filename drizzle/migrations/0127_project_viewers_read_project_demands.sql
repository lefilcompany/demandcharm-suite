CREATE OR REPLACE FUNCTION public.get_user_project_demand_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
 WITH visible_projects AS MATERIALIZED (
   SELECT p.id, p.team_id FROM public.projects p
   WHERE public.can_view_project((select auth.uid()), p.id)
 ), exclusive_boards AS (
   SELECT DISTINCT pb.project_id, pb.board_id, vp.team_id
   FROM public.project_boards pb JOIN visible_projects vp ON vp.id=pb.project_id
   WHERE pb.valid_from <= (now() AT TIME ZONE 'America/Sao_Paulo')::date
     AND (pb.valid_to IS NULL OR pb.valid_to >= (now() AT TIME ZONE 'America/Sao_Paulo')::date)
     AND NOT EXISTS (
       SELECT 1 FROM public.project_boards other
       WHERE other.board_id=pb.board_id AND other.project_id<>pb.project_id
       AND other.valid_from <= (now() AT TIME ZONE 'America/Sao_Paulo')::date
       AND (other.valid_to IS NULL OR other.valid_to >= (now() AT TIME ZONE 'America/Sao_Paulo')::date)
     )
 )
 SELECT d.id FROM public.demands d JOIN exclusive_boards b ON b.board_id=d.board_id AND b.team_id=d.team_id
 UNION
 SELECT d.id FROM public.project_demands pd JOIN visible_projects vp ON vp.id=pd.project_id
 JOIN public.demands d ON d.id=pd.demand_id AND d.team_id=vp.team_id;
$$;
REVOKE ALL ON FUNCTION public.get_user_project_demand_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_project_demand_ids() TO authenticated, service_role;
CREATE POLICY "Project viewers can read project demands" ON public.demands FOR SELECT TO authenticated
 USING (id IN (SELECT public.get_user_project_demand_ids()));
CREATE POLICY "Project viewers can read demand stages" ON public.demand_statuses FOR SELECT TO authenticated
 USING (id IN (SELECT d.status_id FROM public.demands d WHERE d.id IN (SELECT public.get_user_project_demand_ids())));
CREATE POLICY "Project viewers can read explicit demand links" ON public.project_demands FOR SELECT TO authenticated
 USING (public.can_view_project((select auth.uid()), project_id));