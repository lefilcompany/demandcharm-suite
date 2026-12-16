-- =====================================================================
-- 02 · Vínculo quadro ↔ projeto sem mês: vale para todo o histórico do quadro
-- =====================================================================
ALTER TABLE public.project_boards ALTER COLUMN valid_from SET DEFAULT date '2000-01-01';
COMMENT ON COLUMN public.project_boards.valid_from IS 'Sempre 2000-01-01: o vínculo vale para todo o histórico do quadro (reunião de 16/12/2026). Mantida porque leitores antigos filtram por ela.';
COMMENT ON COLUMN public.project_boards.valid_to IS 'DEPRECATED: desvincular remove a linha; fica sempre NULL.';

ALTER TABLE public.project_boards DISABLE TRIGGER trg_project_board_reattribute;
UPDATE public.project_boards SET valid_from = date '2000-01-01' WHERE valid_from <> date '2000-01-01';
ALTER TABLE public.project_boards ENABLE TRIGGER trg_project_board_reattribute;

-- _valid_from fica só por compatibilidade com telas antigas: é ignorado.
CREATE OR REPLACE FUNCTION public.link_project_board(_project_id uuid, _board_id uuid, _valid_from date DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _id uuid;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM boards WHERE id = _board_id AND team_id = _team) THEN RAISE EXCEPTION 'INVALID_BOARD'; END IF;

  SELECT id INTO _id FROM project_boards WHERE project_id = _project_id AND board_id = _board_id
  ORDER BY (valid_to IS NULL) DESC, valid_from LIMIT 1;
  IF _id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM project_boards WHERE id = _id AND valid_to IS NULL AND valid_from = date '2000-01-01') THEN
      RAISE EXCEPTION 'ALREADY_LINKED';
    END IF;
    DELETE FROM project_boards WHERE project_id = _project_id AND board_id = _board_id AND id <> _id;
    UPDATE project_boards SET valid_from = date '2000-01-01', valid_to = NULL WHERE id = _id;
    RETURN _id;
  END IF;

  INSERT INTO project_boards (project_id, board_id, team_id, valid_from, created_by)
  VALUES (_project_id, _board_id, _team, date '2000-01-01', _uid) RETURNING id INTO _id;
  RETURN _id;
END $function$;

-- Telas antigas ainda mandam _valid_to: aceita e ignora.
DROP FUNCTION IF EXISTS public.unlink_project_board(uuid, uuid);
CREATE FUNCTION public.unlink_project_board(_project_id uuid, _board_id uuid, _valid_to date DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid());
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = _project_id) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  DELETE FROM project_boards WHERE project_id = _project_id AND board_id = _board_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_LINKED'; END IF;
END $function$;
REVOKE ALL ON FUNCTION public.unlink_project_board(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_project_board(uuid, uuid, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finance_autolink_project_board(_project uuid, _board uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _team uuid; _by uuid;
BEGIN
  IF _board IS NULL THEN RETURN; END IF;
  SELECT team_id, created_by INTO _team, _by FROM public.projects WHERE id = _project;
  IF _team IS NULL OR NOT EXISTS (SELECT 1 FROM public.boards WHERE id = _board AND team_id = _team) THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.project_boards WHERE project_id = _project AND board_id = _board) THEN RETURN; END IF;
  INSERT INTO public.project_boards(project_id, board_id, team_id, valid_from, created_by)
  VALUES (_project, _board, _team, date '2000-01-01', COALESCE(auth.uid(), _by));
END $function$;

CREATE OR REPLACE FUNCTION public.get_project_board_links(_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _p projects%ROWTYPE; _can boolean; _closed date; _start date;
BEGIN
  SELECT * INTO _p FROM projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  _can := public.can_link_project_board(_uid, _project_id);
  IF NOT (_can OR public.can_view_project(_uid, _project_id)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT max(competence) INTO _closed FROM finance_periods WHERE team_id = _p.team_id AND closed_at IS NOT NULL;
  _start := public._sp_month(public._finance_project_start(_project_id));
  RETURN jsonb_build_object(
    'can_manage', _can,
    'finance_enabled', _p.finance_enabled,
    'has_staff', EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = _project_id),
    'project_start', _start,
    'last_closed', _closed,
    'links', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', pb.id, 'board_id', pb.board_id, 'board_name', b.name, 'valid_from', pb.valid_from, 'valid_to', pb.valid_to,
        'board_created', b.created_at, 'demands', h.demands, 'entries', h.entries, 'first_entry', h.first_entry, 'last_entry', h.last_entry,
        'other_projects', COALESCE((SELECT jsonb_agg(op.name ORDER BY op.name) FROM project_boards o JOIN projects op ON op.id = o.project_id
            WHERE o.board_id = pb.board_id AND o.project_id <> _project_id), '[]'::jsonb)
      ) ORDER BY b.name)
      FROM project_boards pb JOIN boards b ON b.id = pb.board_id
      CROSS JOIN LATERAL (
        SELECT count(DISTINCT d.id) AS demands, count(te.id) AS entries,
          min(te.started_at) FILTER (WHERE te.started_at >= timestamptz '2020-01-01 00:00:00-03' AND te.started_at <= now()) AS first_entry,
          max(te.started_at) FILTER (WHERE te.started_at <= now()) AS last_entry
        FROM demands d LEFT JOIN demand_time_entries te ON te.demand_id = d.id WHERE d.board_id = pb.board_id) h
      WHERE pb.project_id = _project_id), '[]'::jsonb),
    'boards', CASE WHEN _can THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name)
      FROM boards b WHERE b.team_id = _p.team_id), '[]'::jsonb) ELSE '[]'::jsonb END);
