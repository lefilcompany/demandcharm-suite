-- MCP — ambiente sintético: duas equipes fictícias, quadros separados e quatro papéis.
-- Substitua :admin_a, :moderator_a, :executor_a, :requester_a e :admin_b pelos IDs de
-- contas de TESTE (nunca contas reais) antes de executar. Os quadros são criados depois,
-- pelas próprias contas administradoras, com a função create_board_with_services
-- (ver docs/mcp/MCP-01-referencia.md). Remoção: fixtures/teardown.sql.
INSERT INTO public.teams (id, name, description, access_code, created_by) VALUES
 ('a0c00001-0000-4000-8000-0000000000a1','MCP TESTE A','Equipe fictícia MCP (dados sintéticos)','MCPTA'||upper(substr(md5(random()::text),1,15)), :admin_a),
 ('a0c00001-0000-4000-8000-0000000000b1','MCP TESTE B','Equipe fictícia MCP (dados sintéticos)','MCPTB'||upper(substr(md5(random()::text),1,15)), :admin_b);

-- O plano inicial comporta 3 participantes; a equipe A precisa de 4.
UPDATE public.subscriptions SET plan_id = (SELECT id FROM public.plans WHERE name = 'Profissional' LIMIT 1)
 WHERE team_id IN ('a0c00001-0000-4000-8000-0000000000a1','a0c00001-0000-4000-8000-0000000000b1');

INSERT INTO public.team_members (team_id, user_id, role) VALUES
 ('a0c00001-0000-4000-8000-0000000000a1', :admin_a,     'admin'),
 ('a0c00001-0000-4000-8000-0000000000a1', :moderator_a, 'moderator'),
 ('a0c00001-0000-4000-8000-0000000000a1', :executor_a,  'executor'),
 ('a0c00001-0000-4000-8000-0000000000a1', :requester_a, 'requester'),
 ('a0c00001-0000-4000-8000-0000000000b1', :admin_b,     'admin')
ON CONFLICT (team_id, user_id) DO UPDATE SET role = EXCLUDED.role;
