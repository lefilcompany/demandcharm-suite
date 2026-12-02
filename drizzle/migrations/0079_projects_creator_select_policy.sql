CREATE POLICY "Creators can view own projects" ON public.projects FOR SELECT TO authenticated
  USING (created_by = (select auth.uid()));