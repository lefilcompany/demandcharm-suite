# MCP-17 — Paginação estável e respostas compactas

Data: 28/12/2026 · Dependências conferidas: MCP-15 (cliente preso ao esquema) e MCP-16 (contrato de saída) — as duas estão no código e os testes delas continuam passando.

## 1. Revisão de referência × código atual

| Ponto da revisão | Situação antes desta issue | Agora |
|---|---|---|
| `count` é o tamanho da página | Confirmado: `okList` devolvia `count = linhas.length` em 22 listas | `count` continua (compatibilidade) e passa a vir com `returned_count`, `limit`, `has_more`, `next_cursor` |
| Não há cursor para continuar | Confirmado: nenhuma lista aceitava continuação; `zPagination` (limit/offset) existia e não era usado | 21 listas aceitam `cursor` |
| Total | Só as listas de prazo tinham `total_count` (MCP-06) | `total_count` só com `include_total: true`, na primeira página, quando o banco devolve a contagem |
| Ordem | 4 listas sem ordem definida; das demais, só `list_board_members` desempatava pelo ID | Todas ordenam por campo de negócio + ID |
| Listas sem limite | 13 listas liam tudo (o banco cortava em 1.000 sem avisar) | Página padrão de 200, com `has_more` |
| Projeção | `select *` em 9 listas | `view: "summary"` em 9 listas |

Já resolvido antes e mantido: `total_count` das listas de prazo confere com o resumo (MCP-06/07).

## 2. Contrato (`_shared/pagination.ts`)

Entrada: `limit` (1–200; 500 em `list_time_entries`, 100 em `search_demands`), `cursor`, `include_total`, `view` (`summary` | `full`).

Saída (família "página" em `contracts.ts`, `PAGE_SHAPE`):

```json
{ "<chave>": [...], "count": 50, "returned_count": 50, "limit": 50, "has_more": true, "next_cursor": "…", "total_count": 1125 }
```

- A continuação é por posição (valor do campo de ordenação + ID da última linha), não por número de linha. Lê-se uma linha a mais para saber se existe próxima página.
- Nulos sempre no fim; texto do filtro sempre entre aspas.
- O cursor guarda só a posição e uma impressão digital de ferramenta, conta, ordenação e filtros. Não é segredo nem autorização: cada página é lida de novo com as políticas da conta.
- Cursor inválido ou de outra consulta: erro de negócio `VALIDATION`, `retryable: false`, sem leitura.
- `limit`, `view` e `include_total` não entram na impressão digital (não mudam o conjunto).
- Nas listas de prazo a data de referência, o fuso e a janela entram na impressão digital: virou o dia, a leitura recomeça.

## 3. Inventário das listas

| Ferramenta | Ordem | Padrão | Resumida | Detalhe sob demanda |
|---|---|---|---|---|
| list_demands | created_at ↓, id | 50 | sim | get_demand |
| search_demands | created_at ↓, id (antes: sem ordem) | 25 | sim | get_demand |
| list_demand_requests | created_at ↓, id | 50 | sim | get_demand_request |
| list_notifications | created_at ↓ (nulos no fim), id | 50 | sim | — |
| list_comments | created_at ↓, id; cada página em ordem cronológica | 50 | sim | — |
| list_time_entries | started_at ↓, id | 100 | não: linha já tem 7 campos curtos | — |
| list_templates | name ↑, id | 200 | sim | get_template |
| list_recurring_demands | title ↑, id | 200 | sim | get_recurring_demand |
| list_projects | name ↑, id | 200 | sim | get_project |
| list_clients | name ↑, id | 50 | sim — padrão (acrescentada em 29/12/2026) | — |
| list_services | name ↑, id | 200 | sim — **padrão desde a MCP-24** | get_service |
| list_notes | updated_at ↓, id | 200 | não: já vinha sem o conteúdo | get_note |
| list_attachments | created_at ↓, id | 200 | não: só metadados | get_attachment_url |
| list_subtasks | sort_order ↑, id | 200 | não: linha curta | — |
| list_boards | created_at ↑, id | 200 | não: projeção operacional da MCP-03 | get_board |
| list_board_members | joined_at ↑, id | 200 | não: perfil público da MCP-05 | — |
| list_board_services | created_at ↑, id (antes: sem ordem) | 200 | não: linha curta | get_service |
| list_team_members | joined_at ↑, id (antes: sem ordem) | 200 | não: linha curta | — |
| list_team_positions | name ↑, id (antes: sem ordem) | 200 | não: linha curta | — |
| list_demand_share_tokens | created_at ↑, id | 200 | não: só metadados (MCP-12) | — |
| overdue_demands | due_on ↑, id | 50 | não: projeção própria da MCP-06 | get_demand |
| due_soon_demands | due_on ↑, id | 50 | não: projeção própria da MCP-06 | get_demand |

Exceções (sem cursor), justificadas:

