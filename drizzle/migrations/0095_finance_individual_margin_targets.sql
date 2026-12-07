CREATE TABLE public.finance_contract_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_id, name)
);
CREATE TABLE public.finance_contract_type_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  contract_type_id uuid NOT NULL REFERENCES public.finance_contract_types(id) ON DELETE CASCADE,
  margin_target numeric NOT NULL CHECK (margin_target >= 0 AND margin_target < 1),
  valid_from date NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contract_type_id, valid_from)
);
CREATE TABLE public.finance_project_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  margin_target numeric NOT NULL CHECK (margin_target >= 0 AND margin_target < 1),
  valid_from date NOT NULL,
  reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, valid_from)
);
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS contract_type_id uuid REFERENCES public.finance_contract_types(id) ON DELETE SET NULL;
CREATE INDEX ON public.finance_contract_type_targets (contract_type_id, valid_from);
CREATE INDEX ON public.finance_project_targets (project_id, valid_from);
CREATE INDEX ON public.projects (contract_type_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.finance_contract_types, public.finance_contract_type_targets, public.finance_project_targets TO authenticated;
GRANT ALL ON public.finance_contract_types, public.finance_contract_type_targets, public.finance_project_targets TO service_role;
ALTER TABLE public.finance_contract_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_contract_type_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_project_targets ENABLE ROW LEVEL SECURITY;

DO $do$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['finance_contract_types','finance_contract_type_targets','finance_project_targets'] LOOP
    EXECUTE format($p$CREATE POLICY %1$s_select ON public.%1$s FOR SELECT TO authenticated
      USING (public.can_read_finance_structure((SELECT auth.uid()), team_id) OR public.has_finance_permission((SELECT auth.uid()), 'finance.view_project', team_id, NULL::uuid))$p$, t);
    EXECUTE format($p$CREATE POLICY %1$s_write ON public.%1$s FOR ALL TO authenticated
      USING (public.has_finance_permission((SELECT auth.uid()), 'finance.manage_settings', team_id, NULL::uuid))
      WITH CHECK (public.has_finance_permission((SELECT auth.uid()), 'finance.manage_settings', team_id, NULL::uuid))$p$, t);
    EXECUTE format('CREATE TRIGGER %1$s_audit AFTER INSERT OR UPDATE OR DELETE ON public.%1$s FOR EACH ROW EXECUTE FUNCTION public.finance_audit_trigger()', t);
  END LOOP;
END $do$;

-- consistency + closed-month guard for versioned targets
CREATE OR REPLACE FUNCTION public.finance_guard_target_version()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _closed date; _team uuid;
BEGIN
  IF TG_OP <> 'DELETE' THEN
    NEW.valid_from := date_trunc('month', NEW.valid_from)::date;
    IF TG_TABLE_NAME = 'finance_project_targets' THEN
      SELECT team_id INTO _team FROM projects WHERE id = NEW.project_id;
    ELSE
      SELECT team_id INTO _team FROM finance_contract_types WHERE id = NEW.contract_type_id;
    END IF;
    IF _team IS DISTINCT FROM NEW.team_id THEN RAISE EXCEPTION 'TEAM_MISMATCH'; END IF;
    SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = NEW.team_id AND status = 'closed';
    IF _closed IS NOT NULL AND NEW.valid_from <= _closed THEN
      RAISE EXCEPTION 'PERIOD_CLOSED' USING HINT = 'Crie uma nova vigência a partir de um mês aberto.';
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = OLD.team_id AND status = 'closed';
    IF _closed IS NOT NULL AND OLD.valid_from <= _closed AND EXISTS (SELECT 1 FROM teams WHERE id = OLD.team_id) THEN
      RAISE EXCEPTION 'PERIOD_CLOSED' USING HINT = 'Crie uma nova vigência a partir de um mês aberto.';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER trg_fctt_guard BEFORE INSERT OR UPDATE OR DELETE ON public.finance_contract_type_targets FOR EACH ROW EXECUTE FUNCTION public.finance_guard_target_version();
CREATE TRIGGER trg_fpt_guard BEFORE INSERT OR UPDATE OR DELETE ON public.finance_project_targets FOR EACH ROW EXECUTE FUNCTION public.finance_guard_target_version();

-- precedence: project adjustment → contract type → copied preset → team default (closed months come from snapshots upstream)
CREATE OR REPLACE FUNCTION public._finance_project_rates(_project_id uuid, _team_id uuid, _comp date)
RETURNS TABLE(tax_rate numeric, variable_rate numeric, margin_target numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(ps.tax_rate, tr.tax_rate), coalesce(ps.variable_rate, tr.variable_rate),
         coalesce(pt.margin_target, ct.margin_target, ps.margin_target, tr.margin_target)
  FROM public._finance_team_rates(_team_id, _comp) tr
  LEFT JOIN LATERAL (
    SELECT s.tax_rate, s.variable_rate, s.margin_target FROM public.finance_project_settings s
    JOIN public.projects p ON p.id = s.project_id AND p.finance_preset_id IS NOT NULL
    WHERE s.project_id = _project_id
    ORDER BY (s.valid_from <= _comp) DESC, CASE WHEN s.valid_from <= _comp THEN s.valid_from END DESC NULLS LAST, s.valid_from ASC
    LIMIT 1
  ) ps ON true
  LEFT JOIN LATERAL (
    SELECT t.margin_target FROM public.finance_project_targets t
    WHERE t.project_id = _project_id AND t.valid_from <= _comp ORDER BY t.valid_from DESC LIMIT 1
  ) pt ON true
  LEFT JOIN LATERAL (
    SELECT t.margin_target FROM public.projects p JOIN public.finance_contract_type_targets t ON t.contract_type_id = p.contract_type_id
    WHERE p.id = _project_id AND t.valid_from <= _comp ORDER BY t.valid_from DESC LIMIT 1
  ) ct ON true
$$;
REVOKE EXECUTE ON FUNCTION public._finance_project_rates(uuid, uuid, date) FROM PUBLIC, anon, authenticated;

-- source label for the UI (same order)
CREATE OR REPLACE FUNCTION public.get_project_margin_target(_project_id uuid, _comp date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _p projects; _c date := date_trunc('month', _comp)::date; _v numeric; _src text; _label text; _closed boolean;
BEGIN
  SELECT * INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL OR NOT (public.can_read_finance_structure((select auth.uid()), _p.team_id)
     OR public.has_finance_permission((select auth.uid()), 'finance.view_project', _p.team_id, NULL)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT EXISTS (SELECT 1 FROM finance_periods WHERE team_id = _p.team_id AND competence = _c AND status = 'closed') INTO _closed;
  SELECT margin_target INTO _v FROM finance_project_targets WHERE project_id = _project_id AND valid_from <= _c ORDER BY valid_from DESC LIMIT 1;
  IF _v IS NOT NULL THEN _src := 'project'; _label := 'Ajuste do projeto';
  ELSE
    SELECT t.margin_target, ct.name INTO _v, _label FROM finance_contract_type_targets t JOIN finance_contract_types ct ON ct.id = t.contract_type_id
      WHERE t.contract_type_id = _p.contract_type_id AND t.valid_from <= _c ORDER BY t.valid_from DESC LIMIT 1;
    IF _v IS NOT NULL THEN _src := 'contract_type'; _label := 'Tipo: ' || _label;
    ELSE
      SELECT r.margin_target INTO _v FROM public._finance_project_rates(_project_id, _p.team_id, _c) r;
      _src := CASE WHEN _p.finance_preset_id IS NOT NULL THEN 'preset' ELSE 'team' END;
      _label := CASE WHEN _src = 'preset' THEN 'Perfil copiado' ELSE 'Padrão da equipe' END;
    END IF;
  END IF;
  RETURN jsonb_build_object('margin_target', _v, 'source', _src, 'label', _label, 'closed', _closed);
END $$;
REVOKE EXECUTE ON FUNCTION public.get_project_margin_target(uuid, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_project_margin_target(uuid, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_project_contract_type(_project_id uuid, _contract_type_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _team uuid;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL OR NOT public.has_finance_permission((select auth.uid()), 'finance.manage_settings', _team, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _contract_type_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM finance_contract_types WHERE id = _contract_type_id AND team_id = _team) THEN RAISE EXCEPTION 'TEAM_MISMATCH'; END IF;
  UPDATE projects SET contract_type_id = _contract_type_id WHERE id = _project_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, details)
    VALUES (_team, (select auth.uid()), 'set_contract_type', 'projects', _project_id, jsonb_build_object('contract_type_id', _contract_type_id));
END $$;
REVOKE EXECUTE ON FUNCTION public.set_project_contract_type(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_project_contract_type(uuid, uuid) TO authenticated, service_role;