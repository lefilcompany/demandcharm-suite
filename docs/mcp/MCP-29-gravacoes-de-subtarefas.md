# MCP-29 — Gravações de subtarefas padronizadas

Ferramentas: `create_subtask`, `toggle_subtask`, `update_subtask`, `delete_subtask`. Dependências conferidas: MCP-08 (efeito confirmado / já aplicado / nenhum), MCP-18 (repetição sem duplicidade, `create_subtask` já em `mcp_idempotent_write`), MCP-20 (papel por operação; exclusão com confirmação em duas chamadas).
Data: 29/12/2026. Validação só em banco local isolado, com dados fictícios. Sem migração. Nada foi instalado nem publicado.

## O que foi encontrado (referência × código atual)

| Ferramenta | Situação antes desta issue | Demonstração |
|---|---|---|
| `create_subtask` | **repetição com a mesma chave já mantinha um item** (MCP-18) | seção A do log; teste |
| `create_subtask` | título só com espaços era aceito e gravado; espaços nas pontas iam para o banco | linha "antes" da seção A |
| `create_subtask` | não informava posição: todo item novo ficava na posição 0 (a tela grava "último + 1") | linha "antes" da seção A |
| `create_subtask` | sem chave, não lia a demanda: demanda na lixeira recebia item | teste |
| `toggle_subtask` | gravava sempre: o mesmo estado duas vezes gerava duas gravações (nova data de alteração e novo aviso às telas abertas) | linha "antes" da seção B |
| `update_subtask` | gravava sempre, sem limpar o título; título só com espaços era aceito | teste |
| `update_subtask`, `delete_subtask` | **o papel já era conferido antes do handler** (MCP-20) e a exclusão já pedia confirmação presa ao item | seções C e D; matriz MCP-20 |
| `delete_subtask` | **repetir já respondia "não encontrado"** (MCP-08), mas a resposta só trazia o ID pedido, sem o item nem a demanda | — |

Conferido no banco do SoMA+ (somente leitura do catálogo): `demand_subtasks` não tem regra de título nem de posição (padrão 0), tem gatilho que troca a data de alteração em toda gravação, e a regra de acesso é "integrante da equipe que enxerga a demanda". Não existe tabela de histórico de subtarefas: nesta issue, **evento = gravação na tabela** (o que troca a data de alteração e é transmitido às telas abertas). A tabela está vazia hoje.

## Decisões

1. **Título**: espaços das pontas são removidos antes de gravar; se sobrar vazio → `VALIDATION`, antes de qualquer leitura. Espaços internos ficam como vieram.
2. **Demanda pai** lida com as regras de acesso da conta em toda criação: invisível ou inexistente → mesma recusa; na lixeira → `VALIDATION`. A equipe da chave vem da demanda, nunca da entrada.
3. **Posição inicial**: depois do último item da demanda (0 na lista vazia), como a tela. Se a leitura da posição falhar, nada é criado. A posição não é parâmetro de entrada.
4. **Chave de repetição** calculada sobre o título já limpo: `" Item "` e `"Item"` são a mesma intenção.
5. **`toggle_subtask` é estado desejado, não inversão.** Estado já aplicado → `already_applied`, sem gravar. A gravação só parte do estado contrário, então de várias chamadas iguais simultâneas uma grava. O nome da ferramenta foi mantido.
6. **`update_subtask`** grava só o título; mesmo título → `already_applied`, sem gravar; a resposta é conferida com o ID pedido.
7. **`delete_subtask`** só declara exclusão com a linha devolvida pela própria exclusão; a resposta traz `subtask` (o item como estava), `demand_id` e `deleted_count: 1`. Repetir → `NOT_FOUND`, `effect: "none"`.
8. Contratos: campos antigos mantidos (`subtask`, `idempotency`, `deleted_id`, `effect`); novos em `delete_subtask`: `subtask`, `demand_id`, `deleted_count`. Papéis e confirmação não mudaram.

## Arquivos