END $function$;

-- =====================================================================
-- 03 · Captura de horas
-- =====================================================================
DROP FUNCTION IF EXISTS public._finance_time_slices(uuid, date);
CREATE FUNCTION public._finance_time_slices(_team_id uuid, _competence date)
 RETURNS TABLE(entry_id uuid, user_id uuid, demand_id uuid, hours numeric, raw_hours numeric, is_split boolean, is_running boolean, overlapped boolean, capped_hours numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH bounds AS (
    SELECT (date_trunc('month', _competence)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS ms,
           ((date_trunc('month', _competence) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') AS me
  ), e AS (
    -- Ninguém trabalha no futuro: um fim depois de agora conta só até agora, como um timer ligado.
    SELECT te.id, te.user_id, te.demand_id,
           greatest(te.started_at, b.ms) AS s,
           least(coalesce(te.ended_at, now()), now(), b.me) AS f,
           (te.started_at < b.ms OR least(coalesce(te.ended_at, now()), now()) > b.me) AS is_split,
           (te.ended_at IS NULL) AS is_running
    FROM demand_time_entries te
    JOIN demands d ON d.id = te.demand_id
    JOIN boards bo ON bo.id = d.board_id AND bo.team_id = _team_id
    CROSS JOIN bounds b
    WHERE te.started_at < b.me AND least(coalesce(te.ended_at, now()), now()) > b.ms
  ), e2 AS (SELECT * FROM e WHERE f > s),
  days AS (
    -- viradas de dia (São Paulo), para que cada trecho fique dentro de um único dia
    SELECT DISTINCT e2.user_id, (g.d AT TIME ZONE 'America/Sao_Paulo') AS p
    FROM e2 CROSS JOIN LATERAL generate_series(date_trunc('day', e2.s AT TIME ZONE 'America/Sao_Paulo'),
                                               date_trunc('day', e2.f AT TIME ZONE 'America/Sao_Paulo') + interval '1 day', interval '1 day') g(d)
  ), pts AS (
    SELECT user_id, s AS p FROM e2 UNION SELECT user_id, f FROM e2 UNION SELECT user_id, p FROM days
  ), seg AS (
    SELECT user_id, p AS a, lead(p) OVER (PARTITION BY user_id ORDER BY p) AS z FROM pts
  ), cov AS (
    -- timers sobrepostos da mesma pessoa dividem o trecho comum
    SELECT e2.id, sg.user_id, (sg.a AT TIME ZONE 'America/Sao_Paulo')::date AS d,
           (extract(epoch FROM (sg.z - sg.a)) / 3600.0) / count(*) OVER (PARTITION BY sg.user_id, sg.a) AS h,
           count(*) OVER (PARTITION BY sg.user_id, sg.a) > 1 AS ov
    FROM seg sg JOIN e2 ON e2.user_id = sg.user_id AND e2.s <= sg.a AND e2.f >= sg.z
    WHERE sg.z IS NOT NULL AND sg.z > sg.a
  ), per_day AS (
    -- cada timer conta no máximo 16 h por dia
    SELECT id, user_id, d, sum(h) AS dedup, least(sum(h), 16) AS h, bool_or(ov) AS ov FROM cov GROUP BY id, user_id, d
  ), user_day AS (
    SELECT user_id, d, sum(h) AS total FROM per_day GROUP BY user_id, d
  ), fin AS (
    -- e a mesma pessoa não soma mais de 16 h no dia, mesmo com vários timers ligados
    SELECT pd.id, sum(pd.dedup) AS dedup, sum(pd.h * least(1, 16 / ud.total)) AS h, bool_or(pd.ov) AS ov
    FROM per_day pd JOIN user_day ud ON ud.user_id = pd.user_id AND ud.d = pd.d GROUP BY pd.id
  )
  SELECT e2.id, e2.user_id, e2.demand_id,
         round(coalesce(fin.h, 0)::numeric, 4),
         round((extract(epoch FROM (e2.f - e2.s)) / 3600.0)::numeric, 4),
         e2.is_split, e2.is_running, coalesce(fin.ov, false),
         round(greatest(coalesce(fin.dedup, 0) - coalesce(fin.h, 0), 0)::numeric, 4)
  FROM e2 LEFT JOIN fin ON fin.id = e2.id
$function$;
REVOKE ALL ON FUNCTION public._finance_time_slices(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._finance_time_slices(uuid, date) TO service_role;

-- Destino das horas de uma demanda num mês.
CREATE OR REPLACE FUNCTION public.finance_auto_attribute_demand(_demand_id uuid, _competence date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _board uuid; _team uuid; _cnt int; _proj uuid; _comp date := date_trunc('month', _competence)::date;
BEGIN
  SELECT d.board_id, b.team_id INTO _board, _team FROM public.demands d JOIN public.boards b ON b.id = d.board_id WHERE d.id = _demand_id;
  IF _team IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.finance_demand_attributions WHERE demand_id = _demand_id AND competence = _comp AND status = 'manual') THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.finance_periods fp WHERE fp.team_id = _team AND fp.competence = _comp AND fp.closed_at IS NOT NULL) THEN RETURN; END IF;
  -- 1) demanda adicionada a um projeto: as horas são dele (com o financeiro ligado ou não)
  SELECT count(DISTINCT pd.project_id), min(pd.project_id::text)::uuid INTO _cnt, _proj
  FROM public.project_demands pd JOIN public.projects p ON p.id = pd.project_id AND p.team_id = _team
  WHERE pd.demand_id = _demand_id;
  -- 2) senão, o projeto vinculado ao quadro — o vínculo vale para todo o histórico
  IF _cnt = 0 THEN
    SELECT count(DISTINCT pb.project_id), min(pb.project_id::text)::uuid INTO _cnt, _proj
    FROM public.project_boards pb JOIN public.projects p ON p.id = pb.project_id AND p.team_id = _team
    WHERE pb.board_id = _board;
  END IF;
  INSERT INTO public.finance_demand_attributions(team_id, demand_id, competence, project_id, status, reason)
  VALUES (_team, _demand_id, _comp, CASE WHEN _cnt = 1 THEN _proj END, CASE WHEN _cnt = 1 THEN 'auto' ELSE 'pending' END,
          CASE WHEN _cnt = 0 THEN 'NO_PROJECT' WHEN _cnt > 1 THEN 'MULTIPLE_PROJECTS' END)
  ON CONFLICT (demand_id, competence) DO UPDATE SET project_id = EXCLUDED.project_id, status = EXCLUDED.status, reason = EXCLUDED.reason, team_id = EXCLUDED.team_id, updated_at = now()
  WHERE public.finance_demand_attributions.status <> 'manual';
END $function$;

-- Refaz o destino de todos os meses em que a demanda tem horas; meses sem horas não guardam destino.
CREATE OR REPLACE FUNCTION public.finance_reattribute_demand_all_months(_demand_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _m date; _months date[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT g::date), '{}'::date[]) INTO _months
  FROM public.demand_time_entries te
  CROSS JOIN LATERAL generate_series(greatest(public._sp_month(te.started_at), date '2020-01-01')::timestamp,
                                     public._sp_month(least(coalesce(te.ended_at, now()), now()))::timestamp, interval '1 month') g
  WHERE te.demand_id = _demand_id AND te.started_at <= now();
  DELETE FROM public.finance_demand_attributions a
  WHERE a.demand_id = _demand_id AND a.status <> 'manual' AND NOT (a.competence = ANY(_months))
    AND NOT EXISTS (SELECT 1 FROM public.finance_periods fp WHERE fp.team_id = a.team_id AND fp.competence = a.competence AND fp.closed_at IS NOT NULL);
  FOREACH _m IN ARRAY _months LOOP
    PERFORM public.finance_auto_attribute_demand(_demand_id, _m);
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.trg_demand_finance_attribution()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Demanda movida de quadro: o destino de todos os meses com horas é refeito (antes só o mês atual).
  IF TG_OP = 'UPDATE' AND NEW.board_id IS DISTINCT FROM OLD.board_id THEN
    BEGIN
      PERFORM public.finance_reattribute_demand_all_months(NEW.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'finance attribution skipped for demand %: %', NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.trg_time_entry_finance_attribution()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  BEGIN
    IF EXISTS (SELECT 1 FROM public.project_demands pd WHERE pd.demand_id = NEW.demand_id)
       OR EXISTS (SELECT 1 FROM public.demands d JOIN public.project_boards pb ON pb.board_id = d.board_id WHERE d.id = NEW.demand_id) THEN
      PERFORM public.finance_reattribute_demand_all_months(NEW.demand_id);
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.demand_id IS DISTINCT FROM OLD.demand_id THEN
      PERFORM public.finance_reattribute_demand_all_months(OLD.demand_id);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'finance attribution skipped for time entry %: %', NEW.id, SQLERRM; -- nunca bloqueia o timer
  END;
  RETURN NULL;
END $function$;

-- Escolha manual do destino. _competence NULL = a demanda inteira (todos os meses em aberto):
-- a demanda passa a fazer parte do projeto, então as horas futuras também seguem para ele.
CREATE OR REPLACE FUNCTION public.assign_demand_project(_demand_id uuid, _competence date, _project_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _board uuid; _comp date := date_trunc('month', _competence)::date;
BEGIN
  SELECT b.team_id, d.board_id INTO _team, _board FROM demands d JOIN boards b ON b.id = d.board_id WHERE d.id = _demand_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM projects WHERE id = _project_id AND team_id = _team) THEN RAISE EXCEPTION 'INVALID_PROJECT'; END IF;
  IF NOT (EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = _project_id AND pb.board_id = _board)
       OR EXISTS (SELECT 1 FROM project_demands pd WHERE pd.project_id = _project_id AND pd.demand_id = _demand_id)) THEN
    RAISE EXCEPTION 'BOARD_NOT_LINKED';
  END IF;
  IF _comp IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = _team AND fp.competence = _comp AND fp.closed_at IS NOT NULL) THEN RAISE EXCEPTION 'PERIOD_CLOSED'; END IF;
    INSERT INTO finance_demand_attributions (team_id, demand_id, competence, project_id, status, decided_by)
    VALUES (_team, _demand_id, _comp, _project_id, 'manual', _uid)
    ON CONFLICT (demand_id, competence) DO UPDATE SET project_id = EXCLUDED.project_id, status = 'manual', reason = NULL, decided_by = _uid, updated_at = now();
    RETURN;
  END IF;
  INSERT INTO project_demands (project_id, demand_id) VALUES (_project_id, _demand_id) ON CONFLICT (project_id, demand_id) DO NOTHING;
  PERFORM public.finance_reattribute_demand_all_months(_demand_id);
  UPDATE finance_demand_attributions a
     SET project_id = _project_id, status = 'manual', reason = NULL, decided_by = _uid, updated_at = now()
   WHERE a.demand_id = _demand_id AND a.project_id IS DISTINCT FROM _project_id
     AND NOT EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = a.team_id AND fp.competence = a.competence AND fp.closed_at IS NOT NULL);
