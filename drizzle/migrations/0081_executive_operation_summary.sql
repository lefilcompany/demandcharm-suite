ALTER TABLE public.finance_periods ADD COLUMN operation_data jsonb;
COMMENT ON COLUMN public.finance_periods.operation_data IS 'Frozen unattributed operation amounts at closing (1.0-12); NULL on legacy closings means unavailable, never recompute live.';

CREATE OR REPLACE FUNCTION public._finance_legacy_project(_board uuid, _comp date)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT CASE WHEN count(DISTINCT p.id)=1 THEN (array_agg(DISTINCT p.id))[1] END
 FROM projects p JOIN project_boards b ON b.project_id=p.id
 WHERE p.finance_enabled AND b.board_id=_board
 AND b.valid_from <= (date_trunc('month',_comp)+interval '1 month - 1 day')::date
 AND (b.valid_to IS NULL OR b.valid_to>=date_trunc('month',_comp)::date)
$$;
REVOKE ALL ON FUNCTION public._finance_legacy_project(uuid,date) FROM PUBLIC, anon, authenticated;

-- Narrow legacy board fallback in the shared canonical project-month reader, not just in the executive screen.
DO $$ DECLARE s text; BEGIN
 SELECT pg_get_functiondef('public._finance_project_month_live'::regproc) INTO s;
 IF position('(project_id IS NULL AND board_id = ANY(_boards))' in s)=0 THEN RAISE EXCEPTION 'UNEXPECTED_PROJECT_READER'; END IF;
 s:=replace(s,'(project_id IS NULL AND board_id = ANY(_boards))','(project_id IS NULL AND public._finance_legacy_project(board_id, _comp) = _project_id)');
 s:=replace(s,'WHERE al.board_id = ANY(_boards);','WHERE public._finance_legacy_project(al.board_id, _comp) = _project_id;');
 EXECUTE s;
 -- A board adjustment is attributed only if that board belongs to exactly one project snapshot for the period.
 SELECT pg_get_functiondef('public._finance_project_month'::regproc) INTO s;
 IF position('board_id = ANY(_boards)' in s)=0 THEN RAISE EXCEPTION 'UNEXPECTED_SNAPSHOT_READER'; END IF;
 s:=replace(s,'board_id = ANY(_boards)','board_id = ANY(_boards) AND (SELECT count(*) FROM public.finance_project_snapshots fs WHERE fs.period_id = _pid AND fs.data->''board_ids'' @> jsonb_build_array(board_id::text)) = 1');
 EXECUTE s;
END $$;

