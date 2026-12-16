-- Fonte única das horas reais por projeto: fatias do mês (sem sobreposição) + destino financeiro da demanda.
CREATE OR REPLACE FUNCTION public._finance_project_hours(_team_id uuid, _from date, _to date)
 RETURNS TABLE(competence date, demand_id uuid, board_id uuid, project_id uuid, hours numeric)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT m.m::date, s.demand_id, d.board_id, a.project_id, sum(s.hours)
  FROM generate_series(date_trunc('month', _from), date_trunc('month', _to), interval '1 month') m(m)
  CROSS JOIN LATERAL public._finance_time_slices(_team_id, m.m::date) s
  JOIN public.demands d ON d.id = s.demand_id
  LEFT JOIN public.finance_demand_attributions a ON a.demand_id = s.demand_id AND a.competence = m.m::date
  GROUP BY 1, 2, 3, 4
$function$;
REVOKE EXECUTE ON FUNCTION public._finance_project_hours(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._finance_project_hours(uuid, date, date) TO service_role;

-- Todos os meses que cada registro de horas atravessa, não só o mês de início.
CREATE OR REPLACE FUNCTION public.finance_reattribute_demand_all_months(_demand_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _m date;
BEGIN
  FOR _m IN
    SELECT DISTINCT g::date FROM public.demand_time_entries te
    CROSS JOIN LATERAL generate_series(greatest(public._sp_month(te.started_at), date '2020-01-01')::timestamp,
                                       public._sp_month(coalesce(te.ended_at, now()))::timestamp, interval '1 month') g
    WHERE te.demand_id = _demand_id AND te.started_at IS NOT NULL
    UNION SELECT public._sp_month(now())
  LOOP
    PERFORM public.finance_auto_attribute_demand(_demand_id, _m);
  END LOOP;
END $function$;

-- Horas lançadas em mês diferente do da criação da demanda também ganham destino.
CREATE OR REPLACE FUNCTION public.trg_time_entry_finance_attribution()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _m date;
BEGIN
  BEGIN
    IF EXISTS (SELECT 1 FROM public.project_demands pd WHERE pd.demand_id = NEW.demand_id)
       OR EXISTS (SELECT 1 FROM public.demands d JOIN public.project_boards pb ON pb.board_id = d.board_id WHERE d.id = NEW.demand_id) THEN
      FOR _m IN SELECT g::date FROM generate_series(greatest(public._sp_month(NEW.started_at), date '2020-01-01')::timestamp,
                                                    public._sp_month(coalesce(NEW.ended_at, now()))::timestamp, interval '1 month') g LOOP
        IF NOT EXISTS (SELECT 1 FROM public.finance_demand_attributions a WHERE a.demand_id = NEW.demand_id AND a.competence = _m) THEN
          PERFORM public.finance_auto_attribute_demand(NEW.demand_id, _m);
        END IF;
      END LOOP;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'finance attribution skipped for time entry %: %', NEW.id, SQLERRM; -- nunca bloqueia o timer
  END;
  RETURN NULL;
END $function$;
REVOKE EXECUTE ON FUNCTION public.trg_time_entry_finance_attribution() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_time_entry_finance_attribution ON public.demand_time_entries;
CREATE TRIGGER trg_time_entry_finance_attribution
  AFTER INSERT OR UPDATE OF started_at, ended_at, demand_id ON public.demand_time_entries
  FOR EACH ROW EXECUTE FUNCTION public.trg_time_entry_finance_attribution();

-- Ligar/desligar o financeiro recalcula todos os meses em aberto, inclusive demandas arquivadas com horas.
CREATE OR REPLACE FUNCTION public.trg_project_finance_toggle()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _d record;
BEGIN
  IF NEW.finance_enabled IS DISTINCT FROM OLD.finance_enabled THEN
    FOR _d IN
      SELECT d.id FROM public.demands d
      WHERE (EXISTS (SELECT 1 FROM public.project_boards pb WHERE pb.board_id = d.board_id AND pb.project_id = NEW.id)
             OR EXISTS (SELECT 1 FROM public.project_demands pd WHERE pd.demand_id = d.id AND pd.project_id = NEW.id))
        AND (COALESCE(d.archived, false) = false OR EXISTS (SELECT 1 FROM public.demand_time_entries te WHERE te.demand_id = d.id))
    LOOP
      PERFORM public.finance_reattribute_demand_all_months(_d.id);
    END LOOP;
  END IF;
  RETURN NEW;
END $function$;

-- Previsto × Realizado: horas pela fonte única.
CREATE OR REPLACE FUNCTION public.get_team_plan_vs_actual(_team_id uuid, _from date, _to date, _project_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _now date := public._sp_month(now()); _out jsonb;
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF _to < _from OR _to > _from + interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  WITH h AS (
    SELECT x.competence, x.project_id, round(sum(x.hours), 2) AS hrs
    FROM public._finance_project_hours(_team_id, _from, least(_to, _now)) x
    WHERE x.project_id IS NOT NULL GROUP BY 1, 2 HAVING sum(x.hours) > 0
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('project_id', p.id, 'competence', m.m,
      'is_future', m.m > _now,
      'gross_realized', CASE WHEN m.m > _now THEN NULL ELSE (SELECT round(sum(r.gross_amount), 2) FROM finance_revenues r
          WHERE r.team_id = _team_id AND r.status = 'realized' AND date_trunc('month', r.competence)::date = m.m
            AND (r.project_id = p.id OR (r.project_id IS NULL AND public._finance_legacy_project(r.board_id, m.m) = p.id))) END,
      'hours_realized', (SELECT h.hrs FROM h WHERE h.project_id = p.id AND h.competence = m.m),
      'installments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'contract_id', r.contract_id, 'gross', r.gross_amount, 'status', r.status, 'description', r.description) ORDER BY r.gross_amount DESC), '[]'::jsonb)
          FROM finance_revenues r
          WHERE r.team_id = _team_id AND date_trunc('month', r.competence)::date = m.m
            AND (r.project_id = p.id OR (r.project_id IS NULL AND public._finance_legacy_project(r.board_id, m.m) = p.id)))
    ) ORDER BY p.name, m.m), '[]'::jsonb) INTO _out
  FROM projects p
  CROSS JOIN LATERAL (SELECT generate_series(date_trunc('month', _from), date_trunc('month', _to), interval '1 month')::date m) m
  WHERE p.team_id = _team_id AND p.finance_enabled AND (_project_id IS NULL OR p.id = _project_id);
  RETURN _out;
END $function$;

-- Sumário: horas registradas por projeto pela fonte única (projeto com financeiro desligado: horas dos quadros/demandas vinculados no mês).
CREATE OR REPLACE FUNCTION public.get_team_projects_hours(_team_id uuid, _from date, _to date)
 RETURNS TABLE(project_id uuid, name text, status text, finance_enabled boolean, hours_registered numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid());
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  RETURN QUERY
  WITH h AS MATERIALIZED (
    SELECT x.competence AS comp, x.demand_id AS did, x.board_id AS bid, x.project_id AS pid, x.hours AS hrs
    FROM public._finance_project_hours(_team_id, _from, _to) x
  )
  SELECT p.id, p.name, p.status, p.finance_enabled,
    round(COALESCE(CASE WHEN p.finance_enabled THEN (SELECT sum(h.hrs) FROM h WHERE h.pid = p.id)
      ELSE (SELECT sum(h.hrs) FROM h
            WHERE EXISTS (SELECT 1 FROM project_demands pd WHERE pd.project_id = p.id AND pd.demand_id = h.did)
               OR EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = p.id AND pb.board_id = h.bid
                          AND pb.valid_from <= (h.comp + interval '1 month - 1 day')::date AND (pb.valid_to IS NULL OR pb.valid_to >= h.comp))) END, 0), 2)
  FROM projects p WHERE p.team_id = _team_id ORDER BY p.name;
