# Ligação de quadros do SoMA com repositórios do GitHub

## Objetivo

Permitir que um quadro seja ligado a um repositório do GitHub. As issues desse repositório entram no quadro como demandas, e o estado da issue (aberta ou fechada) passa a comandar a etapa da demanda.

## Decisões já tomadas

- Sentido único: GitHub → SoMA. Mexer na demanda não altera a issue.
- Qualquer equipe pode conectar o próprio GitHub.
- Ao ligar, as issues já abertas viram demandas.
- Um quadro liga a um repositório (e um repositório a um quadro).

## Como vai funcionar para quem usa

1. No quadro, uma nova aba **GitHub** (ao lado de Visão geral, Membros, Etapas e Serviços), visível para quem administra o quadro.
2. Botão **Conectar GitHub**: abre a tela de autorização do GitHub numa janela; a pessoa autoriza a própria conta.
3. Escolha do repositório numa lista com busca (os repositórios que aquela conta administra).
4. Escolha das etapas:
   - issue aberta ou reaberta → etapa de entrada do quadro (padrão: **A Iniciar**);
   - issue fechada → **Entregue** (fixo, pois é a etapa de entrega do quadro).
5. Ao confirmar, as issues abertas são importadas e o SoMA passa a ser avisado pelo GitHub a cada issue nova, fechada ou reaberta.
6. Cada demanda vinda do GitHub mostra um selo com o número da issue (ex.: `#128`) que abre a issue no GitHub, no cartão e no detalhe.
7. A aba mostra a situação da ligação: repositório, quem conectou, última sincronização, quantas demandas vieram do GitHub, último erro (se houver), e os botões **Sincronizar agora** e **Desligar**.

## Regras de sincronização

```text
GitHub                         SoMA
------------------------------------------------------------
issue criada / já aberta   ->  cria demanda na etapa de entrada
issue fechada              ->  demanda vai para Entregue
issue reaberta             ->  demanda volta para a etapa de entrada
título da issue editado    ->  título da demanda acompanha
issue removida             ->  demanda vai para a Lixeira do quadro
pull request               ->  ignorado (não é issue)
```

- Issue removida no GitHub (apagada ou transferida para outro repositório) remove a demanda correspondente: ela vai para a **Lixeira** do quadro, como numa exclusão feita à mão, e pode ser restaurada por 30 dias antes de sumir de vez. Horas já registradas na demanda são preservadas enquanto ela estiver na Lixeira.
- Uma demanda restaurada da Lixeira depois de a issue ter sido removida fica no quadro sem ligação com o GitHub.
- A mesma issue nunca gera duas demandas (chave única por ligação + issue), mesmo que o GitHub repita o aviso ou a importação rode de novo.
- A descrição da issue é copiada só na criação; depois disso a descrição da demanda é do SoMA.
- A demanda é registrada em nome de quem conectou o GitHub (o SoMA exige um autor) e nasce sem responsável definido além do padrão do quadro.
- Mover a demanda à mão no SoMA continua permitido; a próxima mudança de estado da issue volta a valer.
- Regras do quadro continuam valendo e nunca são contornadas:
  - limite mensal de demandas: issues além do limite não entram e aparecem na aba como "aguardando limite";
  - quadro congelado (todos os projetos inativos): sincronização fica em pausa e avisa na aba;
  - demanda com subdemandas não entregues: o fechamento da issue não força a entrega; fica registrado como pendência na aba.
- Desligar a ligação mantém as demandas já criadas (só perdem a atualização automática) e remove o aviso no GitHub.
- Se a pessoa que conectou perder o acesso ao GitHub ou sair da equipe, a ligação entra em "precisa reconectar" e outro administrador pode reconectar com a própria conta.

## Pré-requisito (uma vez só, feito por você)

Hoje não existe nenhum aplicativo do SoMA cadastrado no GitHub para autorização por usuário (a conexão "Ana's GitHub API" do workspace é de uma conta só e não serve para várias equipes). No início da construção vou abrir um cartão pedindo os dados de um **OAuth App** criado em github.com/settings/developers, com este endereço de retorno:

`https://connector-gateway.lovable.dev/api/v1/app-users/oauth2/callback`

Sem esse cadastro nenhuma equipe consegue autorizar; o restante fica pronto, mas inativo.

## Etapas de construção

1. Vincular o aplicativo do GitHub ao projeto (cartão de aprovação) e conferir, com uma demanda de teste na LIMA TESTES, quais campos a criação de demanda exige hoje (serviço obrigatório ou não, responsável padrão), para a criação automática obedecer às mesmas travas.
2. Banco: tabelas e regras de acesso (seção técnica).
3. Funções de servidor: iniciar/concluir autorização, listar repositórios, ligar/desligar, importar e receber avisos do GitHub.
4. Tela: aba GitHub do quadro e selo da issue no cartão e no detalhe da demanda.
5. Testes e conferência na LIMA TESTES com um repositório de teste: ligar, importar, criar issue, fechar, reabrir, apagar issue (demanda na Lixeira e restaurável), repetir aviso, limite mensal, desligar. Remover os dados de teste ao final.