| Ferramenta | Motivo |
|---|---|
| list_my_teams | Conjunto fechado: equipes da própria conta |
| list_board_statuses | Etapas de um quadro (dezenas); o filtro por papel é aplicado depois da leitura, então uma página do banco não corresponde a uma página da resposta |
| risk_of_delay | Rota suspensa (trava); a paginação entra na issue que a corrige |
| get_operational_snapshot | Resumo, não lista; o corte dos 20 responsáveis é informado (MCP-07) |
| tools/list | Paginação do protocolo; não usa este contrato |

Tamanho real das listas antes sem limite (contagem máxima por equipe, quadro ou demanda no banco, em 28/12/2026): serviços 180, serviços por quadro 84, recorrências 53, quadros 42, membros de equipe 26, projetos 25, anexos 23, membros de quadro 18, notas 4, motores 4. Nenhuma passa de 200, então ninguém perde linhas com o novo padrão.

## 4. Decisões

1. Projeção padrão continua `full` nesta transição (`DEFAULT_VIEW`): quem já lê `description` não quebra. A troca para `summary` é uma linha e fica como decisão do Kelven.
2. `count` foi mantido igual a `returned_count`. Um cliente antigo que não envia cursor recebe a primeira página como antes, mais um aviso em `warnings` quando há mais itens.
3. `total_count` só na primeira página: na continuação a contagem do banco cobriria apenas o restante. Nas listas de prazo o total vem em toda página (contagem à parte), porque já era contrato da MCP-06.
4. `partial` continua falso em uma página: a página pedida veio inteira; `has_more` diz que existe mais.
5. `list_team_members` e `list_board_services` passaram a devolver `id` (necessário para o desempate). É um campo a mais.
6. O filtro `priority` de `list_demands` nunca casava (comparava `high` com o valor em português do banco). Corrigido com `PRIORITY_DB`, porque o filtro entra no cursor.
7. O texto de `search_demands` passou a ir entre aspas no filtro: vírgula e parênteses na busca quebravam a consulta.
8. `zPagination` (limit/offset) foi removido de `zod-common.ts`; não tinha uso.

## 5. Arquivos

Novos: `src/lib/mcp/_shared/pagination.ts`, `_shared/pagination.test.ts`, `e2e/mcp/paginacao.ts`, `e2e/mcp/paginacao-ambiente.sh`, `e2e/mcp/fixtures/paginacao-esquema.sql`, `e2e/mcp/fixtures/paginacao-apoio.sql`, este documento e `MCP-17-log-paginacao.txt`.

Alterados: `contracts.ts`, `_shared/zod-common.ts`, `protocol.test.ts`, `tools/{analytics,attachments,boards,comments,demands,notes,notifications,projects,recurring,requests,services,sharing,subtasks,teams,templates,time}/index.ts`, `tools/analytics/deadlines.ts`, `tools/boards/{index,members}.test.ts` (o banco falso ganhou `limit` e `or`; as asserções não mudaram), `e2e/mcp/contrato-saida.mjs` (reconhece `page.close`), `src/lib/mcp/AGENTS.md`, `roadmap.md`. Gerados pelo build: `supabase/functions/mcp/index.ts` e o manifesto.

## 6. Migrações e reversão

Nenhuma migração. Nada foi gravado no banco do SoMA+; a única leitura nele foi de contagens e de nomes de coluna.

Reversão: `git revert` do commit desta issue. Por rota, sem publicar: `SOMA_MCP_SUSPENDED_TOOLS` (MCP-14). Depois de uma reversão, um cliente que ainda envie `cursor` recebe erro de protocolo (o esquema de entrada antigo não tem esse argumento) e precisa recomeçar sem cursor.

## 7. Testes

Ambiente isolado: PostgreSQL 16 + PostgREST 16.4 locais (`e2e/mcp/paginacao-ambiente.sh`), só com a estrutura das 20 tabelas lidas e dados fictícios; os handlers das fontes rodam com contrato de saída e trava aplicados. A regra de atraso não é exercitada ali (substituto local de `board_demand_facts`); só a continuação.

| Comando | Resultado |
|---|---|
| `bun e2e/mcp/paginacao.ts` (banco local) | 103 conferências, 0 falhas — `MCP-17-log-paginacao.txt` |
| `bunx vitest run src/lib/mcp` | 309 testes, 0 falhas (41 novos: `pagination.test.ts` 37, `protocol.test.ts` 4) |
| `node e2e/mcp/contrato-esquema.mjs --live` | 115 projeções, 67 distintas aceitas no banco, 0 recusadas |
| `node e2e/mcp/contrato-saida.mjs` | 101 ferramentas, sem divergências |
| `node --test e2e/mcp/testes-mcp-soma.mjs` | 10 de 13 (E03, E04 e E06 seguem rastreados para as issues 32, 41 e 26) |
| `node --test e2e/mcp/restricoes-p0.test.mjs` | 14 de 14 |
| typecheck e build | sem erros |

### Contagem de IDs por página (trechos do registro)

