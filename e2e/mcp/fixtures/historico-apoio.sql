-- MCP-26 — apoio do banco local de teste para o detalhe e o histórico de prazo.
-- Carregar depois de permissoes-esquema.sql, quadros-apoio.sql, demandas-apoio.sql, da MCP-18 e da MCP-26.
-- Não é migração e nunca é aplicado no SoMA+.

-- Histórico de prazo como no SoMA+: autor do evento, regras de leitura e gatilhos reais.
alter table public.demand_due_date_changes add column changed_by uuid;
alter table public.demand_due_date_changes alter column demand_id set not null;
alter table public.demand_due_date_changes alter column created_at set not null;
create index idx_demand_due_date_changes_demand on public.demand_due_date_changes (demand_id, created_at desc);
alter table public.demand_due_date_changes enable row level security;
create policy "Board members can view deadline history" on public.demand_due_date_changes for select to public
  using (exists (select 1 from demands d where d.id = demand_due_date_changes.demand_id and is_board_member(auth.uid(), d.board_id)));
create policy "Board members can log deadline changes" on public.demand_due_date_changes for insert to public
  with check (changed_by = auth.uid() and exists (select 1 from demands d where d.id = demand_due_date_changes.demand_id and is_board_member(auth.uid(), d.board_id)));
create policy requester_own_demand_details on public.demand_due_date_changes as restrictive for select to authenticated
  using (requester_can_read_demand((select auth.uid()), demand_id));

-- ── Funções e gatilhos copiados sem alteração do banco do SoMA+ ──
CREATE OR REPLACE FUNCTION public.normalize_demand_due_date()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.due_date IS NOT NULL THEN
    NEW.due_date := date_trunc('day', NEW.due_date AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + INTERVAL '23 hours 59 minutes 59 seconds';
  END IF;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.freeze_demand_original_due_date()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.original_due_date IS NULL THEN
      NEW.original_due_date := NEW.due_date;
    END IF;
    RETURN NEW;
  END IF;

  -- Never allow the original deadline to be rewritten once set
  IF OLD.original_due_date IS NOT NULL THEN
    NEW.original_due_date := OLD.original_due_date;
  ELSIF NEW.original_due_date IS NULL THEN
    NEW.original_due_date := OLD.due_date;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_demand_due_date_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_reason text;
BEGIN
  IF NEW.due_date IS DISTINCT FROM OLD.due_date THEN
    v_reason := nullif(current_setting('soma.reschedule_reason', true), '');
    INSERT INTO public.demand_due_date_changes (demand_id, previous_due_date, new_due_date, reason, changed_by)
    VALUES (NEW.id, OLD.due_date, NEW.due_date, v_reason, auth.uid());
    PERFORM set_config('soma.reschedule_reason', '', true);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reschedule_demand(p_demand_id uuid, p_new_due_date timestamp with time zone, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_demand public.demands;
  v_changes integer;
BEGIN
  SELECT * INTO v_demand FROM public.demands WHERE id = p_demand_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Demanda não encontrada';
  END IF;

  IF NOT public.is_board_member(auth.uid(), v_demand.board_id) THEN
    RAISE EXCEPTION 'Sem permissão para alterar o prazo desta demanda';
  END IF;

  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'Informe a justificativa da mudança de prazo';
  END IF;

  PERFORM set_config('soma.reschedule_reason', btrim(p_reason), true);

  UPDATE public.demands
  SET due_date = p_new_due_date, updated_at = now()
  WHERE id = p_demand_id;

  SELECT count(*) INTO v_changes FROM public.demand_due_date_changes WHERE demand_id = p_demand_id;

  RETURN jsonb_build_object(
    'demand_id', p_demand_id,
    'original_due_date', (SELECT original_due_date FROM public.demands WHERE id = p_demand_id),
    'new_due_date', p_new_due_date,
    'reschedule_count', v_changes
  );
END;
$function$;

-- Mesma ordem e mesmo momento dos gatilhos do SoMA+ (o registro do evento é AFTER: compara o prazo já normalizado).
create trigger trg_freeze_demand_original_due_date before insert or update on public.demands for each row execute function freeze_demand_original_due_date();
create trigger trg_normalize_demand_due_date before insert or update of due_date on public.demands for each row execute function normalize_demand_due_date();
create trigger trg_log_demand_due_date_change after update of due_date on public.demands for each row execute function log_demand_due_date_change();

-- A conferência de permissão das gravações lê a etapa junto com a demanda; a API de dados só junta tabelas ligadas por chave, como no SoMA+.
alter table public.demands add foreign key (status_id) references public.demand_statuses(id);
-- get_demand lê o perfil junto com cada pessoa da demanda (mesma chave do SoMA+).
alter table public.demand_assignees add foreign key (user_id) references public.profiles(id) on delete cascade;