END $function$;

-- Correção: horas já registradas em quadros/demandas de projeto com financeiro ligado e ainda sem destino no mês.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT te.demand_id, g::date AS m
    FROM public.demand_time_entries te
    JOIN public.demands d ON d.id = te.demand_id
    CROSS JOIN LATERAL generate_series(greatest(public._sp_month(te.started_at), date '2020-01-01')::timestamp,
                                       public._sp_month(coalesce(te.ended_at, now()))::timestamp, interval '1 month') g
    LEFT JOIN public.finance_demand_attributions a ON a.demand_id = te.demand_id AND a.competence = g::date
    WHERE te.started_at IS NOT NULL AND a.project_id IS NULL AND coalesce(a.status, '') <> 'manual'
      AND (EXISTS (SELECT 1 FROM public.project_demands pd JOIN public.projects p ON p.id = pd.project_id AND p.finance_enabled WHERE pd.demand_id = te.demand_id)
        OR EXISTS (SELECT 1 FROM public.project_boards pb JOIN public.projects p ON p.id = pb.project_id AND p.finance_enabled
                   WHERE pb.board_id = d.board_id AND pb.valid_from <= (g::date + interval '1 month - 1 day')::date
                     AND (pb.valid_to IS NULL OR pb.valid_to >= g::date)))
  LOOP
    PERFORM public.finance_auto_attribute_demand(r.demand_id, r.m);
  END LOOP;
END $$;