CREATE OR REPLACE FUNCTION public._finance_operation_outside_live(_team uuid, _comp date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE g numeric; tax numeric; direct numeric; allocated numeric; share jsonb; details jsonb; rate numeric;
BEGIN
 SELECT coalesce((SELECT tax_rate FROM finance_team_defaults WHERE team_id=_team AND valid_from<=_comp ORDER BY valid_from DESC LIMIT 1),
   (SELECT tax_rate FROM finance_settings WHERE team_id=_team AND board_id IS NULL LIMIT 1),0.21) INTO rate;
 SELECT coalesce(sum(fr.gross_amount),0),coalesce(jsonb_agg(jsonb_build_object('id',fr.id,'kind','revenue','description',fr.description,'amount',fr.gross_amount)), '[]')
 INTO g,details FROM finance_revenues fr
 WHERE fr.team_id=_team AND date_trunc('month',fr.competence)::date=_comp
 AND NOT EXISTS(SELECT 1 FROM projects p WHERE p.finance_enabled AND p.team_id=_team
 AND p.id=coalesce(fr.project_id,public._finance_legacy_project(fr.board_id,_comp)));
 tax:=round(g*rate,2);
 SELECT coalesce(sum(e.amount),0), details || coalesce(jsonb_agg(jsonb_build_object('id',e.id,'kind','expense','description',e.description,'amount',e.amount)), '[]')
 INTO direct,details FROM finance_expenses e WHERE e.team_id=_team AND e.allocation_method IS NULL
 AND date_trunc('month',e.competence)::date=_comp
 AND NOT EXISTS(SELECT 1 FROM projects p WHERE p.finance_enabled AND p.team_id=_team
 AND p.id=coalesce(e.project_id,public._finance_legacy_project(e.board_id,_comp)));
 share:=public._finance_team_cost_share(_team,_comp);
 IF coalesce((share->>'configured')::boolean,false) THEN
   SELECT round(coalesce((share->>'fixa')::numeric,0)+coalesce((share->>'operacional')::numeric,0)+coalesce((share->>'administrativa')::numeric,0)
    -coalesce(sum((x->>'fixa')::numeric+(x->>'operacional')::numeric+(x->>'administrativa')::numeric),0),2)
   INTO allocated FROM jsonb_array_elements(share->'projects') x
   WHERE EXISTS(SELECT 1 FROM projects p WHERE p.id=(x->>'id')::uuid AND p.finance_enabled);
 ELSE
   SELECT round(coalesce((SELECT sum(amount) FROM finance_expenses e WHERE e.team_id=_team AND e.allocation_method IS NOT NULL
     AND date_trunc('month',e.competence)::date=_comp),0)-coalesce(sum(a.amount) FILTER(WHERE public._finance_legacy_project(a.board_id,_comp) IS NOT NULL),0),2)
   INTO allocated FROM public._finance_allocations(_team,_comp,_comp) a;
 END IF;
 RETURN jsonb_build_object('gross',round(g,2),'tax',tax,'direct_expenses',round(direct,2),'team_cost',0,'allocated_expenses',allocated,'sources',details);
END $$;
REVOKE ALL ON FUNCTION public._finance_operation_outside_live(uuid,date) FROM PUBLIC, anon, authenticated;

-- Freeze outside values in the existing closing transaction, before the period is marked closed.
DO $$ DECLARE s text; BEGIN
 SELECT pg_get_functiondef('public.finance_close_period'::regproc) INTO s;
 IF position('_totals jsonb;' in s)=0 THEN RAISE EXCEPTION 'UNEXPECTED_CLOSE_READER'; END IF;
 s:=replace(s,'_totals jsonb;','_totals jsonb; _operation jsonb;');
 s:=replace(s,'PERFORM public.finance_freeze_member_costs(_team_id, m);','_operation := public._finance_operation_outside_live(_team_id, m); PERFORM public.finance_freeze_member_costs(_team_id, m);');
 s:=replace(s,'settings, checklist, totals, closed_by)','settings, checklist, totals, closed_by, operation_data)');
 s:=replace(s,'_chk, _totals, _me) RETURNING','_chk, _totals, _me, _operation) RETURNING');
 EXECUTE s;
END $$;

CREATE OR REPLACE FUNCTION public.get_team_unattributed_summary(_team_id uuid, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE uid uuid:=(select auth.uid()); m date; period uuid; closed boolean; data jsonb; adj jsonb; out jsonb:='[]'; a record; ownership int;
BEGIN
 IF NOT public.has_finance_permission(uid,'finance.view_team',_team_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF _to<_from OR _to>_from+interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
 FOR m IN SELECT generate_series(date_trunc('month',_from),date_trunc('month',_to),interval '1 month')::date LOOP
   SELECT id,status<>'open',operation_data INTO period,closed,data FROM finance_periods WHERE team_id=_team_id AND competence=m;
   IF NOT coalesce(closed,false) THEN data:=public._finance_operation_outside_live(_team_id,m); END IF;
   adj:='[]';
   FOR a IN SELECT id,board_id,target,amount,reason FROM finance_period_adjustments WHERE period_id=period LOOP
     SELECT count(*) INTO ownership FROM finance_project_snapshots s JOIN projects p ON p.id=s.project_id
     WHERE s.period_id=period AND p.finance_enabled AND s.data->'board_ids' @> jsonb_build_array(a.board_id::text);
     adj:=adj||jsonb_build_array(jsonb_build_object('id',a.id,'board_id',a.board_id,'target',a.target,'amount',a.amount,'reason',a.reason,'attributed',ownership=1));
   END LOOP;
   out:=out||jsonb_build_array(jsonb_build_object('competence',m,'closed',coalesce(closed,false),'available',data IS NOT NULL,'outside',data,'adjustments',adj));
 END LOOP;
 RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.get_team_unattributed_summary(uuid,date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_team_unattributed_summary(uuid,date,date) TO authenticated,service_role;