| Arquivo | Mudança |
|---|---|
| `src/lib/mcp/tools/subtasks/index.ts` | as quatro gravações reescritas; `list_subtasks` intacta |
| `src/lib/mcp/contracts.ts` | contrato de `delete_subtask` |
| `src/lib/mcp/tools/subtasks/index.test.ts` | novo: 27 testes |
| `e2e/mcp/subtarefas.ts`, `e2e/mcp/fixtures/subtarefas-apoio.sql` | roteiro e apoio do banco local (regras copiadas do SoMA+ e um registro de gravações, só de teste) |
| `docs/mcp/MCP-29-log-local.txt`, `MCP-16-cobertura-de-esquemas.md`, `src/lib/mcp/AGENTS.md`, `roadmap.md` | evidência e registro |
| `supabase/functions/mcp/index.ts`, manifesto | gerados pelo build |

## Migrações e reversão

Nenhuma migração. Reversão: reverter o commit e refazer o build. Para suspender sem publicar: `SOMA_MCP_SUSPENDED_TOOLS=create_subtask,toggle_subtask,update_subtask,delete_subtask`.

## Testes executados

| Teste | Resultado |
|---|---|
| `tools/subtasks/index.test.ts` | 27/27 |
| Projeto inteiro (`vitest run`) | 1.401/1.401 |
| Banco local isolado (`e2e/mcp/subtarefas.ts`) | 46 conferências, 0 falhas, em 6 rodadas |
| MCP-17 (paginação) / MCP-18 (repetição) | 103/0 · 61/0 |
| MCP-20 (matriz de permissões) | 798/0 |
| MCP-27 (`transicoes.ts`) | 41/0 |
| Suíte da revisão | 11/13 (E03 e E04 seguem nas issues 32 e 41) |
| Trava (`restricoes-p0.test.mjs`) | 13/13 |
| Inventários de esquema e de saída | sem divergências; 101 ferramentas |
| Checagem de tipos, build e manifesto | sem erros; 101 ferramentas |

## Critérios de aceite

| Critério | Resultado |
|---|---|
| Repetir uma criação com a mesma chave mantém um item | atendido em ambiente isolado: 2 repetições + 8 simultâneas e 8 primeiras chamadas simultâneas → 1 item, 1 gravação |
| Aplicar o mesmo estado duas vezes não duplica evento | atendido em ambiente isolado: 3 repetições sem gravação e mesma data de alteração; 12 simultâneas → 1 gravação |
| Título em branco é recusado | atendido em ambiente isolado: vazio, só espaços e só tabulação/quebra de linha, na criação e na edição |
| Editar e excluir respeitam o papel | atendido em ambiente isolado: fora do quadro, solicitante em demanda que não pediu e outra equipe recebem a mesma recusa, sem pedido de confirmação e sem gravação |
| A remoção informa apenas o item afetado e a repetição não declara outra exclusão | atendido em ambiente isolado: resposta com o item e a demanda; os demais itens idênticos; repetição e 6 simultâneas → 1 exclusão |
| Evidência: ciclo completo e contagem de itens e eventos | `docs/mcp/MCP-29-log-local.txt`, seção E: 9 chamadas, 5 gravações |
| Servidor publicado | **não exercitado** |

## Pendências e decisões

- Servidor publicado: repetir o ciclo completo com contas de teste depois de uma publicação autorizada.
- Criações simultâneas **sem chave** na mesma demanda podem ficar com a mesma posição (a lista continua estável, com desempate pelo ID). Posição única exigiria uma regra no banco. Para decisão.
- A tela valida o título no navegador (não vazio, até 200 caracteres); o banco não tem regra. Uma regra no banco valeria para todos os caminhos. Para decisão.
- O MCP aceita título de até 500 caracteres e a tela, até 200. O limite do MCP foi mantido para não mudar o contrato em uso. Para decisão.
- Uma repetição com chave feita depois que a demanda foi para a lixeira responde a recusa da lixeira, não o primeiro resultado; nada é gravado nos dois casos.
