# MCP-30 — Canais de comentários protegidos

Ferramentas: `list_comments`, `post_comment`, `delete_comment`. Dependências conferidas: MCP-17 (paginação por cursor, já usada em `list_comments`), MCP-18 (`post_comment` já em `mcp_idempotent_write`), MCP-20 (papel por operação; `delete_comment` já restrita ao autor e com confirmação).

Data: 29/12/2026. Validação só em banco local isolado, com dados fictícios. Sem migração. Nada foi instalado nem publicado.

## O que foi encontrado (referência × código atual)

| Ferramenta | Situação antes desta issue | Demonstração |
|---|---|---|
| `list_comments` | devolvia comentários e eventos do histórico (mudança de etapa, atribuição, atualização, pedido de ajuste) na mesma lista, sem distinção nem filtro | teste; seção A do log |
| `list_comments` | o canal dependia só da regra do banco (`can_view_demand_channel`, função com privilégio do dono); o MCP não lia o papel, não filtrava por canal e não dizia quais canais tinha lido | teste |
| `list_comments` | **a ordem entre páginas já era estável** (MCP-17: horário + ID) | seção B do log; roteiro da MCP-17 |
| `post_comment` | publicava direto, no canal Geral quando nada era informado, sem mostrar a quem a mensagem chegaria | — |
| `post_comment` | **com `idempotency_key` já não duplicava** (MCP-18); sem chave, cada repetição criava outra mensagem | linha "banco" da seção C |
| `post_comment` | aceitava texto só com espaços e demanda na lixeira | teste |
| `delete_comment` | **só o autor já excluía e a ação já pedia confirmação** (MCP-20); a regra do banco já impedia apagar evento, mas a resposta era "não encontrado", igual a um ID inexistente, e a exclusão não levava o tipo na condição | seção D do log |
| `delete_comment` | a resposta só trazia o ID pedido | — |

Conferido no banco do SoMA+ (somente leitura do catálogo): `demand_interactions` guarda cinco tipos (`comment`, `status_change`, `assignment`, `update`, `adjustment_request`) e dois canais (`general`, `internal`); hoje há 1.818 comentários e 192 eventos. Leitura e inclusão passam por `can_view_demand_channel` (interno: administrador, coordenador ou agente do quadro); exclusão e alteração só do autor e só do tipo comentário. Os arquivos enviados com uma mensagem ficam ligados a ela por `demand_attachments.interaction_id`, que o banco limpa (sem apagar o arquivo) quando a mensagem sai.

## Decisões

1. **Comentário × evento.** Cada linha de `list_comments` leva `kind`: `comment` (tipo `comment`) ou `event` (os demais). `kind: "comments" | "events" | "all"` filtra na consulta; o padrão continua `all`, para não mudar o que os clientes atuais recebem. A resposta declara o `kind` usado.
2. **Canal antes da paginação.** A ferramenta lê a demanda e o papel de quem chama no quadro, decide os canais e aplica o filtro **na consulta** — paginação e `total_count` só enxergam o que a conta lê. Pedido do canal interno por quem não participa dele → `PERMISSION_DENIED`, sem ler a conversa. A resposta declara `channels` (`requested`, `included`, `internal_access`). A regra do banco continua valendo por baixo.
3. **Cursor preso aos canais lidos.** Se o papel muda entre duas páginas, ou se o cursor é usado por outra conta, ele deixa de valer.
4. **`post_comment` passou a ser ação confirmada.** A primeira chamada não grava e devolve, em `confirmation.details`, o destino (demanda, título, quadro), o canal, quem lê e o texto exato; o mesmo vai resumido em `confirmation.reach`. O código de confirmação é preso a conta, sessão, demanda, canal e texto.
5. **Canal.** Novo parâmetro `channel` (`general` | `internal`); `internal: true/false` continua aceito como alias. Sem nenhum dos dois vale o Geral, e a confirmação diz isso (`channel_defaulted: true`) e que solicitantes leem. `channel` e `internal` contraditórios → `VALIDATION`.
6. **Recusas antes da confirmação**: texto em branco, demanda na lixeira, demanda invisível e canal interno para quem não participa — a pessoa só confirma o que pode acontecer.
7. **Uma intenção confirmada, um comentário.** A gravação é sempre pela função `mcp_idempotent_write` (efeito e registro na mesma transação). Com `idempotency_key`, vale a chave. Sem ela, a chave é um resumo do código de confirmação (o código em si não é gravado): repetir a chamada confirmada devolve o mesmo comentário. Duas confirmações distintas do mesmo texto, sem chave, são duas intenções — a resposta avisa.
8. **`delete_comment`**: registro que não é comentário → `VALIDATION` ("é um evento do histórico"), antes de pedir confirmação. A exclusão leva tipo e autoria na própria condição e só declara o que voltou do banco. Resposta: `comment` (ID, demanda, canal, tipo, data — sem o texto), `demand_id`, `deleted_count: 1`, `attachments_kept`. Repetir → `NOT_FOUND`, `effect: "none"`.
9. **Arquivos da mensagem** continuam na demanda (o banco só desfaz a ligação); a resposta informa quantos e aponta `delete_attachment`. A tela apaga os arquivos junto; o MCP não, porque apagar arquivo é outra ação sensível, com confirmação própria (MCP-13).
10. Contratos: campos antigos mantidos (`comments`, `comment`, `idempotency`, `deleted_id`, `effect`). Novos: `channels` e `kind` em `list_comments`; `destination`, `channel`, `audience`, `intent` em `post_comment`; `comment`, `demand_id`, `deleted_count`, `attachments_kept` em `delete_comment`. **Mudança para quem já usa `post_comment`**: agora são duas chamadas (pedido e confirmação).

