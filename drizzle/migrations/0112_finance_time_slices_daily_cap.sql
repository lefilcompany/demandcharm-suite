CREATE OR REPLACE FUNCTION public._finance_time_slices(_team_id uuid, _competence date)
 RETURNS TABLE(entry_id uuid, user_id uuid, demand_id uuid, hours numeric, raw_hours numeric, is_split boolean, is_running boolean, overlapped boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH bounds AS (
    SELECT (date_trunc('month', _competence)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS ms,
           ((date_trunc('month', _competence) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') AS me
  ), e AS (
    SELECT te.id, te.user_id, te.demand_id,
           greatest(te.started_at, b.ms) AS s,
           least(coalesce(te.ended_at, now()), b.me) AS f,
           (te.started_at < b.ms OR coalesce(te.ended_at, now()) > b.me) AS is_split,
           (te.ended_at IS NULL) AS is_running,
           (coalesce(te.ended_at, now()) - te.started_at > interval '24 hours') AS is_long
    FROM demand_time_entries te
    JOIN demands d ON d.id = te.demand_id
    JOIN boards bo ON bo.id = d.board_id AND bo.team_id = _team_id
    CROSS JOIN bounds b
    WHERE te.started_at < b.me AND coalesce(te.ended_at, now()) > b.ms
  ), e2 AS (SELECT * FROM e WHERE f > s),
  pts AS (
    SELECT DISTINCT user_id, p FROM (SELECT user_id, s AS p FROM e2 UNION SELECT user_id, f FROM e2) x
  ), seg AS (
    SELECT user_id, p AS a, lead(p) OVER (PARTITION BY user_id ORDER BY p) AS z FROM pts
  ), cov AS (
    SELECT e2.id, sg.a, sg.z, count(*) OVER (PARTITION BY sg.user_id, sg.a) AS k
    FROM seg sg JOIN e2 ON e2.user_id = sg.user_id AND e2.s <= sg.a AND e2.f >= sg.z
    WHERE sg.z IS NOT NULL AND sg.z > sg.a
  ), ded AS (
    SELECT e2.id, coalesce(sum(extract(epoch FROM (c.z - c.a)) / c.k), 0) / 3600.0 AS h, coalesce(bool_or(c.k > 1), false) AS overlapped
    FROM e2 LEFT JOIN cov c ON c.id = e2.id GROUP BY e2.id
  ), cap AS (
    -- Registro ligado por mais de 24 h seguidas: no máximo a jornada do dia em cada dia (São Paulo) em que ficou ligado.
    SELECT e2.id, sum(least(
        greatest(extract(epoch FROM (least(e2.f, (g.d + interval '1 day') AT TIME ZONE 'America/Sao_Paulo')
                                     - greatest(e2.s, g.d AT TIME ZONE 'America/Sao_Paulo'))) / 3600.0, 0),
        CASE WHEN EXISTS (SELECT 1 FROM user_work_schedules w WHERE w.team_id = _team_id AND w.user_id = e2.user_id)
          THEN coalesce((SELECT sum(extract(epoch FROM (w.end_time - w.start_time))) / 3600.0 FROM user_work_schedules w
                         WHERE w.team_id = _team_id AND w.user_id = e2.user_id AND w.is_enabled AND w.weekday = extract(dow FROM g.d)::int), 0)
          WHEN extract(isodow FROM g.d) < 6 THEN 8 ELSE 0 END)) AS h
    FROM e2 CROSS JOIN LATERAL generate_series(date_trunc('day', e2.s AT TIME ZONE 'America/Sao_Paulo'),
                                               date_trunc('day', e2.f AT TIME ZONE 'America/Sao_Paulo'), interval '1 day') g(d)
    WHERE e2.is_long GROUP BY e2.id
  )
  SELECT e2.id, e2.user_id, e2.demand_id,
         round((CASE WHEN e2.is_long THEN least(ded.h, coalesce(cap.h, 0)) ELSE ded.h END)::numeric, 4),
         round(extract(epoch FROM (e2.f - e2.s)) / 3600.0, 4),
         e2.is_split, e2.is_running, ded.overlapped
  FROM e2 JOIN ded ON ded.id = e2.id LEFT JOIN cap ON cap.id = e2.id
$function$;
REVOKE EXECUTE ON FUNCTION public._finance_time_slices(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._finance_time_slices(uuid, date) TO service_role;