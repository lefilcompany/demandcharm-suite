-- MCP-27 — apoio do banco local de teste para mover, acompanhar, deixar de acompanhar e arquivar.
-- Carregar por último, depois dos arquivos listados no cabeçalho de e2e/mcp/transicoes.ts.
-- Não é migração e nunca é aplicado no SoMA+.

-- ── Funções copiadas sem alteração do banco do SoMA+ (catálogo lido em 29/12/2026) ──
CREATE OR REPLACE FUNCTION public.board_entry_status_id(_board_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT bs.status_id
  FROM public.board_statuses bs
  JOIN public.demand_statuses ds ON ds.id = bs.status_id
  WHERE bs.board_id = _board_id
    AND bs.is_active
    AND lower(btrim(ds.name)) <> 'entregue'
  ORDER BY
    CASE
      WHEN lower(btrim(ds.name)) IN ('fazendo', 'em ajuste', 'ajuste') THEN 3
      WHEN lower(btrim(ds.name)) IN ('solicitações', 'solicitacoes', 'atrasado') THEN 2
      WHEN lower(btrim(ds.name)) LIKE 'aprova%'
        OR lower(btrim(ds.name)) LIKE 'em revis%'
        OR lower(btrim(ds.name)) LIKE 'em_aprova%' THEN 1
      ELSE 0
    END,
    bs.position
  LIMIT 1
$function$
;

CREATE OR REPLACE FUNCTION public.can_manage_demand_assignees(_user_id uuid, _demand_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.demands d
    LEFT JOIN public.board_members bm ON bm.board_id = d.board_id AND bm.user_id = _user_id
    WHERE d.id = _demand_id
      AND (d.created_by = _user_id OR bm.role IN ('admin','moderator','executor')
        OR EXISTS (SELECT 1 FROM public.demand_assignees da WHERE da.demand_id = _demand_id AND da.user_id = _user_id))
  );
$function$
;

CREATE OR REPLACE FUNCTION public.enforce_demand_dependency()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE new_status_name TEXT; v_unmet RECORD;
BEGIN
  IF OLD.status_id IS NOT DISTINCT FROM NEW.status_id THEN RETURN NEW; END IF;
  IF NEW.parent_demand_id IS NULL THEN RETURN NEW; END IF;
  SELECT name INTO new_status_name FROM public.demand_statuses WHERE id = NEW.status_id;
  IF new_status_name = 'Fazendo' THEN
    SELECT d.id, d.title, ds.name AS status_name INTO v_unmet
    FROM public.demand_dependencies dd
    JOIN public.demands d ON d.id = dd.depends_on_demand_id
    JOIN public.demand_statuses ds ON ds.id = d.status_id
    WHERE dd.demand_id = NEW.id AND ds.name != 'Entregue' LIMIT 1;
    IF v_unmet IS NOT NULL THEN
      RAISE EXCEPTION 'Subdemanda depende de "%" que ainda não foi concluída (status: %)', v_unmet.title, v_unmet.status_name;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.resolve_board_demand_status(_board_id uuid, _status_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _name text;
  _match uuid;
BEGIN
  IF _board_id IS NULL OR _status_id IS NULL THEN
    RETURN _status_id;
  END IF;

  SELECT name INTO _name FROM public.demand_statuses WHERE id = _status_id;

  -- Already visible: an active stage of this board has exactly this name.
  IF EXISTS (
    SELECT 1
    FROM public.board_statuses bs
    JOIN public.demand_statuses ds ON ds.id = bs.status_id
    WHERE bs.board_id = _board_id AND bs.is_active AND ds.name = _name
  ) THEN
    RETURN _status_id;
  END IF;

  -- Never pull a delivered demand out of delivery.
  IF lower(btrim(coalesce(_name, ''))) = 'entregue' THEN
    RETURN _status_id;
  END IF;

  -- Same stage spelled differently on this board ("A Iniciar" vs "A iniciar").
  SELECT bs.status_id INTO _match
  FROM public.board_statuses bs
  JOIN public.demand_statuses ds ON ds.id = bs.status_id
  WHERE bs.board_id = _board_id
    AND bs.is_active
    AND lower(btrim(ds.name)) = lower(btrim(coalesce(_name, '')))
  ORDER BY bs.position
  LIMIT 1;

  IF _match IS NOT NULL THEN
    RETURN _match;
  END IF;

  RETURN coalesce(public.board_entry_status_id(_board_id), _status_id);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.set_demand_delivered_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE new_is_delivered boolean; old_is_delivered boolean := false;
BEGIN
  SELECT lower(trim(name)) = 'entregue' INTO new_is_delivered FROM public.demand_statuses WHERE id = NEW.status_id;
  IF TG_OP = 'UPDATE' THEN
    SELECT lower(trim(name)) = 'entregue' INTO old_is_delivered FROM public.demand_statuses WHERE id = OLD.status_id;
  END IF;
  IF coalesce(new_is_delivered,false) AND NOT coalesce(old_is_delivered,false) THEN
    NEW.delivered_at := coalesce(NEW.delivered_at, now());
  ELSIF coalesce(old_is_delivered,false) AND NOT coalesce(new_is_delivered,false) THEN
    NEW.delivered_at := NULL;
  END IF;
  RETURN NEW;
END; $function$
;

CREATE OR REPLACE FUNCTION public.set_demand_trash_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.archived = true AND (TG_OP = 'INSERT' OR OLD.archived IS DISTINCT FROM true) THEN
    NEW.archived_at := coalesce(NEW.archived_at, now());
    NEW.trash_expires_at := now() + interval '30 days';
  ELSIF NEW.archived = false THEN
    NEW.archived_at := NULL;
    NEW.trash_expires_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.trg_keep_demand_on_active_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.archived THEN
    RETURN NEW;
  END IF;
  NEW.status_id := public.resolve_board_demand_status(NEW.board_id, NEW.status_id);
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.update_status_changed_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.status_id IS DISTINCT FROM NEW.status_id THEN NEW.status_changed_at := now(); END IF;
  RETURN NEW;
END; $function$;

-- Mesmos gatilhos, nomes, momento e eventos do SoMA+ (a ordem dos BEFORE é a do nome).
create trigger a0_keep_demand_on_active_stage before insert or update on public.demands for each row execute function trg_keep_demand_on_active_stage();
create trigger enforce_dependency_status before update on public.demands for each row execute function enforce_demand_dependency();
create trigger set_updated_at_demands before update on public.demands for each row execute function handle_updated_at();
create trigger trg_set_demand_trash_fields before insert or update on public.demands for each row execute function set_demand_trash_fields();
create trigger trigger_set_demand_delivered_at before insert or update on public.demands for each row execute function set_demand_delivered_at();
create trigger trigger_update_status_changed_at before update on public.demands for each row execute function update_status_changed_at();

-- Regras de gravação copiadas do SoMA+.
create policy "Board members can update demands" on public.demands for update to public
  using (board_id in (select get_user_board_ids((select auth.uid()))));
create policy "Users allowed can add demand assignees" on public.demand_assignees for insert to public
  with check (can_manage_demand_assignees(auth.uid(), demand_id));
create policy "Users allowed can remove demand assignees" on public.demand_assignees for delete to public
  using (can_manage_demand_assignees(auth.uid(), demand_id));
create policy "Users allowed can update demand assignees" on public.demand_assignees for update to public
  using (can_manage_demand_assignees(auth.uid(), demand_id)) with check (can_manage_demand_assignees(auth.uid(), demand_id));