## Detalhes técnicos

Autorização por usuário (App User Connector `github`, modo chave de conexão):
- `supabase/functions/_shared/appUserConnector.ts`, `appUserConnections.ts`, `connectionKeyCrypto.ts`, `appUserScopes.ts` conforme o padrão da plataforma.
- Escopos: `read:user`, `repo`, `admin:repo_hook` (ler issues de repositórios privados e criar o webhook).
- `app_user_id` = `auth.uid()` de quem conecta. Chave `lovack_*` guardada cifrada em `app_user_connections` (acesso só `service_role`, RLS ligado sem policies).
- Rota `/oauth/github/return` em `src/App.tsx` + popup; nunca redirecionar a página.

Tabelas novas (schema `public`, RLS com `(select auth.uid())`):
- `board_github_links`: `board_id` (único), `team_id`, `repo_id` (único), `repo_full_name`, `connected_by`, `open_status_id`, `hook_id`, `state` (`active` | `needs_reconnect` | `paused`), `last_synced_at`, `last_error`. Leitura: membros do quadro. Escrita: só via funções de servidor.
- `board_github_link_secrets`: `link_id`, `webhook_secret_ciphertext`. Só `service_role`.
- `demand_github_issues`: `demand_id` (único), `link_id`, `issue_id`, `issue_number`, `issue_state`, `html_url`, `removed_at`, `pending_reason`, `synced_at`; único `(link_id, issue_id)`. Leitura: quem pode ver a demanda (`can_access_demand`). Escrita: só servidor.
- `github_webhook_deliveries`: `delivery_id` único, para descartar reenvios. Só `service_role`.

Funções Edge (imports `npm:`, Zod, CORS):
- `github-oauth-start`, `github-oauth-complete`: JWT do usuário.
- `github-repos`: lista `/user/repos?affiliation=owner,organization_member` filtrando `permissions.admin`.
- `github-link-board`: valida que o chamador administra o quadro (`is_team_admin` ou admin do quadro), cria o webhook (`POST /repos/{owner}/{repo}/hooks`, evento `issues`, segredo aleatório por ligação), grava a ligação e dispara a importação paginada das issues abertas (`state=open`, ignorando itens com `pull_request`).
- `github-unlink-board`: remove o webhook e a ligação.
- `github-sync-now`: reimporta abertas e reconcilia fechadas das demandas já ligadas; issue que responde 404/410 no GitHub é tratada como removida.
- `github-webhook` (pública, `verify_jwt = false`): confere `X-Hub-Signature-256` (HMAC-SHA256 do corpo bruto com o segredo da ligação, comparação em tempo constante), descarta `X-GitHub-Delivery` repetido, trata `issues.opened|closed|reopened|edited|deleted|transferred`; `deleted` e `transferred` arquivam a demanda (`archived = true`, `archived_at`, prazo da Lixeira) pelo mesmo caminho da exclusão manual, parando timer em andamento; nunca devolve dados.

Escrita das demandas:
- RPC `apply_github_issue(link_id, issue…)` `SECURITY DEFINER`, executável só por `service_role`, que cria/atualiza demanda + vínculo numa transação, resolve etapas estritamente por `board_id` (`board_entry_status_id` e a etapa Entregue do quadro), passa pelos triggers existentes (`a0_keep_demand_on_active_stage`, `enforce_demand_monthly_limit`, `guard_board_frozen`, trava de subdemandas) e converte as recusas em `pending_reason` em vez de falhar.
- Sem `pg_cron`: a sincronização é por aviso do GitHub + botão manual.

Frontend:
- `src/components/board/BoardGithubTab.tsx` + hook `useBoardGithubLink` (TanStack Query, chave com `boardId` e id do usuário; estado de erro com tentar de novo, nunca "vazio").
- Selo `GithubIssueBadge` no cartão do Kanban e no detalhe da demanda, lido junto com as demandas.

Testes:
- Vitest para a regra pura evento → ação (`src/lib/githubIssueSync.ts`): aberta cria, fechada entrega, reaberta volta, PR ignorado, repetição não duplica, removida/transferida manda para a Lixeira.
- Teste Deno da verificação de assinatura do webhook (assinatura válida, inválida e ausente).

Registro:
- Regra nova no `AGENTS.md` (ligação GitHub por quadro, escrita só pelo servidor, assinatura do webhook) e memória com as decisões desta conversa.

## Ideias opcionais (fora deste plano)

- Etiquetas da issue virando prioridade ou serviço da demanda.
- Responsável da issue virando responsável da demanda (exige mapear usuário do GitHub ↔ pessoa do SoMA).
- Comentários da issue no chat da demanda.
- Conferência automática diária para recuperar avisos perdidos.
- Limitar o recurso a planos com integrações liberadas.
