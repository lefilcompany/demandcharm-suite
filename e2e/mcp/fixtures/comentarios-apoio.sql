-- MCP-30 — apoio do banco local de teste para os canais de comentários.
-- Carregar por último, depois dos arquivos listados no cabeçalho de e2e/mcp/comentarios.ts.
-- Não é migração e nunca é aplicado no SoMA+.

-- ── Regras de demand_interactions copiadas do banco do SoMA+ (catálogo lido em 29/12/2026) ──
drop policy if exists r on public.demand_interactions;
drop policy if exists i on public.demand_interactions;
drop policy if exists d on public.demand_interactions;
CREATE OR REPLACE FUNCTION public.can_view_demand_channel(_user_id uuid, _demand_id uuid, _channel text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN _channel = 'general' THEN true
    WHEN _channel = 'internal' THEN EXISTS (
      SELECT 1 FROM public.demands d
      JOIN public.board_members bm ON bm.board_id = d.board_id AND bm.user_id = _user_id
      WHERE d.id = _demand_id AND bm.role IN ('admin','moderator','executor'))
    ELSE false
  END
$function$;
alter table public.demand_interactions enable row level security;
create policy "Team members can create interactions with channel check" on public.demand_interactions for insert to authenticated
  with check ((auth.uid() = user_id) AND (auth.uid() IN ( SELECT tm.user_id FROM (team_members tm JOIN demands d ON ((d.team_id = tm.team_id))) WHERE (d.id = demand_interactions.demand_id))) AND can_view_demand_channel(auth.uid(), demand_id, channel));
create policy "Team members can view interactions with channel check" on public.demand_interactions for select to authenticated
  using (can_view_demand_channel(auth.uid(), demand_id, channel) AND (auth.uid() IN ( SELECT tm.user_id FROM (team_members tm JOIN demands d ON ((d.team_id = tm.team_id))) WHERE (d.id = demand_interactions.demand_id))));
create policy "Users can delete own comments only" on public.demand_interactions for delete to public
  using ((auth.uid() = user_id) AND (interaction_type = 'comment'::text));
create policy "Users can update own comments only" on public.demand_interactions for update to public
  using ((auth.uid() = user_id) AND (interaction_type = 'comment'::text));
create policy requester_own_demand_details on public.demand_interactions as restrictive for select to authenticated
  using (requester_can_read_demand((select auth.uid()), demand_id));
alter table public.demand_interactions add constraint demand_interactions_interaction_type_check
  CHECK ((interaction_type = ANY (ARRAY['comment'::text, 'status_change'::text, 'assignment'::text, 'update'::text, 'adjustment_request'::text])));
alter table public.demand_interactions add constraint demand_interactions_demand_id_fkey_mcp30 foreign key (demand_id) references public.demands(id) on delete cascade;
alter table public.demand_interactions add constraint demand_interactions_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade;
alter table public.demand_attachments add constraint demand_attachments_interaction_id_fkey foreign key (interaction_id) references public.demand_interactions(id) on delete set null;

-- ── SOMENTE TESTE: registro de cada gravação em demand_interactions, para contar eventos ──
create table public.mcp30_eventos (n bigserial primary key, op text not null, interaction_id uuid not null, tipo text not null, em timestamptz not null default clock_timestamp());
create function public.mcp30_registra() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.mcp30_eventos (op, interaction_id, tipo) values (tg_op, coalesce(new.id, old.id), coalesce(new.interaction_type, old.interaction_type));
  return null;
end $$;
create trigger mcp30_registra after insert or update or delete on public.demand_interactions for each row execute function public.mcp30_registra();
revoke all on public.mcp30_eventos from anon, authenticated;
