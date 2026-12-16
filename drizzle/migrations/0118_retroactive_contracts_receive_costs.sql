-- Início financeiro do projeto: o mais antigo entre o cadastro, o início do primeiro contrato e o início da vigência.
CREATE OR REPLACE FUNCTION public._finance_project_start(_project_id uuid)
 RETURNS timestamptz
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT least(
    p.created_at,
    (SELECT min(coalesce(r.contract_start, r.competence))::timestamp AT TIME ZONE 'America/Sao_Paulo'
       FROM finance_revenues r WHERE r.project_id = p.id),
    p.validity_start::timestamp AT TIME ZONE 'America/Sao_Paulo')
  FROM projects p WHERE p.id = _project_id
$function$;

REVOKE ALL ON FUNCTION public._finance_project_start(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._finance_project_start(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._finance_project_active_days(_project_id uuid, _comp date)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH s AS (SELECT public._finance_project_start(_project_id) st)
  SELECT count(*)::int FROM generate_series(date_trunc('month', _comp)::date, (date_trunc('month', _comp) + interval '1 month - 1 day')::date, interval '1 day') d(day)
  CROSS JOIN LATERAL (SELECT ((d.day + interval '1 day')::timestamp AT TIME ZONE 'America/Sao_Paulo') e) b
  CROSS JOIN s
  WHERE s.st < b.e
    AND coalesce((SELECT h.status FROM project_status_history h WHERE h.project_id = _project_id AND h.effective_at < b.e ORDER BY h.effective_at DESC, h.changed_at DESC LIMIT 1), 'active') = 'active'
$function$;

CREATE OR REPLACE FUNCTION public._project_active_in_month(_project_id uuid, _comp date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH b AS (SELECT (date_trunc('month', _comp)::timestamp AT TIME ZONE 'America/Sao_Paulo') s,
                    ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') e)
  SELECT coalesce((SELECT public._finance_project_start(_project_id) < b.e FROM b), false)
    AND (
      coalesce((SELECT h.status FROM project_status_history h, b WHERE h.project_id = _project_id AND h.effective_at < b.s ORDER BY h.effective_at DESC, h.changed_at DESC LIMIT 1), 'active') = 'active'
      OR EXISTS (SELECT 1 FROM project_status_history h, b WHERE h.project_id = _project_id AND h.status = 'active' AND h.effective_at >= b.s AND h.effective_at < b.e)
    )
$function$;

CREATE OR REPLACE FUNCTION public._finance_project_staffing(_team_id uuid, _comp date)
 RETURNS TABLE(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT date_trunc('month', _comp)::date c, (date_trunc('month', _comp) + interval '1 month - 1 day')::date e,
                    ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') ets),
  proj AS (SELECT p.id, (EXISTS (SELECT 1 FROM project_members x WHERE x.project_id = p.id)
                      OR EXISTS (SELECT 1 FROM project_member_exits x WHERE x.project_id = p.id)) staffed
           FROM projects p, m WHERE p.team_id = _team_id AND p.finance_enabled
             -- Contrato retroativo: o projeto conta desde o início do primeiro contrato, não só do cadastro.
             AND public._finance_project_start(p.id) < m.ets),
  raw AS (
    SELECT pr.id project_id, pm.user_id FROM proj pr JOIN project_members pm ON pm.project_id = pr.id WHERE pr.staffed
    UNION
    -- Quem saiu de um projeto encerrado conta até o mês da saída.
    SELECT pr.id, pe.user_id FROM proj pr CROSS JOIN m
    JOIN project_member_exits pe ON pe.project_id = pr.id AND date_trunc('month', pe.left_on)::date >= m.c
    UNION
    SELECT pr.id, bm.user_id
    FROM proj pr CROSS JOIN m
    JOIN project_boards pb ON pb.project_id = pr.id AND pb.valid_from <= m.e AND (pb.valid_to IS NULL OR pb.valid_to >= m.c)
    JOIN board_members bm ON bm.board_id = pb.board_id AND bm.role <> 'requester' AND bm.joined_at < m.ets
    WHERE NOT pr.staffed
  ),
  mem AS (
    SELECT DISTINCT raw.project_id, raw.user_id FROM raw CROSS JOIN m
    JOIN team_members tm ON tm.team_id = _team_id AND tm.user_id = raw.user_id AND tm.member_kind = 'internal'
    WHERE NOT EXISTS (SELECT 1 FROM finance_member_profiles mp WHERE mp.team_id = _team_id AND mp.user_id = raw.user_id
      AND mp.kind <> 'internal' AND mp.valid_from <= m.e AND (mp.valid_to IS NULL OR mp.valid_to >= m.c))
  ),
  ex AS (
    SELECT pm.user_id, pm.project_id FROM project_members pm CROSS JOIN m
    JOIN mem ON mem.project_id = pm.project_id AND mem.user_id = pm.user_id
    WHERE pm.team_id = _team_id AND pm.is_exclusive AND pm.exclusive_from <= m.e
    UNION ALL
    SELECT pe.user_id, pe.project_id FROM project_member_exits pe CROSS JOIN m
    JOIN mem ON mem.project_id = pe.project_id AND mem.user_id = pe.user_id
    WHERE pe.team_id = _team_id AND pe.was_exclusive AND pe.exclusive_from <= m.e
      AND NOT EXISTS (SELECT 1 FROM project_members x WHERE x.team_id = _team_id AND x.user_id = pe.user_id
                        AND x.is_exclusive AND x.exclusive_from <= m.e)
  ),
  n AS (SELECT mem.user_id, count(*) n FROM mem GROUP BY 1)
  SELECT mem.project_id, mem.user_id,
    CASE WHEN ex.user_id IS NULL THEN 1.0 / n.n WHEN ex.project_id = mem.project_id THEN 1.0 ELSE 0.0 END,
    mc.monthly_cost, mc.productive_hours,
    coalesce(ex.project_id = mem.project_id, false)
  FROM mem JOIN n ON n.user_id = mem.user_id
  LEFT JOIN ex ON ex.user_id = mem.user_id
  CROSS JOIN m
  LEFT JOIN LATERAL public._finance_member_cost(_team_id, mem.user_id, m.c) mc ON true
$function$;