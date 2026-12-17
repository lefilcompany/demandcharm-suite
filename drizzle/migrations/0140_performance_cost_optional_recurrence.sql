ALTER TABLE public.finance_performance_cost_versions ADD COLUMN recurring boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.finance_performance_cost_versions.recurring IS 'False: charge only in this version start month. True: monthly until next version or cost end.';
CREATE OR REPLACE FUNCTION public.finance_save_performance_cost_recurrence(_cost_id uuid, _team_id uuid, _name text, _monthly_amount numeric, _valid_from date, _performance_ids uuid[], _recurring boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _before jsonb; _after jsonb;
BEGIN
 IF _recurring IS NULL THEN RAISE EXCEPTION 'INVALID_RECURRENCE'; END IF;
 SELECT to_jsonb(v) INTO _before FROM public.finance_performance_cost_versions v WHERE v.cost_id = _cost_id AND v.valid_from = date_trunc('month', _valid_from)::date;
 -- Reuse authorization, target validation, row lock and closed-period guard atomically.
 _id := public.finance_save_performance_cost(_cost_id, _team_id, _name, _monthly_amount, _valid_from, _performance_ids);
 UPDATE public.finance_performance_cost_versions SET recurring = _recurring WHERE cost_id = _id AND valid_from = date_trunc('month', _valid_from)::date RETURNING to_jsonb(finance_performance_cost_versions) INTO _after;
 INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data, after_data)
 VALUES (_team_id, (select auth.uid()), 'update', 'finance_performance_cost_versions', (_after->>'id')::uuid, _before, _after);
 RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.finance_save_performance_cost_recurrence(uuid,uuid,text,numeric,date,uuid[],boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_save_performance_cost_recurrence(uuid,uuid,text,numeric,date,uuid[],boolean) TO authenticated, service_role;
DO $$
DECLARE _definition text; _old text := 'SELECT v.id, v.monthly_amount FROM public.finance_performance_cost_versions v'; _filter text := 'WHERE c.team_id = _team_id AND (c.valid_to IS NULL OR c.valid_to >= mm.m)';
BEGIN
 SELECT pg_get_functiondef('public._finance_performance_cost_share(uuid,date)'::regprocedure) INTO _definition;
 IF strpos(_definition,_old)=0 OR strpos(_definition,_filter)=0 THEN RAISE EXCEPTION 'UNEXPECTED_SHARE_DEFINITION'; END IF;
 _definition := replace(_definition,_old,'SELECT v.id, v.monthly_amount, v.valid_from, v.recurring FROM public.finance_performance_cost_versions v');
 _definition := replace(_definition,_filter,_filter || ' AND (v.recurring OR v.valid_from = mm.m)');
 EXECUTE _definition;
END $$;