## Arquivos

| Arquivo | Mudança |
|---|---|
| `src/lib/mcp/tools/comments/channels.ts` | novo: canais, audiência, papel que lê o interno, canal pedido, limpeza do texto |
| `src/lib/mcp/tools/comments/index.ts` | as três ferramentas reescritas |
| `src/lib/mcp/_shared/authorize.ts` | `post_comment`: recusas antes da confirmação e descrição de destino, audiência e texto; `delete_comment`: recusa de evento e canal no rótulo; `confirmedIntent` (identificador da intenção confirmada); `details` na confirmação |
| `src/lib/mcp/permissions.ts` | `post_comment` com alvo (demanda) e confirmação; 13 ações sensíveis |
| `src/lib/mcp/contracts.ts` | contratos das três ferramentas |
| `src/lib/mcp/tools/comments/index.test.ts` | novo: 27 testes |
| `_shared/authorize.test.ts`, `_shared/idempotency.test.ts`, `contracts.test.ts`, `permissions.test.ts`, `test-support/fake-backend.ts` | ajustados à publicação confirmada |
| `e2e/mcp/comentarios.ts`, `e2e/mcp/fixtures/comentarios-apoio.sql` | roteiro e apoio do banco local (regras copiadas do SoMA+ e um registro de gravações, só de teste) |
| `e2e/mcp/idempotencia.ts`, `permissoes.ts`, `paginacao.ts` | roteiros anteriores ajustados: confirmação na publicação; função protegida no banco da matriz; massa de paginação no canal que a conta de teste lê |
| `docs/mcp/MCP-30-log-local.txt`, `MCP-16-cobertura-de-esquemas.md`, `src/lib/mcp/AGENTS.md`, `roadmap.md` | evidência e registro |
| `supabase/functions/mcp/index.ts`, manifesto | gerados pelo build |

## Migrações e reversão

Nenhuma migração. Reversão: reverter o commit e refazer o build. Para suspender sem publicar: `SOMA_MCP_SUSPENDED_TOOLS=list_comments,post_comment,delete_comment`.

## Testes executados

| Teste | Resultado |
|---|---|
| `tools/comments/index.test.ts` | 27/27 |
| Projeto inteiro (`vitest run`) | 1.428/1.428 |
| Banco local isolado (`e2e/mcp/comentarios.ts`) | 74 conferências, 0 falhas, em 9 rodadas |
| MCP-17 (paginação) / MCP-18 (repetição) | 103/0 · 62/0 |
| MCP-20 (matriz de permissões) | 812/0 (14 conferências novas: confirmação da publicação) |
| MCP-27 (`transicoes.ts`) / MCP-29 (`subtarefas.ts`) | 41/0 · 46/0 |
| Suíte da revisão | 11/13 (E03 e E04 seguem nas issues 32 e 41) |
| Trava (`restricoes-p0.test.mjs`) | 13/13 |
| Inventários de esquema e de saída | sem divergências; 101 ferramentas |
| Checagem de tipos, build e manifesto | sem erros; 101 ferramentas |

