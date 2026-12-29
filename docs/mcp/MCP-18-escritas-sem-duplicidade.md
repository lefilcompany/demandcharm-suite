# MCP-18 — Escritas sem duplicidade no Marketing OS

Data: 28/12/2026 · Dependências conferidas: MCP-08 (efeito confirmado), MCP-15 (cliente preso ao esquema) e MCP-16 (contrato de saída e de erro) estão no código e os testes delas continuam passando.

## 1. Revisão de referência × código atual

| Ponto | Situação antes desta issue | Agora |
|---|---|---|
| Resposta perdida provoca nova gravação | Confirmado: nenhuma criação aceitava chave; repetir gravava de novo | `idempotency_key` em seis comandos |
| Origem AEIOU nas criações simples | Já resolvido na MCP-09 (`create_demand` grava `aeiou_origin`); demonstrado de novo em teste | Mantido, com ou sem chave |
| Origem AEIOU nas criações compostas | `create_demand_with_subdemands` não aceitava `aeiou_origin` | Gravada na demanda principal e em cada subdemanda, na mesma transação |
| Criação composta pelo MCP | Não enviava a equipe do quadro, a etapa das subdemandas nem a prioridade no valor do banco (a função do aplicativo exige a equipe) | Equipe, etapa de entrada e prioridade resolvidas a partir do quadro lido com as políticas da conta |
| Aprovação de solicitação | Já idempotente desde a MCP-11 (`approve_demand_request` devolve o mesmo `parent_id`) | Sem alteração |

## 2. Como funciona

- `idempotency_key` (8 a 200 caracteres: letras, números, `.`, `_`, `:`, `-`) identifica uma intenção. Vale por **equipe + conta + operação**.
- O handler calcula a impressão digital do pedido (SHA-256 da operação e do conteúdo validado, sem a chave; a ordem dos campos não importa) e chama uma única função de banco, `mcp_idempotent_write`.
- A função (SECURITY INVOKER) faz, em uma transação: trava por chave → procura o registro → se existe com a mesma impressão digital devolve o resultado guardado; se existe com outra, recusa (`CONFLICT`); se não existe, executa o efeito e grava o registro. Falhou qualquer parte: nada fica, nem o efeito nem a chave.
- Equipe e autor são impostos pela função: a equipe precisa ser uma da qual a conta participa e bater com o quadro ou a demanda gravada; `user_id`, `created_by` e `team_id` enviados na linha são substituídos.
- Resposta: `idempotency: { key, protected, replayed, recorded_at, expires_at }`. Em `create_demand`, `effect` é `already_applied` na repetição.
- Retenção: 7 dias. Chave vencida é ignorada e apagada na chamada seguinte da mesma conta; não há tarefa agendada.
- Novo código de erro: `CONFLICT` (não repetir; usar chave nova ou o conteúdo original).

### Clientes sem chave

Decisão confirmada pelo Kelven em 29/12/2026: **gravar como antes e avisar**. A resposta traz `idempotency.protected: false` e um aviso em `warnings`. A origem AEIOU não é usada como chave, porque uma recomendação pode gerar várias ações legítimas, e conteúdo igual também não (dois comentários iguais são legítimos). Alternativa oferecida: recusar criações com origem AEIOU sem chave.

### Banco sem a migração

Chamada com chave responde `UNSUPPORTED` e não grava — o MCP nunca grava sem a proteção que o cliente pediu. Sem chave, tudo segue como hoje. Criação composta com `aeiou_origin` também responde `UNSUPPORTED`, para a origem não ser descartada em silêncio.

## 3. Inventário dos comandos

Protegidos nesta leva:

| Comando | Efeito | Equipe da chave | Origem AEIOU |
|---|---|---|---|
| create_demand | demanda + responsáveis (função da MCP-09) | do quadro | gravada |
| create_demand_with_subdemands | principal + subdemandas + vínculos (função do aplicativo, sem alteração) | do quadro | gravada em todas |
| create_demand_request | uma solicitação | informada, conferida pela participação | não há coluna (ver pendências) |
| post_comment | um comentário | da demanda | — |
| log_time_entry | um lançamento de tempo | da demanda | — |
| create_subtask | um item de checklist | da demanda | — |

Sem chave, por já não duplicarem:

| Comando | Por quê |
|---|---|
| respond_to_request | Aprovar duas vezes devolve o mesmo `parent_id` (MCP-11); rejeitar e devolver são estados |
| add_follower, add_dependency, add_board_member, attach_service_to_board, link_demand_to_project | Vínculo único no banco: repetir não cria segundo vínculo |
| create_demand_share_token | Um link ativo por demanda (MCP-12) |
| start_demand_timer | Fecha o cronômetro anterior antes de abrir outro |
| atualizações, mudanças de etapa, arquivamento, exclusões | Levam ao mesmo estado; `effect: already_applied` (MCP-08) |
| join_team_with_code | Entrada única por conta |

Ainda sem proteção (próxima leva, registrados no roteiro): `create_note`, `create_template`, `create_recurring_demand`, `create_project`, `confirm_attachment_upload` (`create_board` entrou na MCP-22, com migração própria preparada). Repetir cria outro registro. Ficaram fora por não fazerem parte do fluxo do Marketing OS e por `create_project` e `create_board` terem regras próprias no banco.

## 4. Arquivos

Novos: `src/lib/mcp/_shared/idempotency.ts` e `idempotency.test.ts`; `docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql`; `e2e/mcp/idempotencia.ts`; `e2e/mcp/fixtures/idempotencia-esquema.sql` e `idempotencia-apoio.sql`; este documento e `MCP-18-log-idempotencia.txt`.

Alterados: `tools/{demands,requests,comments,time,subtasks}/index.ts`, `contracts.ts`, `_shared/envelope.ts` (código `CONFLICT`), `_shared/supabase.ts` (função pendente declarada), `_shared/pagination.ts` (exporta `stable`), `e2e/mcp/paginacao-ambiente.sh` (aceita os arquivos a carregar; desliga subida anterior), `src/lib/mcp/AGENTS.md`, `roadmap.md`. Gerados pelo build: a função do MCP e o manifesto.

## 5. Migração e reversão

`docs/mcp/sql/MCP-18-idempotencia-de-gravacoes.sql` — **instalada em 29/12/2026** com autorização do Kelven, como `drizzle/migrations/0164_mcp18_idempotent_writes.sql` (conteúdo idêntico). Acrescenta a tabela `mcp_idempotency_keys` (cada conta só lê, grava e apaga as próprias chaves, e só grava em equipe da qual participa; sem acesso anônimo) e a função `mcp_idempotent_write`. Não altera nada existente.

Reversão do banco: remover a função e a tabela (comandos no cabeçalho do arquivo). Reversão do código: desfazer o commit; por rota, a suspensão da MCP-14.

`create_demand` continua na trava: além desta migração, depende da função da MCP-09, também não instalada.

## 6. Testes

Ambiente isolado: PostgreSQL 16 + PostgREST locais com a estrutura das 14 tabelas envolvidas (obrigatoriedade e valores padrão simples), as duas funções do aplicativo copiadas sem alteração e as migrações MCP-09 e MCP-18 carregadas dos próprios arquivos. Quatro contas fictícias em duas equipes, uma delas nas duas.

| Comando | Resultado |
|---|---|
| `bun e2e/mcp/idempotencia.ts` (banco local) | 61 conferências, 0 falhas — `MCP-18-log-idempotencia.txt` |
| `bun e2e/mcp/paginacao.ts` (banco local, repetido após mudar o script do ambiente) | 103 conferências, 0 falhas |
| `bunx vitest run` | 129 arquivos, 1.041 testes, 0 falhas (40 novos em `_shared/idempotency.test.ts`) |
| `node --test e2e/mcp/testes-mcp-soma.mjs` | 10 de 13 (E03, E04 e E06 seguem rastreados) |
| `node --test e2e/mcp/restricoes-p0.test.mjs` | 14 de 14 |
| typecheck e build | sem erros |
| `node e2e/mcp/contrato-saida.mjs` | 101 ferramentas, sem divergências |
| `node e2e/mcp/contrato-esquema.mjs --live` | 68 projeções distintas aceitas no banco, 0 recusadas |

Resumo do banco local:

