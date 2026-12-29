-- MCP-24 — apoio do banco local para os testes do catálogo de serviços e do vínculo com o quadro.
-- Carregado depois de permissoes-esquema.sql e quadros-apoio.sql. Restrições, padrões e regras de acesso por
-- linha de services e board_services copiados do banco do SoMA+ sem alteração (catálogo lido em 29/12/2026).

alter table public.services alter column id set default gen_random_uuid(), alter column estimated_hours set default 24, alter column price_cents set default 0,
  alter column is_folder set default false, alter column is_catalog set default false, alter column is_active set default true, alter column sort_order set default 0,
  alter column behavior set default 'standard', alter column created_at set default now(), alter column updated_at set default now();
alter table public.services add foreign key (parent_id) references public.services(id) on delete set null;

-- O ponto central da issue: o limite é obrigatório, com padrão 0 (0 = sem limite).
alter table public.board_services alter column monthly_limit set default 0;
update public.board_services set monthly_limit = 0 where monthly_limit is null;
alter table public.board_services alter column monthly_limit set not null;
alter table public.board_services add unique (board_id, service_id);
alter table public.board_services add foreign key (service_id) references public.services(id) on delete cascade;

alter table public.services enable row level security;
alter table public.board_services enable row level security;
create policy "Team members can view services" on public.services for select to public using (team_id in (select get_user_team_ids(auth.uid())));
create policy "Board admins can delete board_services" on public.board_services for delete to public using (is_board_admin_or_moderator(auth.uid(), board_id));
create policy "Board admins can insert board_services" on public.board_services for insert to public with check (is_board_admin_or_moderator(auth.uid(), board_id));
create policy "Board admins can update board_services" on public.board_services for update to public using (is_board_admin_or_moderator(auth.uid(), board_id));
create policy "Board members can view board_services" on public.board_services for select to public using (is_board_member(auth.uid(), board_id));
create policy "Team admins/moderators can view board services" on public.board_services for select to public using (is_team_admin_or_moderator_for_board(auth.uid(), board_id));