END $function$;

CREATE OR REPLACE FUNCTION public.assign_board_pending_to_project(_board_id uuid, _competence date, _project_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _team uuid; _comp date := date_trunc('month', _competence)::date; _d record; _n integer := 0;
BEGIN
  SELECT team_id INTO _team FROM boards WHERE id = _board_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_link_project_board((select auth.uid()), _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _comp IS NULL THEN
    FOR _d IN
      SELECT DISTINCT a.demand_id FROM finance_demand_attributions a JOIN demands d ON d.id = a.demand_id
      WHERE d.board_id = _board_id AND a.project_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = a.team_id AND fp.competence = a.competence AND fp.closed_at IS NOT NULL)
    LOOP
      PERFORM public.assign_demand_project(_d.demand_id, NULL, _project_id);
      _n := _n + 1;
    END LOOP;
    RETURN _n;
  END IF;
  FOR _d IN
    SELECT DISTINCT s.demand_id FROM public._finance_time_slices(_team, _comp) s
    JOIN demands d ON d.id = s.demand_id AND d.board_id = _board_id
    LEFT JOIN finance_demand_attributions a ON a.demand_id = d.id AND a.competence = _comp
    WHERE a.project_id IS NULL AND s.hours > 0
  LOOP
    PERFORM public.assign_demand_project(_d.demand_id, _comp, _project_id);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $function$;

-- Horas aguardando destino nos quadros do projeto. _competence NULL = todo o histórico em aberto.
CREATE OR REPLACE FUNCTION public.get_project_pending_hours(_project_id uuid, _competence date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _comp date := date_trunc('month', _competence)::date; _can boolean; _demands jsonb;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  _can := public.can_link_project_board(_uid, _project_id);
  IF NOT (_can OR public.can_view_project(_uid, _project_id)) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;

  WITH pend AS MATERIALIZED (
    SELECT a.demand_id, a.competence FROM finance_demand_attributions a JOIN demands d ON d.id = a.demand_id
    WHERE a.team_id = _team AND a.project_id IS NULL AND (_comp IS NULL OR a.competence = _comp)
      AND (_comp IS NOT NULL OR NOT EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = _team AND fp.competence = a.competence AND fp.closed_at IS NOT NULL))
      AND (d.board_id IN (SELECT pb.board_id FROM project_boards pb WHERE pb.project_id = _project_id)
           OR EXISTS (SELECT 1 FROM project_demands pd WHERE pd.project_id = _project_id AND pd.demand_id = d.id))
  ), sl AS MATERIALIZED (
    SELECT m.competence, s.demand_id, sum(s.hours) AS h
    FROM (SELECT DISTINCT competence FROM pend) m CROSS JOIN LATERAL public._finance_time_slices(_team, m.competence) s
    GROUP BY 1, 2
  ), x AS (
    SELECT d.id AS demand_id, d.title, d.board_id, b.name AS board_name, round(sum(sl.h), 2) AS hours,
      count(*) AS months, min(p.competence) AS first_month, max(p.competence) AS last_month
    FROM pend p JOIN sl ON sl.demand_id = p.demand_id AND sl.competence = p.competence
    JOIN demands d ON d.id = p.demand_id JOIN boards b ON b.id = d.board_id
    GROUP BY d.id, d.title, d.board_id, b.name
    HAVING sum(sl.h) > 0
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'demand_id', x.demand_id, 'title', x.title, 'board_id', x.board_id, 'board_name', x.board_name, 'hours', x.hours,
      'months', x.months, 'first_month', x.first_month, 'last_month', x.last_month,
      'reason', CASE WHEN jsonb_array_length(c.candidates) > 1 THEN 'MULTIPLE_PROJECTS' ELSE 'NO_PROJECT' END,
      'candidates', c.candidates) ORDER BY x.board_name, x.hours DESC), '[]'::jsonb)
  INTO _demands
  FROM x CROSS JOIN LATERAL (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name) ORDER BY q.name), '[]'::jsonb) AS candidates
    FROM (
      SELECT pp.id, pp.name FROM projects pp
      WHERE pp.team_id = _team AND (
        EXISTS (SELECT 1 FROM project_demands pd WHERE pd.project_id = pp.id AND pd.demand_id = x.demand_id)
        OR (NOT EXISTS (SELECT 1 FROM project_demands pd WHERE pd.demand_id = x.demand_id)
            AND EXISTS (SELECT 1 FROM project_boards o WHERE o.project_id = pp.id AND o.board_id = x.board_id)))
    ) q
  ) c;

  RETURN jsonb_build_object(
    'can_manage', _can,
    'closed', _comp IS NOT NULL AND EXISTS (SELECT 1 FROM finance_periods fp WHERE fp.team_id = _team AND fp.competence = _comp AND fp.closed_at IS NOT NULL),
    'whole_history', _comp IS NULL,
    'demands', _demands);