| Grupo | O que foi conferido |
|---|---|
| Repetição | 6 comandos × 3 chamadas com a mesma chave → 1 efeito, mesmos IDs (inclusive com os campos em outra ordem) |
| Conflito | 6 comandos: mesma chave, outro conteúdo → `CONFLICT`, nada gravado, original recuperável |
| Concorrência | 6 comandos × 12 chamadas simultâneas → 1 efeito, 1 conjunto de IDs, 1 resposta "gravado agora"; 10 chaves diferentes ao mesmo tempo → 10 efeitos |
| Mesma recomendação | 3 chaves com a mesma `recommendation_id` → 3 demandas; origem na principal e nas subdemandas |
| Isolamento | mesma chave em outra equipe, em outra conta e em conta das duas equipes → efeitos separados; leitura direta da tabela só mostra as próprias chaves; equipe alheia, equipe trocada e quadro trocado recusados; identidade forjada ignorada |
| Transação | falha induzida depois da gravação → nem linha nem chave; a chave fica livre |
| Sem chave | 6 comandos gravam duas vezes e avisam |
| Retenção | 7 dias; vencida → nova intenção; vencidas apagadas na chamada seguinte |
| Sem migração | com chave → `UNSUPPORTED` sem gravar; sem chave → funciona |

## 7. Critérios de aceite

| Critério | Resultado |
|---|---|
| Intenção simultânea ou repetida produz um efeito e devolve os mesmos IDs | Repetição: atendido no banco local e, após a instalação, no banco do SoMA+ para subtarefa (operação desfeita). Simultânea: atendido só no banco local; **não exercitado no banco do SoMA+** |
| Mesma chave com outro conteúdo gera conflito | Atendido no banco local e no banco do SoMA+ (operação desfeita) |
| Duas intenções da mesma recomendação têm chaves independentes | Atendido |
| Nenhuma equipe recupera resultado de outra | Atendido no banco local, com a política da tabela de chaves ativa; as políticas reais das demais tabelas não foram exercitadas |
| Há estratégia para clientes sem chave | Atendido (gravar e avisar), confirmado pelo Kelven em 29/12/2026 |

## 8. Pendências

- Migração instalada em 29/12/2026 (ver "Conferência depois da instalação"). Falta no banco do SoMA+: concorrência real e os outros quatro comandos (solicitação, comentário, tempo e criação com subdemandas) com contas de teste; só a subtarefa foi exercitada lá.
- `create_demand` e `create_demand_with_subdemands` com origem: a criação simples depende também da MCP-09.
- Origem AEIOU em solicitações: `demand_requests` não tem a coluna; a aprovação cria a demanda sem origem. Exige coluna nova e ajuste em `approve_demand_request` — fora desta issue.
- Próxima leva de comandos sem proteção (§3).
- Servidor publicado e Marketing OS real: não exercitados.

## Conferência depois da instalação (29/12/2026)

Feita no banco do SoMA+ em uma única operação desfeita ao final, com uma subtarefa fictícia em uma demanda existente; nada ficou gravado (0 chaves e 0 subtarefas de teste conferidas depois).

| Situação | Resposta |
|---|---|
| Primeira chamada com chave | gravou, `replayed: false` |
| Repetição com a mesma chave e o mesmo conteúdo | `replayed: true`, mesmo ID, 1 linha |
| Mesma chave com outro conteúdo | `IDEMPOTENCY_CONFLICT`, nada gravado |
| Chave nova para a mesma ação | nova linha, `replayed: false` |
| Sem chave | gravou, sem registro nem validade |
| Operação fora da lista protegida | `VALIDATION` |
| Conta de outra equipe, informando a equipe alheia | `NOT_FOUND`; não enxerga nenhuma chave |
| Conta de outra equipe, informando a própria equipe e a demanda alheia | `NOT_FOUND` |
| Visitante sem login | função e tabela recusadas (42501) |

Estrutura conferida: regras por linha ligadas, 3 políticas, função com a identidade de quem chama, sem execução para visitante. Tipos gerados de novo; `mcp_idempotent_write` saiu de `PendingFunctions`.

Não exercitado no banco do SoMA+: duas chamadas simultâneas (só no banco local, onde passou) e o percurso pelo servidor publicado com o Marketing OS. `create_demand` com chave continua na trava até a MCP-09.

## Atualização da MCP-26 (29/12/2026)

`reschedule_demand` entrou na lista de comandos protegidos: com `idempotency_key`, a mudança de prazo passa por `mcp_idempotent_write` (ramo novo em `docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql`, ainda não instalado). É o primeiro comando protegido que não é criação: o efeito é a função `reschedule_demand` do aplicativo, sem alteração.
