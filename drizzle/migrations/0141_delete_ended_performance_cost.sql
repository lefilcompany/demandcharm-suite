CREATE OR REPLACE FUNCTION public.finance_delete_ended_performance_cost(_cost_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _uid uuid := (select auth.uid());
  _cost public.finance_performance_costs%ROWTYPE;
  _before jsonb;
BEGIN
  SELECT * INTO _cost FROM public.finance_performance_costs WHERE id = _cost_id FOR UPDATE;
  IF _cost.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF _uid IS NULL OR NOT public.has_finance_permission(_uid, 'finance.manage_settings', _cost.team_id, NULL) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _cost.valid_to IS NULL THEN RAISE EXCEPTION 'COST_NOT_ENDED'; END IF;

  _before := jsonb_build_object(
    'cost', to_jsonb(_cost),
    'versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'version', to_jsonb(v),
        'targets', coalesce((SELECT jsonb_agg(to_jsonb(t)) FROM public.finance_performance_cost_targets t WHERE t.version_id = v.id), '[]'::jsonb)
      ) ORDER BY v.valid_from)
      FROM public.finance_performance_cost_versions v WHERE v.cost_id = _cost.id
    ), '[]'::jsonb)
  );
  DELETE FROM public.finance_performance_costs WHERE id = _cost.id;
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data, after_data)
    VALUES (_cost.team_id, _uid, 'delete', 'finance_performance_costs', _cost.id, _before, NULL);
END $$;
REVOKE ALL ON FUNCTION public.finance_delete_ended_performance_cost(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_delete_ended_performance_cost(uuid) TO authenticated, service_role;