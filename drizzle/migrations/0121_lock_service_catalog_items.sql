-- The catalog template is only read by SECURITY DEFINER public.seed_team_service_catalog (service_role);
-- no client reads it directly, so no client role needs access.
DROP POLICY IF EXISTS "Signed-in users can view service catalog" ON public.service_catalog_items;
REVOKE ALL ON public.service_catalog_items FROM anon, authenticated;
GRANT ALL ON public.service_catalog_items TO service_role;