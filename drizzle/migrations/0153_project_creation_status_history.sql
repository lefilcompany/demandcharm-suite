-- A situação inicial do projeto faz parte do mesmo histórico usado pelas ativações e inativações.
CREATE OR REPLACE FUNCTION public.record_project_initial_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.project_status_history(project_id, status, changed_by, effective_at, reason)
  VALUES (NEW.id, NEW.status, (select auth.uid()), NEW.created_at, 'Criação do projeto');
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.record_project_initial_status() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_project_initial_status ON public.projects;
CREATE TRIGGER trg_project_initial_status
AFTER INSERT ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.record_project_initial_status();

-- Para um projeto cadastrado durante o mês, considera também a situação gravada na criação.
-- Sem isso, a ausência de histórico antes do dia 1 era interpretada como ativo.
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
      coalesce((
        SELECT h.status
        FROM public.project_status_history h, b
        WHERE h.project_id = _project_id
          AND (
            h.effective_at < b.s
            OR h.effective_at <= (SELECT p.created_at FROM public.projects p WHERE p.id = _project_id)
          )
        ORDER BY h.effective_at DESC, h.changed_at DESC
        LIMIT 1
      ), 'active') = 'active'
      OR EXISTS (
        SELECT 1 FROM public.project_status_history h, b
        WHERE h.project_id = _project_id
          AND h.status = 'active'
          AND h.effective_at >= b.s AND h.effective_at < b.e
      )
    )
$function$;
REVOKE ALL ON FUNCTION public._project_active_in_month(uuid, date) FROM PUBLIC, anon, authenticated;