## Matriz de canais por papel (banco local, conversa com 31 registros no Geral e 30 no Interno)

| Papel no quadro | Sem canal | `general` | `internal` |
|---|---|---|---|
| Administrador | 61 (total 61) | 31 | 30 |
| Coordenador | 61 (total 61) | 31 | 30 |
| Agente | 61 (total 61) | 31 | 30 |
| Solicitante (demanda que pediu) | 31 (total 31), nada do interno | 31 | `PERMISSION_DENIED`, sem contagem |
| Pessoa da equipe fora do quadro | `NOT_FOUND` | `NOT_FOUND` | `NOT_FOUND` |
| Outra equipe | `NOT_FOUND` | `NOT_FOUND` | `NOT_FOUND` |

Em todas as células o MCP devolveu os mesmos registros, na mesma ordem, que a API de dados na mesma sessão.

## Critérios de aceite

| Critério | Resultado |
|---|---|
| Solicitante sem acesso ao canal interno não vê conteúdo nem contagens privadas | atendido em ambiente isolado: nenhuma linha interna, `total_count` só do Geral (inclusive em `kind: "events"`), pedido do interno recusado sem leitura, cursor de outra conta recusado |
| A ordem cronológica permanece correta entre páginas | atendido em ambiente isolado: 6 combinações de papel, canal, tipo e tamanho de página (inclusive páginas menores que um grupo de mesmo horário) e uma mensagem publicada entre duas páginas |
| Uma intenção confirmada cria um comentário | atendido em ambiente isolado: tipo comentário, canal pedido, autoria da conta, na demanda mostrada na confirmação |
| Repeti-la não duplica a mensagem | atendido em ambiente isolado: 1 repetição + 8 simultâneas e 8 primeiras simultâneas → 1 comentário, 1 gravação; com chave, também depois de uma nova confirmação |
| A exclusão de comentário não altera eventos de outro tipo | atendido em ambiente isolado: eventos recusados antes da confirmação; depois das exclusões os eventos seguem idênticos e nenhuma gravação tocou um evento |
| Evidência: matriz de canais por papel e testes de publicação repetida e remoção | `docs/mcp/MCP-30-log-local.txt`, seções A a D |
| Servidor publicado | **não exercitado** |

## Pendências e decisões

- **A confirmação depende da chave privada `SOMA_MCP_CONFIRMATION_SECRET`, que não está entre os segredos do projeto** (lista conferida em 29/12/2026, só pelos nomes). Sem ela, depois de publicado, `post_comment` responde `UNSUPPORTED` — como já acontece com as outras 12 ações sensíveis desde a MCP-20. Configurar a chave é pré-requisito para publicar esta issue. Responsável: a definir.
- Servidor publicado: repetir a matriz e o ciclo publicar/repetir/excluir com contas de teste depois de uma publicação autorizada.
- Padrão de `list_comments` continua trazendo comentários e eventos (marcados). Tornar "só comentários" o padrão mudaria o que os clientes atuais recebem. Para decisão.
- Canal padrão continua Geral, declarado na confirmação. Tornar `channel` obrigatório quebraria as chamadas atuais. Para decisão.
- A tela esconde o canal Geral quando todos os participantes da demanda são internos e o último ajuste veio de aprovação interna; essa regra só existe na tela. O MCP mostra a audiência, mas não impede a publicação no Geral nesse caso. Para decisão.
- A tela avisa os participantes a cada mensagem; pelo MCP só sai o aviso de menção (`@`), que é do banco. Para decisão.
- Excluir pela tela apaga os arquivos da mensagem; pelo MCP eles ficam na demanda (decisão 9).
- Quem deixa de participar do canal interno não alcança mais, pelo MCP, o comentário interno que escreveu (o banco não o deixa ler).
