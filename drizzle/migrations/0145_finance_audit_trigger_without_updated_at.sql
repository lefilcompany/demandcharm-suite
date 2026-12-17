-- The audit trigger runs AFTER the write on every finance table, so assigning NEW.updated_at never changed the stored row.
-- On tables without that column (finance_project_targets, finance_contract_types, finance_contract_type_targets)
-- the assignment raised 42703 and refused every insert/update: project margin targets could never be saved.
CREATE OR REPLACE FUNCTION public.finance_audit_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data, after_data)
  VALUES (COALESCE(NEW.team_id, OLD.team_id), (select auth.uid()), lower(TG_OP), TG_TABLE_NAME, COALESCE(NEW.id, OLD.id),
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END);
  RETURN COALESCE(NEW, OLD);
END $$;