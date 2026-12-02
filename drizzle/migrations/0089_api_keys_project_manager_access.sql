DROP POLICY IF EXISTS "Team admins can manage API keys" ON public.api_keys;
CREATE POLICY "Team admins can manage API keys" ON public.api_keys FOR ALL TO authenticated
  USING (public.is_team_admin((select auth.uid()), team_id));