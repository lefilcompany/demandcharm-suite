# MCP-09 — Criar demandas e atribuir responsáveis em transação

## Situação

- **Código pronto e testado.** `create_demand` e `assign_demand` passaram a gravar por duas funções de banco, cada uma tudo ou nada.
- **Migração preparada, não instalada.** As duas funções estão em `docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql`. O projeto tem um banco só, que também serve o aplicativo publicado; instalar é uma mudança em produção e aguarda autorização.
- **As duas ferramentas continuam suspensas pela trava** (`RESTRICTED_TOOLS`) até a instalação. Se alguém liberar a rota antes, o handler responde `UNSUPPORTED` ("ainda não instalada no banco") e nunca volta ao fluxo antigo.

## Referência e dependências

- Referência da revisão: `1c864ae2`. Dependências: MCP-04 (`95afb6a2`, etapas por `status_id`), MCP-05 (`e5ce3010`, integrantes do quadro), MCP-08 (`6d708532`, contrato de efeito).
- Os dois handlers não tinham mudado desde a referência:
  - `create_demand` lia `board_statuses.id` (o ID do vínculo) como etapa padrão, sem filtrar etapas ativas, inseria a demanda e só depois os responsáveis; se o vínculo falhasse, devolvia sucesso com aviso e a demanda ficava sem responsável. Também enviava a prioridade em inglês, que o banco recusa.
  - `assign_demand` rebaixava o principal em uma gravação e incluía o novo em outra.
- Reproduzido no banco, com as regras reais: no fluxo antigo, quando a inclusão do novo responsável falha, a demanda fica com **0 principais**.

## O que mudou

### `create_demand`

1. Lê o quadro com as políticas da conta (invisível = inexistente).
2. Lê as etapas **ativas** do quadro e o papel da conta; considera só as etapas que o papel enxerga, identificadas por `status_id` (mesma regra de `list_board_statuses`, MCP-04).
3. Etapa explícita: precisa estar nessa lista. Etapa de outro quadro, desligada, invisível para o papel ou o ID do vínculo no lugar do `status_id` → `VALIDATION`, sem gravar.
4. Etapa omitida: etapa de entrada do quadro, com a mesma ordem de `board_entry_status_id` do banco (evita Entregue, Fazendo, Solicitações e Aprovação quando há alternativa).
5. Uma chamada a `create_demand_with_assignees`: demanda, responsável e acompanhantes na mesma transação. A função revalida a etapa e a participação das pessoas no quadro.
6. `aeiou_origin` é gravado como enviado. A prioridade é convertida para o valor do banco. Autor e equipe não vêm do cliente: a função usa a conta autenticada e o quadro.

### `assign_demand`

Uma chamada a `set_demand_responsible`: trava por demanda (uma troca por vez), confere visibilidade, permissão e participação no quadro, rebaixa o principal anterior a acompanhante e promove ou inclui o novo. Ninguém é removido. Qualquer falha desfaz tudo.

### Funções de banco (migração proposta)

- `create_demand_with_assignees(p_demand jsonb, p_responsible_user_id uuid, p_follower_user_ids uuid[])`
- `set_demand_responsible(p_demand_id uuid, p_user_id uuid)`
- As duas rodam com a identidade de quem chama: políticas por linha e gatilhos (limite do plano, quadro congelado, sequência, avisos, indisponibilidade da pessoa) valem como no aplicativo.
- Execução liberada só para contas autenticadas. Nenhuma tabela, política, gatilho ou função existente é alterada.

## Decisões

- **Transação de verdade exige função no banco.** Duas gravações pela API são duas transações; não há como desfazer a primeira com segurança a partir do servidor MCP.
- **Responsável obrigatório**, como no aplicativo ("selecione pelo menos um responsável"). Quando não informado, quem cria fica como responsável e a resposta avisa.
- **Pessoas precisam participar do quadro**, como no seletor do aplicativo.
- **Concorrência**: trava por demanda dentro da função, mais o índice único que já existe (um principal por demanda).
- **Contrato preservado**: `create_demand` devolve `demand` (linha completa) e `open_url`; `assign_demand` devolve `assignee`. Campos novos: `effect`, `assignees`, `responsible_user_id`, `previous_responsible_user_id`. O aviso "Assignees not linked" deixou de existir: a criação parcial não acontece mais.
- **Avisos por e-mail e push** que o aplicativo dispara pelo navegador ao trocar responsáveis não são enviados pelo MCP (como antes); os avisos internos gerados pelo banco continuam.

## Conferência no banco, regras reais (28/12/2026)

Uma única operação criou as duas funções, cinco pessoas fictícias, equipe, dois quadros e etapas, executou os casos em nome das contas fictícias e terminou com erro proposital, que devolve os resultados e desfaz tudo. Conferido depois: 0 funções, 0 pessoas, 0 equipes, 0 quadros, 0 demandas, 0 ausências `MCP-09` e nenhum gatilho desligado. Os dois avisos automáticos de responsáveis foram desligados só dentro dessa operação, porque exigem contas reais.

### Criação