END $function$;

-- Horas por projeto: sempre pelo destino guardado, com o financeiro ligado ou não — nunca somadas duas vezes.
CREATE OR REPLACE FUNCTION public.get_team_projects_hours(_team_id uuid, _from date, _to date)
 RETURNS TABLE(project_id uuid, name text, status text, finance_enabled boolean, hours_registered numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid());
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id) OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  RETURN QUERY
  WITH h AS MATERIALIZED (
    SELECT x.project_id AS pid, sum(x.hours) AS hrs
    FROM public._finance_project_hours(_team_id, _from, _to) x WHERE x.project_id IS NOT NULL GROUP BY 1
  )
  SELECT p.id, p.name, p.status, p.finance_enabled, round(COALESCE((SELECT h.hrs FROM h WHERE h.pid = p.id), 0), 2)
  FROM projects p WHERE p.team_id = _team_id ORDER BY p.name;
END $function$;

-- Conciliação de pessoal compartilhado: continua olhando só projetos com financeiro ligado.
CREATE OR REPLACE FUNCTION public.get_shared_staff_reconciliation(_team_id uuid, _from date, _to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _m date; _out jsonb := '[]'::jsonb; _rows jsonb;
BEGIN
  IF NOT public.has_finance_permission(_uid, 'finance.view_employee_costs', _team_id, NULL) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF _to < _from OR _to > _from + interval '24 months' THEN RAISE EXCEPTION 'INVALID_RANGE'; END IF;
  _m := date_trunc('month', _from)::date;
  WHILE _m <= date_trunc('month', _to)::date LOOP
    WITH st AS (SELECT * FROM public._finance_project_staffing(_team_id, _m)),
    hrs AS (
      SELECT s.user_id, a.project_id, sum(s.hours) h
      FROM public._finance_time_slices(_team_id, _m) s
      JOIN finance_demand_attributions a ON a.demand_id = s.demand_id AND a.competence = _m AND a.project_id IS NOT NULL
      JOIN projects fp ON fp.id = a.project_id AND fp.finance_enabled
      GROUP BY 1, 2
    ),
    keys AS (SELECT user_id, project_id FROM st UNION SELECT user_id, project_id FROM hrs),
    per AS (
      SELECT k.user_id, k.project_id, p.name project_name,
        coalesce(st.share, 0) share, st.monthly_cost, st.dedicated,
        round(coalesce(st.productive_hours * st.share, 0), 2) planned,
        round(coalesce(hrs.h, 0), 2) actual,
        (SELECT mc.monthly_cost FROM public._finance_member_cost(_team_id, k.user_id, _m) mc) person_cost
      FROM keys k JOIN projects p ON p.id = k.project_id
      LEFT JOIN st ON st.user_id = k.user_id AND st.project_id = k.project_id
      LEFT JOIN hrs ON hrs.user_id = k.user_id AND hrs.project_id = k.project_id
    )
    SELECT coalesce(jsonb_agg(x ORDER BY x->>'name'), '[]'::jsonb) INTO _rows FROM (
      SELECT jsonb_build_object('competence', _m, 'user_id', per.user_id, 'name', coalesce(pr.full_name, 'Sem nome'),
        'monthly_cost', max(per.person_cost),
        'projects', jsonb_agg(jsonb_build_object('project_id', per.project_id, 'name', per.project_name, 'share', round(per.share, 6),
            'dedicated', coalesce(per.dedicated, false), 'planned_hours', per.planned, 'actual_hours', per.actual) ORDER BY per.project_name)) x
      FROM per LEFT JOIN profiles pr ON pr.id = per.user_id
      GROUP BY per.user_id, pr.full_name
      HAVING count(*) FILTER (WHERE per.share > 0) > 1 OR max(per.person_cost) IS NULL OR max(per.person_cost) = 0
    ) q;
    _out := _out || _rows;
    _m := (_m + interval '1 month')::date;
  END LOOP;
  RETURN _out;
END $function$;

-- Conferência das horas de um projeto: origem × contado × destino, apontamentos a corrigir e demandas sem horas.
CREATE OR REPLACE FUNCTION public.get_project_hours_diagnostics(_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _team uuid; _can boolean; _out jsonb;
BEGIN
  SELECT team_id INTO _team FROM projects WHERE id = _project_id;
  IF _team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  _can := public.can_link_project_board(_uid, _project_id);
  IF NOT (_can OR public.can_read_finance_structure(_uid, _team)
          OR public.has_finance_permission(_uid, 'finance.view_project', _team, NULL)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  WITH scope AS MATERIALIZED (
    SELECT d.id, d.title, d.board_id, d.created_at, coalesce(d.archived, false) AS archived
    FROM demands d
    WHERE d.board_id IN (SELECT pb.board_id FROM project_boards pb WHERE pb.project_id = _project_id)
       OR d.id IN (SELECT pd.demand_id FROM project_demands pd WHERE pd.project_id = _project_id)
  ), ent AS MATERIALIZED (
    SELECT te.id, te.demand_id, te.user_id, te.started_at, te.ended_at,
      least(coalesce(te.ended_at, now()), now()) AS eff_end,
      (te.started_at >= timestamptz '2020-01-01 00:00:00-03' AND te.started_at <= now()) AS valid_start
    FROM demand_time_entries te JOIN scope s ON s.id = te.demand_id
  ), months AS (
    SELECT DISTINCT g::date AS m FROM ent
    CROSS JOIN LATERAL generate_series(public._sp_month(ent.started_at)::timestamp, public._sp_month(ent.eff_end)::timestamp, interval '1 month') g
    WHERE ent.valid_start
  ), sl AS MATERIALIZED (
    SELECT m.m, s.entry_id, s.demand_id, s.hours, s.raw_hours, s.capped_hours, a.project_id, sc.board_id
    FROM months m CROSS JOIN LATERAL public._finance_time_slices(_team, m.m) s
    JOIN scope sc ON sc.id = s.demand_id
    LEFT JOIN finance_demand_attributions a ON a.demand_id = s.demand_id AND a.competence = m.m
  ), per_entry AS (
    SELECT entry_id, sum(hours) AS counted FROM sl GROUP BY 1
  ), iss AS (
    SELECT e.*,
      CASE WHEN NOT e.valid_start THEN 'invalid_start'
           WHEN e.ended_at > now() THEN 'future_end'
           WHEN e.ended_at IS NULL AND e.started_at < now() - interval '16 hours' THEN 'running'
           WHEN e.ended_at IS NOT NULL AND e.ended_at <= e.started_at THEN 'zero'
           WHEN e.ended_at IS NOT NULL AND e.ended_at - e.started_at > interval '16 hours' THEN 'long' END AS kind
    FROM ent e
  )
  SELECT jsonb_build_object(
    'can_manage', _can,
    'totals', jsonb_build_object(
      'demands', (SELECT count(*) FROM scope),
      'demands_with_hours', (SELECT count(DISTINCT demand_id) FROM ent),
      'entries', (SELECT count(*) FROM ent),
      'first_entry', (SELECT min(started_at) FROM ent WHERE valid_start),
      'last_entry', (SELECT max(started_at) FROM ent WHERE valid_start),
      'raw_hours', round(coalesce((SELECT sum(raw_hours) FROM sl), 0), 2),
      'counted_hours', round(coalesce((SELECT sum(hours) FROM sl), 0), 2),
      'capped_hours', round(coalesce((SELECT sum(capped_hours) FROM sl), 0), 2),
      'overlap_hours', round(coalesce((SELECT sum(greatest(raw_hours - hours - capped_hours, 0)) FROM sl), 0), 2),
      'project_hours', round(coalesce((SELECT sum(hours) FROM sl WHERE project_id = _project_id), 0), 2),
      'pending_hours', round(coalesce((SELECT sum(hours) FROM sl WHERE project_id IS NULL), 0), 2),
      'other_hours', round(coalesce((SELECT sum(hours) FROM sl WHERE project_id IS NOT NULL AND project_id <> _project_id), 0), 2)),
    'months', coalesce((SELECT jsonb_agg(jsonb_build_object('competence', q.m, 'raw_hours', q.raw, 'counted_hours', q.counted, 'project_hours', q.proj, 'pending_hours', q.pend) ORDER BY q.m)
      FROM (SELECT m, round(sum(raw_hours), 2) raw, round(sum(hours), 2) counted,
              round(coalesce(sum(hours) FILTER (WHERE project_id = _project_id), 0), 2) proj,
              round(coalesce(sum(hours) FILTER (WHERE project_id IS NULL), 0), 2) pend
            FROM sl GROUP BY m) q), '[]'::jsonb),
    'boards', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'board_id', b.id, 'name', b.name,
        'linked', EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = _project_id AND pb.board_id = b.id),
        'other_projects', coalesce((SELECT jsonb_agg(op.name ORDER BY op.name) FROM project_boards o JOIN projects op ON op.id = o.project_id
            WHERE o.board_id = b.id AND o.project_id <> _project_id), '[]'::jsonb),
        'demands', (SELECT count(*) FROM scope s WHERE s.board_id = b.id),
        'demands_with_hours', (SELECT count(DISTINCT e.demand_id) FROM ent e JOIN scope s ON s.id = e.demand_id WHERE s.board_id = b.id),
        'entries', (SELECT count(*) FROM ent e JOIN scope s ON s.id = e.demand_id WHERE s.board_id = b.id),
        'first_entry', (SELECT min(e.started_at) FROM ent e JOIN scope s ON s.id = e.demand_id WHERE s.board_id = b.id AND e.valid_start),
        'counted_hours', round(coalesce((SELECT sum(sl.hours) FROM sl WHERE sl.board_id = b.id), 0), 2),
        'project_hours', round(coalesce((SELECT sum(sl.hours) FROM sl WHERE sl.board_id = b.id AND sl.project_id = _project_id), 0), 2),
        'pending_hours', round(coalesce((SELECT sum(sl.hours) FROM sl WHERE sl.board_id = b.id AND sl.project_id IS NULL), 0), 2)
      ) ORDER BY b.name)
      FROM boards b
      WHERE b.id IN (SELECT board_id FROM scope) OR b.id IN (SELECT pb.board_id FROM project_boards pb WHERE pb.project_id = _project_id)), '[]'::jsonb),
    'issue_counts', coalesce((SELECT jsonb_object_agg(c.kind, c.n) FROM (SELECT kind, count(*) n FROM iss WHERE kind IS NOT NULL GROUP BY 1) c), '{}'::jsonb),
    'issues', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'type', q.kind, 'entry_id', q.id, 'demand_id', q.demand_id, 'title', q.title, 'board_name', q.board_name, 'user_name', q.user_name,
        'started_at', q.started_at, 'ended_at', q.ended_at, 'raw_hours', q.raw, 'counted_hours', q.counted) ORDER BY q.raw DESC)
      FROM (
        SELECT i.kind, i.id, i.demand_id, s.title, b.name AS board_name, coalesce(pr.full_name, 'Sem nome') AS user_name, i.started_at, i.ended_at,
          round((greatest(extract(epoch FROM (i.eff_end - i.started_at)), 0) / 3600.0)::numeric, 2) AS raw,
          round(coalesce(pe.counted, 0), 2) AS counted
        FROM iss i JOIN scope s ON s.id = i.demand_id JOIN boards b ON b.id = s.board_id
        LEFT JOIN profiles pr ON pr.id = i.user_id LEFT JOIN per_entry pe ON pe.entry_id = i.id
        WHERE i.kind IS NOT NULL
        ORDER BY greatest(extract(epoch FROM (i.eff_end - i.started_at)), 0) DESC LIMIT 200) q), '[]'::jsonb),
    'without_hours', jsonb_build_object(
      'count', (SELECT count(*) FROM scope s WHERE NOT s.archived AND NOT EXISTS (SELECT 1 FROM ent e WHERE e.demand_id = s.id)),
      'sample', coalesce((SELECT jsonb_agg(jsonb_build_object('demand_id', q.id, 'title', q.title, 'board_name', q.board_name, 'created_at', q.created_at) ORDER BY q.created_at DESC)
        FROM (SELECT s.id, s.title, b.name AS board_name, s.created_at FROM scope s JOIN boards b ON b.id = s.board_id
              WHERE NOT s.archived AND NOT EXISTS (SELECT 1 FROM ent e WHERE e.demand_id = s.id)
              ORDER BY s.created_at DESC LIMIT 100) q), '[]'::jsonb))
  ) INTO _out;
  RETURN _out;
