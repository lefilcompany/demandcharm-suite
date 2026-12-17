-- Deleting a project left the "Novo projeto criado … configure o faturamento" notification with the owner and the
-- finance managers, pointing to a project page that no longer exists. Remove it together with the project.
CREATE OR REPLACE FUNCTION public.delete_project(_project_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _uid uuid := (select auth.uid()); _p public.projects%ROWTYPE;
BEGIN
  SELECT * INTO _p FROM public.projects WHERE id = _project_id;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT public.can_delete_project(_uid, _project_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  -- Meses fechados guardam o retrato do projeto: não some com eles.
  IF EXISTS (SELECT 1 FROM public.finance_project_snapshots WHERE project_id = _project_id) THEN RAISE EXCEPTION 'PERIOD_CLOSED'; END IF;
  -- O faturamento do projeto sai junto (senão viraria receita "Sem projeto" no painel da equipe).
  -- finance_guard_closed_period recusa linhas de mês fechado e desfaz tudo.
  DELETE FROM public.finance_revenues WHERE project_id = _project_id;
  -- As horas atribuídas a este projeto voltam a "pendente": o ON DELETE SET NULL sozinho
  -- deixaria status auto/manual sem projeto e violaria o CHECK (pendente = sem projeto).
  -- Os gatilhos de project_boards/project_demands reatribuem em seguida o que tiver outro destino.
  UPDATE public.finance_demand_attributions
     SET project_id = NULL, status = 'pending', reason = 'NO_PROJECT', updated_at = now()
   WHERE project_id = _project_id;
  INSERT INTO public.finance_audit_log(team_id, actor_id, action, entity, entity_id, before_data)
  VALUES (_p.team_id, _uid, 'delete', 'projects', _p.id, to_jsonb(_p));
  DELETE FROM public.projects WHERE id = _project_id;
  -- O aviso "Novo projeto criado … configure o faturamento" pediria uma ação em um projeto que não existe mais.
  DELETE FROM public.notifications
   WHERE type = 'project_created' AND link LIKE '/app/projects/' || _project_id::text || '/%';
END $function$;
