CREATE TABLE public.finance_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name text NOT NULL,
  document text,
  note text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX finance_clients_team_document_uniq ON public.finance_clients(team_id, document) WHERE document IS NOT NULL AND document <> '';
CREATE INDEX finance_clients_team_idx ON public.finance_clients(team_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.finance_clients TO authenticated;
GRANT ALL ON public.finance_clients TO service_role;
ALTER TABLE public.finance_clients ENABLE ROW LEVEL SECURITY;
CREATE POLICY finance_clients_select ON public.finance_clients FOR SELECT TO authenticated
  USING (public.can_read_finance_structure((SELECT auth.uid()), team_id) OR public.has_finance_permission((SELECT auth.uid()), 'finance.view_project', team_id, NULL::uuid));
CREATE POLICY finance_clients_write ON public.finance_clients FOR ALL TO authenticated
  USING (public.has_finance_permission((SELECT auth.uid()), 'finance.manage_settings', team_id, NULL::uuid))
  WITH CHECK (public.has_finance_permission((SELECT auth.uid()), 'finance.manage_settings', team_id, NULL::uuid));

ALTER TABLE public.projects ADD COLUMN client_id uuid REFERENCES public.finance_clients(id) ON DELETE SET NULL;
CREATE INDEX projects_client_idx ON public.projects(client_id);
ALTER TABLE public.finance_scenarios ADD COLUMN client_id uuid REFERENCES public.finance_clients(id) ON DELETE SET NULL;
CREATE INDEX finance_scenarios_client_idx ON public.finance_scenarios(client_id);

CREATE OR REPLACE FUNCTION public.set_project_client(_project_id uuid, _client_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _team uuid; _old uuid;
BEGIN
  SELECT team_id, client_id INTO _team, _old FROM projects WHERE id = _project_id;
  IF _team IS NULL OR NOT public.has_finance_permission((select auth.uid()), 'finance.manage_settings', _team, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _client_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM finance_clients WHERE id = _client_id AND team_id = _team) THEN RAISE EXCEPTION 'TEAM_MISMATCH'; END IF;
  UPDATE projects SET client_id = _client_id WHERE id = _project_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_team, (select auth.uid()), 'set_client', 'projects', _project_id,
      jsonb_build_object('client_id', _old), jsonb_build_object('client_id', _client_id));
END $$;
REVOKE EXECUTE ON FUNCTION public.set_project_client(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_project_client(uuid, uuid) TO authenticated;