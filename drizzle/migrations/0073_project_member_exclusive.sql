ALTER TABLE public.project_members
  ADD COLUMN is_exclusive boolean NOT NULL DEFAULT false,
  ADD COLUMN exclusive_from date,
  ADD COLUMN exclusive_note text;
CREATE UNIQUE INDEX project_members_one_exclusive ON public.project_members(team_id, user_id) WHERE is_exclusive;

CREATE OR REPLACE FUNCTION public.set_project_member_exclusive(_project_id uuid, _user_id uuid, _exclusive boolean, _from date, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
DECLARE v_team uuid; v_creator uuid;
BEGIN
  SELECT team_id, created_by INTO v_team, v_creator FROM projects WHERE id = _project_id;
  IF v_team IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_creator IS DISTINCT FROM (select auth.uid()) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM project_members WHERE project_id = _project_id AND user_id = _user_id) THEN RAISE EXCEPTION 'NOT_A_MEMBER'; END IF;
  IF _exclusive AND EXISTS (SELECT 1 FROM project_members WHERE team_id = v_team AND user_id = _user_id AND is_exclusive AND project_id <> _project_id) THEN
    RAISE EXCEPTION 'EXCLUSIVE_CONFLICT';
  END IF;
  IF _exclusive AND _from IS NULL THEN RAISE EXCEPTION 'EXCLUSIVE_FROM_REQUIRED'; END IF;
  UPDATE project_members SET is_exclusive = _exclusive,
    exclusive_from = CASE WHEN _exclusive THEN date_trunc('month', _from)::date END,
    exclusive_note = CASE WHEN _exclusive THEN nullif(trim(_note), '') END
  WHERE project_id = _project_id AND user_id = _user_id;
  INSERT INTO finance_audit_log (team_id, actor_id, action, entity, entity_id, after_data)
  VALUES (v_team, (select auth.uid()), CASE WHEN _exclusive THEN 'member_exclusive_on' ELSE 'member_exclusive_off' END, 'project_members', _project_id,
          jsonb_build_object('user_id', _user_id, 'from', _from, 'note', _note));
END $f$;
REVOKE EXECUTE ON FUNCTION public.set_project_member_exclusive(uuid, uuid, boolean, date, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.set_project_member_exclusive(uuid, uuid, boolean, date, text) TO authenticated;

DROP FUNCTION public._finance_project_staffing(uuid, date);
CREATE FUNCTION public._finance_project_staffing(_team_id uuid, _comp date)
 RETURNS TABLE(project_id uuid, user_id uuid, share numeric, monthly_cost numeric, productive_hours numeric, dedicated boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
  WITH m AS (SELECT date_trunc('month', _comp)::date c, (date_trunc('month', _comp) + interval '1 month - 1 day')::date e,
                    ((date_trunc('month', _comp) + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') ets),
  proj AS (SELECT p.id, EXISTS (SELECT 1 FROM project_members x WHERE x.project_id = p.id) staffed
           FROM projects p, m WHERE p.team_id = _team_id AND p.finance_enabled AND public._project_active_in_month(p.id, m.c)),
  raw AS (
    SELECT pr.id project_id, pm.user_id FROM proj pr JOIN project_members pm ON pm.project_id = pr.id WHERE pr.staffed
    UNION
    SELECT pr.id, bm.user_id
    FROM proj pr CROSS JOIN m
    JOIN project_boards pb ON pb.project_id = pr.id AND pb.valid_from <= m.e AND (pb.valid_to IS NULL OR pb.valid_to >= m.c)
    JOIN board_members bm ON bm.board_id = pb.board_id AND bm.role <> 'requester' AND bm.joined_at < m.ets
    WHERE NOT pr.staffed
  ),
  mem AS (
    SELECT DISTINCT raw.project_id, raw.user_id FROM raw CROSS JOIN m
    JOIN team_members tm ON tm.team_id = _team_id AND tm.user_id = raw.user_id AND tm.member_kind = 'internal' AND tm.role <> 'requester'
    WHERE NOT EXISTS (SELECT 1 FROM finance_member_profiles mp WHERE mp.team_id = _team_id AND mp.user_id = raw.user_id
      AND mp.kind <> 'internal' AND mp.valid_from <= m.e AND (mp.valid_to IS NULL OR mp.valid_to >= m.c))
  ),
  ex AS (
    SELECT pm.user_id, pm.project_id FROM project_members pm CROSS JOIN m
    JOIN mem ON mem.project_id = pm.project_id AND mem.user_id = pm.user_id
    WHERE pm.team_id = _team_id AND pm.is_exclusive AND pm.exclusive_from <= m.e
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
$f$;
REVOKE EXECUTE ON FUNCTION public._finance_project_staffing(uuid, date) FROM anon, public, authenticated;

DO $do$
DECLARE d text := pg_get_functiondef('public._finance_project_month_live(uuid, date)'::regprocedure);
BEGIN
  d := replace(d, 'FILTER (WHERE st.share >= 1), 0),', 'FILTER (WHERE st.dedicated), 0),');
  d := replace(d, 'FILTER (WHERE st.share < 1), 0),', 'FILTER (WHERE NOT st.dedicated), 0),');
  d := replace(d, 'count(*) FILTER (WHERE st.share >= 1), count(*) FILTER (WHERE st.share < 1)', 'count(*) FILTER (WHERE st.dedicated), count(*) FILTER (WHERE NOT st.dedicated AND st.share > 0)');
  IF position('st.dedicated' in d) = 0 THEN RAISE EXCEPTION 'live function not patched'; END IF;
  EXECUTE d;
END $do$;