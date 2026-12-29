-- MCP-23 — rebaixar ou retirar um administrador de quadro sem deixar o quadro sem administrador.
--
-- Uma função nova, usada só pelo MCP quando a pessoa alvo é administradora do quadro. Em uma única
-- transação ela: (1) entra na fila do quadro (trava consultiva por quadro), (2) altera ou remove o vínculo
-- somente se o papel ainda for o que o MCP leu, e (3) confere se o quadro continua com pelo menos um
-- administrador — se não, desfaz tudo com LAST_BOARD_ADMIN.
--
-- SECURITY INVOKER: a gravação e a contagem obedecem às políticas por linha de board_members de quem chama;
-- a função não amplia o que a conta já podia fazer. Não cria tabela, coluna, política, índice nem gatilho e
-- não altera o que a tela faz hoje (a tela continua gravando direto, sem a regra do último administrador).
--
-- Reversão: DROP FUNCTION public.mcp_change_board_member(uuid, uuid, public.team_role, public.team_role);
-- Enquanto não for instalada, rebaixar ou retirar um administrador pelo MCP responde UNSUPPORTED e nada é gravado.

CREATE OR REPLACE FUNCTION public.mcp_change_board_member(
  p_board_id uuid,
  p_user_id uuid,
  p_expected_role public.team_role,
  p_new_role public.team_role DEFAULT NULL  -- NULL = retirar o vínculo
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_row public.board_members;
  v_admins integer;
BEGIN
  IF (select auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;

  -- Fila por quadro: duas alterações de participação do mesmo quadro nunca conferem a contagem ao mesmo tempo.
  PERFORM pg_advisory_xact_lock(hashtextextended('mcp:board_members:' || p_board_id::text, 0));

  IF p_new_role IS NULL THEN
    DELETE FROM public.board_members
     WHERE board_id = p_board_id AND user_id = p_user_id AND role = p_expected_role
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.board_members SET role = p_new_role
     WHERE board_id = p_board_id AND user_id = p_user_id AND role = p_expected_role
    RETURNING * INTO v_row;
  END IF;

  -- Nenhuma linha: o vínculo mudou desde a leitura, não existe ou a conta não pode alterá-lo.
  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object('applied', false);
  END IF;

  SELECT count(*) INTO v_admins FROM public.board_members WHERE board_id = p_board_id AND role = 'admin';
  IF v_admins = 0 THEN
    RAISE EXCEPTION 'LAST_BOARD_ADMIN' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('applied', true, 'member', to_jsonb(v_row), 'admins_left', v_admins);
END;
$fn$;

REVOKE ALL ON FUNCTION public.mcp_change_board_member(uuid, uuid, public.team_role, public.team_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mcp_change_board_member(uuid, uuid, public.team_role, public.team_role) TO authenticated;
