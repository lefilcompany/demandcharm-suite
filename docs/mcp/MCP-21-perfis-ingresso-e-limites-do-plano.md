# MCP-21 — Perfis, ingresso e limites do plano

29/12/2026. Só a MCP-21. Nenhuma migração, configuração externa ou publicação aplicada; o banco do SoMA+ só foi lido (catálogo: colunas, políticas e definição de funções).

## Dependências e comparação com a referência

| Ponto da issue | Referência `1c864ae2` | Código antes desta issue (`64e0b59f`) | Situação |
|---|---|---|---|
| Plano lia `max_team_members` | `plans(... max_team_members ...)` — coluna inexistente, falhava sempre | `max_team_members:max_members` (MCP-15) | Já resolvido; coberto por `schema-contract.test.ts` e pelo teste novo |
| Argumento do ingresso | `{ p_access_code }` — a função recebe `p_code` | `{ p_code }` (MCP-02) | Já resolvido; coberto por `tools/teams/index.test.ts` e pelo teste novo |
| Assinatura ativa | lia a linha de `subscriptions` sem interpretar | igual | **Faltava** |
| Ingresso repetido | erro do banco (vínculo único) | erro `VALIDATION` genérico | **Faltava** |
| Retorno do perfil | `select()` — a linha inteira (e-mail, telefone, WhatsApp, dados da conta) | igual | **Faltava** |
| E-mails dos integrantes | sempre devolvidos | sempre devolvidos (paginado desde a MCP-17) | **Faltava** |

Dependências conferidas: MCP-02 (projeção de equipes sem código), MCP-15 (cliente preso ao esquema; tipos gerados com `join_team_with_code(p_code)` e `get_team_active_plan(_team_id)`), MCP-20 (registro de permissões; as quatro ferramentas continuam passando por identidade, trava, permissão e contrato).

Esquema conferido no banco: `plans.max_members`; `subscriptions` tem **uma linha por equipe** (`team_id` único) com `status` livre (em uso: `active`, `trialing`; a aplicação também prevê `canceled`, `past_due`, `inactive`); `get_team_active_plan` considera em vigor a assinatura ativa ou o teste não vencido e, fora disso, aplica o plano padrão (`starter`); `join_team_with_code(p_code)` insere sempre `requester` e não trata vínculo repetido; `team_members` tem vínculo único por equipe e conta; as políticas de `profiles` deixam qualquer colega de equipe ler o perfil inteiro.

## Decisões

1. **Plano.** `get_plan_limits` lê a equipe com as políticas da conta, depois a assinatura e, por fim, o plano que o banco aplica agora (`get_team_active_plan`, a mesma função dos gatilhos de limite). Retorno: `state` (`active`, `trial`, `trial_expired`, `inactive`, `no_subscription`), `in_force`, `subscription` (o registro; histórico quando não está em vigor; nulo quando nunca houve), `limits` e `limits_source` (`subscription`, `default_plan`, `none`). Como o banco guarda uma assinatura por equipe, o "histórico" é a assinatura que deixou de valer — não existe tabela com planos anteriores. `subscription.plans.max_team_members` e `limits.max_team_members` continuam existindo como nome antigo de `max_members`. Identificadores de cobrança e preços não são lidos.
2. **Ingresso.** A função do banco não foi alterada (a tela depende da recusa para mostrar "já é membro"). O handler trata a recusa de vínculo repetido como estado já aplicado: acha a própria equipe pelo código (leitura com as políticas da conta, só o ID), lê o vínculo e devolve `effect: "already_applied"`, `already_member: true` e o papel efetivo. `result` (nome anterior) continua trazendo o ID da equipe; a entrada continua `access_code`. Código inválido vira `NOT_FOUND`; limite do plano vira `PLAN_LIMIT`. O código de ingresso é retirado de qualquer texto de erro antes da resposta e do registro.
3. **Perfil.** `update_profile` passa por `applyState` com alvo fixo na conta do token, devolve só `id`, `full_name`, `job_title`, `avatar_url`, `updated_at`, e não grava quando o valor já é o pedido. `avatar_url` só aceita endereço `https://`.
4. **Integrantes.** `list_team_members` exige vínculo de quem consulta (antes devolvia lista vazia; agora `NOT_FOUND`, igual para equipe inexistente). E-mail só com `include_email: true` e só para dono (`admin`) ou moderador; para os demais o pedido não lê e-mail e a resposta traz `emails: "not_allowed_for_role"` com aviso. `viewer_role` informa o papel de quem consulta. O pedido de e-mail entra na impressão digital do cursor. Linhas montadas campo a campo.
5. `Page.close` ganhou `payload` (chaves de primeiro nível a mais na página, declaradas no contrato); `e2e/mcp/contrato-saida.mjs` passou a lê-las.

## Arquivos

