-- MCP-29 — apoio do banco local de teste para as gravações de subtarefas.
-- Carregar por último, depois dos arquivos listados no cabeçalho de e2e/mcp/subtarefas.ts.
-- Não é migração e nunca é aplicado no SoMA+.

-- ── Regras de demand_subtasks copiadas do banco do SoMA+ (catálogo lido em 29/12/2026) ──
alter table public.demand_subtasks add constraint demand_subtasks_demand_id_fkey_mcp29 foreign key (demand_id) references public.demands(id) on delete cascade;
alter table public.demand_subtasks enable row level security;
create policy "Team members can view subtasks" on public.demand_subtasks for select to public
  using (demand_id in (select d.id from demands d where d.team_id in (select get_user_team_ids(auth.uid()))));
create policy "Team members can create subtasks" on public.demand_subtasks for insert to public
  with check (demand_id in (select d.id from demands d where d.team_id in (select get_user_team_ids(auth.uid()))));
create policy "Team members can update subtasks" on public.demand_subtasks for update to public
  using (demand_id in (select d.id from demands d where d.team_id in (select get_user_team_ids(auth.uid()))));
create policy "Team members can delete subtasks" on public.demand_subtasks for delete to public
  using (demand_id in (select d.id from demands d where d.team_id in (select get_user_team_ids(auth.uid()))));
create policy requester_own_demand_details on public.demand_subtasks as restrictive for select to authenticated
  using (requester_can_read_demand((select auth.uid()), demand_id));
create trigger update_demand_subtasks_updated_at before update on public.demand_subtasks for each row execute function handle_updated_at();

-- ── SOMENTE TESTE: registro de cada gravação em demand_subtasks, para contar eventos ──
create table public.mcp29_eventos (n bigserial primary key, op text not null, subtask_id uuid not null, em timestamptz not null default clock_timestamp());
create function public.mcp29_registra() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.mcp29_eventos (op, subtask_id) values (tg_op, coalesce(new.id, old.id));
  return null;
end $$;
create trigger mcp29_registra after insert or update or delete on public.demand_subtasks for each row execute function public.mcp29_registra();
revoke all on public.mcp29_eventos from anon, authenticated;