| Lista | Massa | limit | Páginas | IDs lidos / distintos / referência |
|---|---|---|---|---|
| list_demands | 1.125 ativas, 40 horários distintos | padrão (50) | 23 [50…50,25] | 1125 / 1125 / 1125 |
| list_demands | idem | 45 | 25 [45…45] — final exata | 1125 / 1125 / 1125 |
| list_demands | idem | 7 | 161 | 1125 / 1125 / 1125 |
| list_demands | 1.250 com arquivadas | 50 | 25 [50…50] — final exata | 1250 / 1250 / 1250 |
| list_demands | idem | 200 | 7 [200×6, 50] | 1250 / 1250 / 1250 |
| search_demands | 1.425 resultados | 100 | 15 | 1425 / 1425 / 1425 |
| list_time_entries | 620 | 500 | 2 [500,120] | 620 / 620 / 620 |
| list_notifications | 330, 30 sem data | 7 | 48 | 330 / 330 / 330 |
| overdue_demands (equipe, 3 quadros) | 450 pela regra, 430 visíveis | 37 | 13 | 430 / 430 / 430 · total_count 450 em todas |
| due_soon_demands (equipe) | 260 | 200 | 2 [200,60] | 260 / 260 / 260 |

No vitest, sem banco: 1.003 linhas com empates, nulos e textos com vírgula, aspas e barra, em ordem crescente e decrescente, com limit 1, 7, 50 e 200; e 1.000 linhas em 5 páginas cheias de 200.

Mudança no meio da leitura (depois da 3ª página de 100): 5 criadas no topo, 4 criadas no trecho não lido, 2 já lidas apagadas, 3 não lidas apagadas → nenhuma repetida; as 1.247 que existiram do começo ao fim apareceram uma vez.

### Bytes (primeira página, tamanho padrão, massa fictícia)

| Lista | Linhas | Antes | Agora completa | Agora resumida |
|---|---|---|---|---|
| list_demands | 50 | 53.004 | 53.212 | 16.862 (−68%) |
| search_demands | 25 | 26.672 | 26.868 | 8.693 (−67%) |
| list_demand_requests | 50 | 55.107 | 55.314 | 15.064 (−73%) |
| list_notifications | 50 | 28.399 | 28.597 | 7.997 (−72%) |
| list_templates | 130 | 99.216 | 99.285 | 23.495 (−76%) |
| list_recurring_demands | 130 | 115.119 | 115.188 | 26.008 (−77%) |
| list_projects | 130 | 87.515 | 87.584 | 21.414 (−76%) |
| list_services | 180 | 138.450 | 138.519 | 33.939 (−75%) |
| list_comments | 50 | 21.871 | 22.070 | 10.434 (−52%) |

"Antes" é a mesma resposta sem os quatro campos novos (a forma da revisão anterior). Os tamanhos dependem do texto fictício; a proporção é o que importa.

### Cliente antigo

`list_demands { board_id }`: as mesmas 50 linhas do topo, com os 18 campos de antes, `demands` e `count`, mais o aviso de continuação. Pelo cliente padrão do protocolo, a resposta passa na conferência do esquema publicado; cursor recusado sai como erro de negócio, não -32602.

## 8. Critérios de aceite

| Critério | Resultado |
|---|---|
| Massa fixa com empates, página final exata e mais de mil itens, sem perda ou duplicação | Atendido no banco local e no vitest |
| Filtros incompatíveis invalidam o cursor | Atendido (10 recusas e 3 aceites no banco local; 7 testes) |
| Cada lista extensa tem projeção resumida e detalhe sob demanda | Atendido para 9 listas; 12 já eram compactas (registradas no inventário) |
| O inventário registra exceções justificadas | Atendido (§3) |
| A paginação de tools/list permanece independente | Atendido com o cliente e o servidor padrão do protocolo em memória; **não exercitado no servidor publicado** |

## 9. Pendências

- Servidor publicado: republicar e repetir um percurso com OAuth de teste, inclusive `tools/list` — não exercitado.
- Banco real com sessão: o percurso rodou no banco local; no banco do SoMA+ só as projeções foram conferidas (sem sessão, sem linhas). Falta repetir com contas de teste e as políticas por linha.
- Ordenação de texto: o banco local usa outra regra de ordenação alfabética que o do SoMA+. A continuação usa a mesma regra da ordenação em cada banco, mas a sequência de nomes acentuados no banco real não foi comparada.
- Decisão do Kelven: trocar a projeção padrão para `summary`.

## Atualização da MCP-25 (29/12/2026)

`list_demands` e `search_demands` ganharam os filtros `assignee_id`/`assignee_role` (e, na busca, `status_id` e `priority`), todos na impressão digital do cursor. A linha completa passou a ter `responsible_id` além dos 18 campos; a resumida tem 12 (`responsible_id` e `is_overdue` incluídos). A busca deixou de tratar `%`, `_` e `*` como curingas. Detalhes em `MCP-25-listas-e-busca-de-demandas.md`.
