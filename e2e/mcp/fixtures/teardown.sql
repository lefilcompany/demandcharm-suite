-- MCP — remove o ambiente sintético. Só alcança as duas equipes fictícias de ID fixo;
-- quadros, demandas, participações e assinaturas de teste saem em cascata.
DELETE FROM public.teams
 WHERE id IN ('a0c00001-0000-4000-8000-0000000000a1','a0c00001-0000-4000-8000-0000000000b1')
   AND name LIKE 'MCP TESTE %';

-- Sobras sem cascata: avisos internos das contas de teste e controle de cache dos quadros
-- excluídos. Substitua :test_users pela lista de IDs das contas de teste e :test_boards
-- pelos IDs dos dois quadros criados.
DELETE FROM public.notifications WHERE user_id IN (:test_users);
DELETE FROM public.board_cache_versions WHERE board_id IN (:test_boards);
