-- MCP-23 — apoio do banco local para os testes de participação em quadro.
-- Carregado depois de permissoes-esquema.sql e quadros-apoio.sql. Regras de gravação e gatilho de
-- board_members copiados do banco do SoMA+ sem alteração (consulta ao catálogo em 29/12/2026).
-- As conferências de gestão da equipe usam as versões simplificadas de quadros-apoio.sql.

alter table public.board_members alter column id set default gen_random_uuid(), alter column joined_at set default now();

CREATE OR REPLACE FUNCTION public.enforce_external_board_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.boards b JOIN public.team_members tm ON tm.team_id = b.team_id
             WHERE b.id = NEW.board_id AND tm.user_id = NEW.user_id AND tm.member_kind = 'client_external') THEN
    IF TG_OP = 'UPDATE' AND NEW.role <> 'requester' THEN
      RAISE EXCEPTION 'Membros externos só podem ser Solicitantes no quadro' USING ERRCODE = 'P0001';
    END IF;
    NEW.role := 'requester';
  END IF;
  RETURN NEW;
END $function$;
create trigger trg_enforce_external_board_role before insert or update on public.board_members for each row execute function public.enforce_external_board_role();

create policy "Board admins/moderators can add members" on public.board_members for insert to public with check (is_board_admin_or_moderator((select auth.uid()), board_id));
create policy "Board admins/moderators can remove members" on public.board_members for delete to public using (is_board_admin_or_moderator((select auth.uid()), board_id));
create policy "Board admins/moderators can update member roles" on public.board_members for update to public using (is_board_admin_or_moderator((select auth.uid()), board_id));
create policy "Team admins/moderators can add board members" on public.board_members for insert to public with check (is_team_admin_or_moderator_for_board((select auth.uid()), board_id));
create policy "Team admins/moderators can remove board members" on public.board_members for delete to public using (is_team_admin_or_moderator_for_board((select auth.uid()), board_id));
create policy "Team admins/moderators can update board members" on public.board_members for update to public using (is_team_admin_or_moderator_for_board((select auth.uid()), board_id)) with check (is_team_admin_or_moderator_for_board((select auth.uid()), board_id));