END $function$;
REVOKE ALL ON FUNCTION public.get_project_hours_diagnostics(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_project_hours_diagnostics(uuid) TO authenticated, service_role;

-- Conferência da equipe: quadros com horas e sem projeto, projetos sem quadro e quadros em vários projetos.
CREATE OR REPLACE FUNCTION public.get_team_hours_diagnostics(_team_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _from date; _out jsonb;
BEGIN
  IF NOT (public.can_read_finance_structure(_uid, _team_id)
          OR public.has_finance_permission(_uid, 'finance.view_project', _team_id, NULL)
          OR public.is_team_admin(_uid, _team_id)) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT coalesce(public._sp_month(min(te.started_at)), public._sp_month(now())) INTO _from
  FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id JOIN boards b ON b.id = d.board_id
  WHERE b.team_id = _team_id AND te.started_at >= timestamptz '2020-01-01 00:00:00-03' AND te.started_at <= now();

  WITH h AS MATERIALIZED (
    SELECT x.board_id, x.project_id, sum(x.hours) AS hrs
    FROM public._finance_project_hours(_team_id, _from, public._sp_month(now())) x GROUP BY 1, 2
  ), bs AS (
    SELECT b.id, b.name,
      (SELECT count(*) FROM demands d WHERE d.board_id = b.id) AS demands,
      (SELECT count(*) FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id WHERE d.board_id = b.id) AS entries,
      (SELECT min(te.started_at) FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id
        WHERE d.board_id = b.id AND te.started_at >= timestamptz '2020-01-01 00:00:00-03' AND te.started_at <= now()) AS first_entry,
      (SELECT max(te.started_at) FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id
        WHERE d.board_id = b.id AND te.started_at <= now()) AS last_entry,
      round(coalesce((SELECT sum(h.hrs) FROM h WHERE h.board_id = b.id), 0), 2) AS hours,
      round(coalesce((SELECT sum(h.hrs) FROM h WHERE h.board_id = b.id AND h.project_id IS NULL), 0), 2) AS pending_hours,
      (SELECT count(DISTINCT pb.project_id) FROM project_boards pb WHERE pb.board_id = b.id) AS projects
    FROM boards b WHERE b.team_id = _team_id
  )
  SELECT jsonb_build_object(
    'unlinked_boards', coalesce((SELECT jsonb_agg(jsonb_build_object('board_id', bs.id, 'name', bs.name, 'demands', bs.demands, 'entries', bs.entries,
        'hours', bs.hours, 'first_entry', bs.first_entry, 'last_entry', bs.last_entry) ORDER BY bs.hours DESC, bs.name)
      FROM bs WHERE bs.projects = 0 AND bs.demands > 0), '[]'::jsonb),
    'shared_boards', coalesce((SELECT jsonb_agg(jsonb_build_object('board_id', bs.id, 'name', bs.name, 'hours', bs.hours, 'pending_hours', bs.pending_hours,
        'projects', (SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name) FROM project_boards pb JOIN projects p ON p.id = pb.project_id WHERE pb.board_id = bs.id)) ORDER BY bs.pending_hours DESC, bs.name)
      FROM bs WHERE bs.projects > 1), '[]'::jsonb),
    'projects_without_board', coalesce((SELECT jsonb_agg(jsonb_build_object('project_id', p.id, 'name', p.name, 'finance_enabled', p.finance_enabled,
        'status', coalesce(p.status, 'active'), 'explicit_demands', (SELECT count(*) FROM project_demands pd WHERE pd.project_id = p.id)) ORDER BY p.name)
      FROM projects p WHERE p.team_id = _team_id AND NOT EXISTS (SELECT 1 FROM project_boards pb WHERE pb.project_id = p.id)), '[]'::jsonb),
    'projects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name)
      FROM projects p WHERE p.team_id = _team_id AND public.can_link_project_board(_uid, p.id)), '[]'::jsonb),
    'entry_issues', (SELECT jsonb_build_object(
        'running', count(*) FILTER (WHERE te.ended_at IS NULL AND te.started_at < now() - interval '16 hours'),
        'future_end', count(*) FILTER (WHERE te.ended_at > now()),
        'invalid_start', count(*) FILTER (WHERE te.started_at < timestamptz '2020-01-01 00:00:00-03' OR te.started_at > now()))
      FROM demand_time_entries te JOIN demands d ON d.id = te.demand_id JOIN boards b ON b.id = d.board_id WHERE b.team_id = _team_id)
  ) INTO _out;
  RETURN _out;
END $function$;
REVOKE ALL ON FUNCTION public.get_team_hours_diagnostics(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_team_hours_diagnostics(uuid) TO authenticated, service_role;