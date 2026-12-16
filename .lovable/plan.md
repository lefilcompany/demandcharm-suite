# Vincular quadros a projetos para as horas entrarem no Painel Financeiro

## Objetivo

Permitir que um quadro seja vinculado a um ou mais projetos por uma tela própria, para que as horas registradas nas demandas desse quadro apareçam no Painel Financeiro do projeto.

## Como está hoje (conferido no código e no banco)

- O vínculo quadro–projeto já existe no banco, com data de início e de fim, mas nenhuma tela permite criá-lo. Ele só nasce sozinho quando uma demanda é colocada em um projeto.
- Na LeFil Company, 33 dos 42 quadros não estão em nenhum projeto; cerca de 27,7 mil das 62,3 mil horas registradas estão nesses quadros. Há 2.360 demandas marcadas como "sem projeto" e 365 já com destino.
- 13 dos 27 projetos da LeFil Company estão com o financeiro desligado; horas só chegam a projetos com o financeiro ligado.
- Hoje só quem configura o financeiro consegue gravar um vínculo; gestor de projetos não consegue.
- Ao criar um vínculo, o sistema só recalcula o destino das horas do mês atual e ignora demandas arquivadas, então horas de meses anteriores não seriam puxadas.
- A lista de "horas sem projeto" e a escolha de destino por demanda existem no banco, mas não têm tela.

## Decisões já tomadas

- Um quadro pode estar em vários projetos ao mesmo tempo. Enquanto estiver em mais de um, as horas das demandas ficam como "sem projeto" até alguém escolher o destino de cada demanda.
- Vinculam e desvinculam: dono da equipe, gestor financeiro e gestor de projetos (este sem ver valores financeiros).
- As horas registradas entram como horas reais (previsto × realizado, custo por hora real, conferência de pessoal). O custo do projeto continua vindo da alocação contratada, como a gestão definiu.

## O que será entregue

1. Janela "Quadros do projeto"
   - Aberta por um botão "Quadros" na tela do projeto, ao lado de "Adicionar Participantes", e pela seção Horas e custos do financeiro do projeto.
   - Lista os quadros vinculados, com a data "desde" e, quando o quadro também está em outros projetos, um aviso com os nomes deles.
   - "Vincular quadro": escolhe um quadro da equipe e o mês de início. O início sugerido é o começo da vigência do projeto (ou o mês de criação), para já trazer as horas registradas antes.
   - "Desvincular": pede a data de encerramento. O histórico anterior fica preservado e o quadro deixa de mandar horas a partir dali.
   - Quem não pode vincular vê a lista somente para leitura.

2. Horas passam a entrar
   - Ao vincular ou desvincular, o destino das horas é recalculado para todos os meses em aberto com horas registradas, incluindo demandas arquivadas.
   - Meses fechados não mudam.
   - Escolhas manuais de destino já feitas não são sobrescritas.

3. Destino das horas de quadros em vários projetos
   - Em Horas e custos, o cartão "Horas sem projeto" abre a lista das demandas pendentes do mês, com o motivo (quadro sem projeto ou quadro em mais de um projeto).
   - Para quadro em mais de um projeto, quem pode vincular escolhe o projeto de cada demanda, entre os projetos daquele quadro. Há a opção de aplicar o mesmo destino a todas as demandas pendentes do quadro no mês.
   - Uma versão sem valores financeiros dessa lista fica na janela "Quadros do projeto", para o gestor de projetos.

4. Avisos na tela
   - Projeto com financeiro desligado: o vínculo é salvo, com o aviso de que as horas só aparecem depois de ligar o financeiro.
   - Projeto sem participantes definidos: aviso de que o custo de pessoal passa a considerar os integrantes do quadro vinculado (regra atual), com atalho para definir os participantes.
   - Na lista "Projetos da equipe", a coluna de quadros abre a mesma janela.

## Ordem de execução

1. Banco: regras de quem vincula, funções de vincular/desvincular e de escolher destino, recálculo dos meses em aberto.
2. Janela "Quadros do projeto" e botão na tela do projeto.
3. Lista de horas sem projeto e escolha de destino em Horas e custos.
4. Avisos e coluna na lista de projetos.
5. Testes e conferência na LIMA TESTES, com dados de teste apagados ao final.

## Detalhes técnicos

- Sem tabela nova: usa `project_boards` (valid_from / valid_to). Nenhuma mudança destrutiva.
- Novas RPCs auditadas (`finance_audit_log`):
  - `link_project_board(_project_id, _board_id, _valid_from)` e `unlink_project_board(_project_id, _board_id, _valid_to)`; autorização: `is_team_admin_strict`, `finance.manage_settings` ou `has_module_permission('projects.edit', projeto)`. Recusam início/fim dentro de mês fechado (`PERIOD_CLOSED`) e sobreposição (`PROJECT_BOARD_OVERLAP`, já validada por `validate_project_board`).
  - `get_project_board_links(_project_id)`: quadros vinculados, datas, outros projetos do quadro e `can_manage`; sem valores financeiros.
  - `assign_demand_project(_demand_id, _competence, _project_id)`: mesma autorização dos vínculos; só aceita projeto com vínculo vigente ao quadro da demanda; reaproveita a gravação `manual` de `finance_assign_demand`. Variante em lote por quadro+mês.
  - `get_project_pending_hours(_project_id, _competence)`: demandas pendentes dos quadros do projeto, com horas e motivo.
- `trg_project_board_reattribute` passa a chamar `finance_reattribute_demand_all_months` para todas as demandas do quadro com horas (arquivadas incluídas); `finance_auto_attribute_demand` já ignora meses fechados e atribuições manuais.
- A policy de escrita direta em `project_boards` continua restrita; o gestor de projetos grava apenas pelas RPCs.
- `_finance_project_staffing` não muda: projeto sem participantes continua usando integrantes dos quadros (por isso o aviso).
- Frontend: `ProjectBoardsDialog.tsx`, hook `useProjectBoardLinks` (query keys com user id), lista de pendências em `ProjectHoursCosts.tsx`, coluna em `ProjectsDirectory.tsx`; invalidação inclui `project-board-links`, `team-projects-setup`, `plan-vs-actual` e horas do projeto. Estado de erro com "tentar de novo", nunca lista vazia em falha.
- Regras puras em `src/lib/finance/boardLinks.ts` (motivo da pendência, início sugerido, validação de datas) com testes; E2E `e2e/project_board_link.py` na LIMA TESTES (dados `E2E-FIN-*`, apagados no final).
- Registrar a regra em `src/lib/finance/AGENTS.md` e a decisão (vários projetos; quem vincula) na memória do projeto.

## Ideias opcionais

- Vincular quadro já na criação do projeto.
- Vincular em lote os 33 quadros sem projeto da LeFil Company a partir de uma única tela.
- Definir um projeto padrão para quadros em vários projetos, evitando a escolha demanda a demanda.
