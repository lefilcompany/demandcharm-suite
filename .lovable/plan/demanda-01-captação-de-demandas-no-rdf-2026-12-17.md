# Demanda 01 — Captação de demandas no RDF

## O que foi encontrado

O quadro **CLIENTE: COMUNIDADE - RDF** tem 213 demandas e está vinculado a dois projetos:

| Projeto | Demandas que mostra hoje | Origem |
|---|---|---|
| RDF - AÇÕES CASA EM DIA | 3 | adicionadas uma a uma em junho |
| CALENDÁRIO 2027 - CASA EM DIA | 212 | adicionadas de uma só vez em 14/12 |

- 3 demandas estão nos dois projetos ao mesmo tempo (a duplicidade real).
- 1 demanda criada em 16/12 não está em nenhum dos dois.
- As horas de 141 demandas contam hoje no Calendário 2027.
- Títulos repetidos (23 "Reunião RDF", 21 "Atualização de Planilhas Insiders", 7 "Ronda na comunidade") são demandas distintas e recorrentes, cada uma com identificador próprio. Não são duplicatas.
- O banco já impede a mesma demanda de entrar duas vezes no mesmo projeto.

Não há falha de sincronização: o RDF mostra pouco porque, em quadro compartilhado, cada projeto exibe só o que foi adicionado a ele, e quase tudo foi adicionado ao Calendário 2027. Falta uma forma de ver o quadro inteiro e dizer a qual projeto cada demanda pertence.

## Decisão registrada

O quadro continua nos dois projetos e cada demanda é destinada a um deles (resposta "Dividir entre os dois").

## O que será feito

### 1. Tela "Distribuir demandas do quadro"

Aberta pela janela **Quadros** do projeto e por um aviso na tela do projeto, sempre que um quadro estiver em mais de um projeto.

```text
Distribuir demandas · CLIENTE: COMUNIDADE - RDF
[ Todas 213 ] [ Neste projeto 3 ] [ Em outro projeto 209 ] [ Em dois projetos 3 ] [ Sem projeto 1 ]
Buscar demanda ...                         Serviço v   Período v

[ ] #214  Atualização de Planilhas Insiders   16/12  Desenvolvimento   Sem projeto
[ ] #180  Reunião RDF                         02/11  Reunião           Calendário 2027
[ ] #052  [POST] Melhores Dicas do Mês        16/06  Post Feed         Em dois projetos
...
Exibindo 15 de 213 · Ver mais

3 selecionadas   [ Trazer para este projeto ]  [ Enviar para Calendário 2027 ]
```

- Lista **todas** as demandas do quadro, com número, título, data, serviço, etapa e o projeto atual.
- Filtros por situação, serviço e período, busca por título ou número, seleção múltipla e "selecionar todas do filtro".
- Mover pede confirmação mostrando quantas demandas e quantas horas mudam de projeto.
- Subdemandas acompanham a demanda principal.
- Quem só consulta o projeto vê a lista, sem os botões.

### 2. Regra de destino único

- Dentro dos projetos que compartilham um quadro, cada demanda pertence a um só.
- Mover uma demanda a coloca no projeto escolhido e a retira do outro projeto do mesmo quadro, em uma única operação.
- Repetir a mesma operação não cria nada novo nem altera o resultado.
- Demandas "Em dois projetos" e "Sem projeto" ficam sinalizadas nos dois projetos até alguém escolher. Nada é decidido sozinho pelo sistema.
- A demanda em si nunca é apagada: só muda o projeto ao qual está associada. Etapa, quadro, conversas, anexos e apontamentos de hora ficam intactos.

### 3. Histórico

Cada movimentação fica registrada no histórico de auditoria já existente: quem moveu, quando, de qual projeto para qual.

### 4. Horas

- As horas seguem a demanda para o novo projeto pelo mecanismo que já existe.
- Meses fechados não mudam.
- Demanda em dois projetos ou sem projeto continua em "Horas aguardando destino", como hoje.

### 5. Avisos

- Tela do projeto: "N demandas do quadro X aguardam projeto" e "N demandas estão em dois projetos", com atalho para a distribuição.
- Cartão do projeto: a contagem continua igual à lista do projeto.

### 6. Dados atuais do RDF

Nenhuma movimentação em massa será feita por mim. Depois da tela pronta, a equipe (Emanuel, conforme a ata) escolhe quais das 212 demandas hoje no Calendário 2027 voltam para o RDF, resolve as 3 duplicadas e destina a demanda de 16/12.

## Conferência

- Soma das cinco situações = total do quadro (213), antes e depois de cada movimentação.
- Mover, repetir a mesma movimentação e desfazer com um conjunto de teste criado para isso; nenhuma demanda real é movida na conferência.
- Demanda movida aparece no projeto de destino, some do de origem e as horas acompanham.
- Mês fechado e pessoa sem permissão são recusados.
- Testes automáticos da regra e da tela, mais os testes de projetos e do financeiro já existentes.

## Detalhes técnicos

- Leitura: nova função `get_project_board_demands(project, board)` (somente leitura, autorizada por `can_view_project`), devolvendo por demanda `id`, número no quadro, título, datas, serviço, etapa, `parent_demand_id`, horas e a lista de projetos onde está (`project_demands` restrito aos projetos vinculados ao mesmo quadro).
- Escrita: nova função `move_board_demands_to_project(demand_ids[], project)` — valida que todas são do mesmo quadro e que o projeto de destino está vinculado a ele; exige a mesma permissão de vincular quadros (`can_link_project_board`) nos projetos de origem e destino; `INSERT ... ON CONFLICT (project_id, demand_id) DO NOTHING` no destino e remoção apenas das associações com os outros projetos do mesmo quadro; grava em `finance_audit_log`; devolve contagens (movidas, já estavam, ignoradas).
- Reatribuição de horas pelos gatilhos atuais de `project_demands` (`finance_auto_attribute_demand`), que já preservam escolhas manuais e meses fechados.
- Sem novas tabelas e sem mudança nas policies de `demands`; a leitura continua pelo que `can_view_project` já libera.
- Regras puras em `src/lib/projectDemands.ts` (classificação nas cinco situações, soma de conferência, subdemandas junto da principal) com testes; componente novo `BoardDemandsDistribution` reutilizado por `ProjectBoardsDialog` e `FolderDetail`; paginação 15 em 15.
- Invalidação pelo `useInvalidateBoardLinks` existente.
- Memória `features/projects/demands-from-linked-boards.md` atualizada com a regra de destino único.

## Ideias opcionais

- Bloqueio no banco para impedir que uma demanda volte a ficar em dois projetos do mesmo quadro por outros caminhos (menu do cartão, "Adicionar ao projeto").
- Regra automática para demandas novas de quadro compartilhado (por serviço, por exemplo).