| Caso | Resultado |
| --- | --- |
| Etapa explícita, responsável, acompanhantes (com repetição) e origem | criada; etapa = `status_id` enviado, diferente do ID do vínculo; origem `A`; 2 pessoas, 1 principal |
| Etapa de outro quadro | recusada: "não é uma etapa ativa deste quadro" |
| ID do vínculo no lugar do `status_id` | recusada |
| Etapa desligada | recusada |
| Acompanhante de férias no prazo (vínculo que falha) | recusada: pessoa indisponível |
| Pessoa que não participa do quadro | recusada |
| Conta de fora da equipe | "quadro não encontrado" |
| **Demandas antes × depois das cinco recusas** | **1 × 1**; nenhuma demanda sem responsável |

### Troca de responsável (2 = antigo principal, `*` = principal)

| Passo | Estado antes | Resultado | Estado depois |
| --- | --- | --- | --- |
| Atribuir 3 | `2*,3` | `confirmed`, anterior = 2 | `2,3*` |
| Atribuir 3 de novo | `2,3*` | `already_applied` | `2,3*` |
| Atribuir 4 (de férias) — **falha induzida** | `2,3*` | erro: pessoa indisponível | **`2,3*`** |
| Atribuir pessoa de fora do quadro | `2,3*` | recusada | `2,3*` |
| Atribuir 2 e, em seguida, 1 | `2,3*` | duas trocas confirmadas | `1*,2,3` (1 principal) |
| Conta de fora da equipe | — | "demanda não encontrada" | sem alteração |
| **Fluxo antigo com a mesma falha** | `1*,2,3` | rebaixa, inclusão falha | **0 principais** |

## Teste de concorrência

- **Handlers (vitest)**: duas atribuições disparadas juntas, 20 rodadas, com o banco simulado obedecendo à trava da função: sempre 1 principal, as duas respostas confirmadas e a segunda enxergando a primeira como anterior. Uma troca que falha ao lado de uma que funciona também termina com 1 principal.
- **Banco**: trocas em sequência e falha induzida conferidas (tabela acima). **Duas sessões realmente simultâneas não foram executadas**: exigem as funções instaladas e duas conexões autenticadas, o que não é possível sem instalar a migração. Fica como pendência.

## Testes

- Linha de base: 17 dos 20 testes novos falharam no código antigo.
- Depois: 20/20 em `create-assign.test.ts`; pasta do MCP 148/148; suíte do projeto 840/840.
- Suíte da revisão: 3 controles, E01, E05, E07, **E08** e E10 passam; E02, E03, E04, E06 e E09 seguem nas issues pendentes. O roteiro de E08 foi adaptado ao novo fluxo (leitura do papel e chamada à função); o valor esperado, a mensagem e a asserção de "somente etapas ativas" são os originais.
- Trava P0: 12/12 (as duas ferramentas continuam suspensas). Build OK. Manifesto regenerado pelo extrator oficial: 101 ferramentas; mudaram só as descrições das duas.

## Pendências

1. **Instalar a migração** (aguarda autorização): aplicar `docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql` pela ferramenta de migração, retirar `create_demand` e `assign_demand` de `RESTRICTED_TOOLS`, rodar build e testes.
2. **Concorrência real**: com as funções instaladas, disparar duas atribuições simultâneas com contas de teste e conferir 1 principal.
3. **Servidor publicado**: não chamado nem atualizado; repetir criação, recusas e troca com OAuth de teste em quadro fictício.

## Reversão

- Código: `git revert` do commit da MCP-09, `bun run build` e regerar o manifesto.
- Banco (só se a migração tiver sido instalada): `DROP FUNCTION public.create_demand_with_assignees(jsonb, uuid, uuid[]);` e `DROP FUNCTION public.set_demand_responsible(uuid, uuid);`. Não há dados a desfazer.

## Atualização de 29/12/2026 — migração instalada

- Instalada a pedido do Kelven pelo processo do Lovable Cloud: `drizzle/migrations/0168_mcp09_create_demand_and_responsible.sql`, idêntica a `docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql`. Os itens "Migração preparada, não instalada" e "continuam suspensas pela trava", acima, deixam de valer.
- Conferido no catálogo (só leitura): `create_demand_with_assignees` e `set_demand_responsible` existem, sem SECURITY DEFINER, com `search_path=public`; `anon` não executa, `authenticated` e `service_role` executam.
- `create_demand` e `assign_demand` saíram de `RESTRICTED_TOOLS` (resta `archive_board`); a declaração provisória das duas funções saiu de `_shared/supabase.ts`, porque os tipos gerados já as conhecem.
- Nenhum dado de teste foi gravado no banco do app. **Não exercitado**: criação, recusas e duas trocas simultâneas com contas de teste, e o servidor publicado (o código liberado só vale depois de publicar). A J5 de `e2e/mcp/jornadas.ts` ainda descreve as rotas suspensas e precisa ser atualizada antes de ser repetida.
- Reversão: suspender as rotas sem publicar com `SOMA_MCP_SUSPENDED_TOOLS=create_demand,assign_demand`; para retirar as funções, `DROP FUNCTION public.create_demand_with_assignees(jsonb, uuid, uuid[]);` e `DROP FUNCTION public.set_demand_responsible(uuid, uuid);` (com as rotas suspensas antes).