| Arquivo | Alteração |
|---|---|
| `src/lib/mcp/tools/teams/index.ts` | `list_team_members`, `join_team_with_code`, `get_plan_limits` reescritos; `subscriptionState`, `EMAIL_ROLES` |
| `src/lib/mcp/tools/session/index.ts` | `update_profile` com retorno limitado e estado já aplicado |
| `src/lib/mcp/contracts.ts`, `permissions.ts` | chaves novas nos contratos; regra das duas leituras de equipe registrada como conferida pela ferramenta |
| `src/lib/mcp/_shared/pagination.ts` | `payload` em `Page.close` |
| `src/lib/mcp/tools/teams/profiles-plans.test.ts` | 23 testes novos |
| `tools/teams/index.test.ts`, `_shared/schema-contract.test.ts`, `contracts.test.ts` | ajustados à nova sequência de leituras, sem enfraquecer asserções |
| `e2e/mcp/perfis-planos.ts`, `fixtures/perfis-*.sql` | roteiro e banco local desta issue |
| `e2e/mcp/paginacao.ts` | a conta que consulta passou a participar da equipe fictícia |
| `e2e/mcp/contrato-saida.mjs` | lê `payload` |
| `supabase/functions/mcp/index.ts`, manifesto | gerados pelo build e pelo extrator, não editados à mão |
| `docs/mcp/MCP-16-cobertura-de-esquemas.md`, `MCP-20-inventario.md`, `src/lib/mcp/AGENTS.md`, `roadmap.md` | atualizados |

## Contratos em uso

| Ferramenta | Preservado | Novo | Mudança visível |
|---|---|---|---|
| `get_plan_limits` | `subscription.plan_id`, `status`, `plans.*`, `max_team_members` | `state`, `in_force`, `limits`, `limits_source`, datas da assinatura | conta que não enxerga a equipe recebe `NOT_FOUND` (antes `subscription: null`) |
| `join_team_with_code` | `success`, `result`, entrada `access_code` | `effect`, `already_member`, `team_id`, `role`, `joined_at` | repetição deixa de ser erro |
| `update_profile` | `success`, `effect`, `profile` | `effect: already_applied` | `profile` com cinco campos; avatar só `https` |
| `list_team_members` | `members`, paginação, campos da linha | `include_email`, `viewer_role`, `emails` | `profiles.email` deixa de sair por padrão; não integrante recebe `NOT_FOUND` |

A retirada do e-mail por padrão é pedida pela issue e é a única quebra para quem lia `profiles.email` sem pedir.

## Testes

| Conjunto | Resultado |
|---|---|
| Testes novos (`profiles-plans.test.ts`) | 23 de 23 |
| MCP (`src/lib/mcp`) | 498 de 498 |
| Projeto | 1.190 de 1.190 |
| Banco local isolado (`perfis-planos.ts`, PostgreSQL 16 + API de dados, políticas copiadas) | 58 conferências, 0 falhas — `MCP-21-log-local.txt` |
| Paginação local (`paginacao.ts`) | 103 conferências, 0 falhas |
| Suíte da revisão | 10 de 13 (E03, E04, E06 seguem nas issues 32, 41, 26) |
| Trava | 14 de 14 |
| Projeções contra o banco migrado (`contrato-esquema.mjs --live`, sem sessão, nenhuma linha lida) | 81 aceitas, 0 recusadas |
| Build e catálogo | build OK; 101 ferramentas |

Banco local: `perfis-apoio.sql` copia sem alteração `join_team_with_code`, `get_team_active_plan`, o gatilho de limite de integrantes e as políticas das cinco tabelas. Duas simplificações declaradas no arquivo: `is_team_admin` sem o perfil "gestor de projetos" e a política de leitura de perfis sem o ramo de colegas de quadro.

## Critérios de aceite

| Critério | Resultado | Evidência |
|---|---|---|
| Plano ativo, histórico e equipe sem assinatura com retorno distinto | Atendido em ambiente isolado | seção 1 do log: cinco situações distintas; limites iguais aos de `get_team_active_plan` |
| Ingressar novamente não duplica o vínculo e comunica o papel efetivo | Atendido em ambiente isolado | seção 2: repetição, promoção, dono, 8 chamadas simultâneas — sempre uma linha |
| Editar perfil altera só o usuário conectado | Atendido em ambiente isolado | seção 3: demais perfis idênticos antes e depois; ID de outra pessoa não é aceito |
| Consulta de membros respeita o papel e percorre todos os registros autorizados | Atendido em ambiente isolado | seção 4: quatro papéis, 456 integrantes com empates, páginas de 37, 100 e 200 |
| Evidência: plano, ingresso repetido, edição e projeção para dois papéis | Entregue | `MCP-21-log-local.txt` e `profiles-plans.test.ts` |
| Servidor publicado | **Não exercitado** | depende de publicação autorizada |

## Diferenças entre MCP e banco (registradas, não alteradas)

- Pelo caminho do aplicativo, qualquer integrante lê o e-mail dos colegas (política de `profiles`). A restrição por papel existe só no MCP.
- `join_team_with_code` no banco continua recusando a repetição com erro; o MCP traduz. Tornar a função idempotente exigiria migração e mudaria a mensagem da tela — decisão do Kelven.
- Na repetição, o código de ingresso vai como filtro de uma leitura da própria equipe na API de dados do projeto (endereço da consulta). Não sai em resposta nem em registro do MCP; alternativa sem esse filtro é a função idempotente acima.
- A situação da assinatura é calculada com o relógio do servidor do MCP; os limites vêm do banco. No instante exato do vencimento de um teste os dois podem divergir por segundos.
- A memória do projeto descreve o papel de ingresso como "member"; o banco grava `requester`. A resposta informa o que o banco gravou.

## Migrações e reversão

Nenhuma migração. Reversão: voltar o código para `64e0b59f` e republicar; por rota, `SOMA_MCP_SUSPENDED_TOOLS` com o nome da ferramenta.

## Pendências

- Publicação: a revisão publicada segue a anterior até republicar.
- Teste ainda necessário após publicar: as quatro ferramentas com conta de teste pelo servidor publicado (plano de uma equipe real de teste, ingresso repetido, edição do próprio perfil, lista com e sem e-mail para dois papéis).
