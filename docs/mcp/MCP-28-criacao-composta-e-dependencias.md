# MCP-28 — Criação composta e dependências válidas

Ferramentas: `add_dependency`, `create_demand_with_subdemands`. Dependências conferidas: MCP-09 (criação em transação), MCP-18 (repetição sem duplicidade, `mcp_idempotent_write` instalada), MCP-20 (papel por operação).
Data: 29/12/2026. Validação só em banco local isolado, com dados fictícios. Sem migração. Nada foi instalado nem publicado.

## Convenção de índices (pai e filhos)

- A demanda principal (`parent`) **não tem índice** e não entra em `dependencies`; ela é a origem da árvore.
- As subdemandas são numeradas **a partir de 1**, na ordem em que aparecem em `subdemands`: a primeira é 1, a última é N.
- Cada dependência `{ demand_index, depends_on_index }` diz "a subdemanda `demand_index` depende da subdemanda `depends_on_index`". `0` não é índice.
- É a convenção da função do aplicativo (`create_demand_with_subdemands`), que não foi alterada. Está na descrição da ferramenta, nos dois campos do esquema de entrada e em `tools/demands/tree.ts` (`INDEX_CONVENTION`).
- A resposta devolve `id_map`: `parent.id`, `subdemands[{ index, id, title }]` e `dependencies[{ demand_index, depends_on_index, demand_id, depends_on_demand_id }]`. `result` (`parent_id`, `subdemand_ids`) continua igual.

## O que foi encontrado (referência × código atual)

| Ferramenta | Situação antes desta issue | Demonstração |
|---|---|---|
| `create_demand_with_subdemands` | **já usava a função do aplicativo em uma transação só**, com a origem AEIOU e a chave gravadas juntas (MCP-18) | seção A e linha "antes" da seção B do log |
| `create_demand_with_subdemands` | o esquema aceitava índice 0; índice fora do intervalo só era recusado pelo banco, com texto técnico em inglês | testes |
| `create_demand_with_subdemands` | um ciclo entre subdemandas era aceito: o conjunto nascia com subdemandas que nunca poderiam entrar em Fazendo | linha "antes" da seção B |
| `create_demand_with_subdemands` | a função roda com privilégio próprio: um serviço de outra equipe informado por ID seria gravado na demanda | teste e seção B |
| `create_demand_with_subdemands` | a resposta não dizia qual ID correspondia a qual posição do pedido | — |
| `add_dependency` | inserção direta, sem ler nenhuma das duas demandas: aceitava ciclo e aceitava depender de uma demanda de outra equipe, só pelo ID (a regra do banco só olha a demanda dependente) | duas linhas "antes" da seção C |
| `add_dependency` | repetir a mesma dependência devolvia erro do banco (par repetido) | testes |

Conferido no banco do SoMA+ (somente leitura do catálogo): `demand_dependencies` recusa autorreferência e par repetido, não tem gatilho de ciclo e a regra de acesso só confere `demand_id`; há 4 dependências, nenhuma entre quadros, nenhuma mútua, nenhuma subdemanda de subdemanda. A função composta do banco local tem o mesmo texto da do SoMA+ (md5 igual).

## Decisões

1. **Pedido composto conferido antes de qualquer leitura ou gravação** (`checkPlan`): índice fora de 1..N, autorreferência, par repetido, ciclo e dependência sem subdemandas → `VALIDATION`, com a posição (`dependencies[i]`) e "Nada foi criado.". O esquema de entrada passou de mínimo 0 para mínimo 1 (0 nunca funcionou).
2. **Serviço precisa ser visível para a conta** antes de entrar no conjunto (principal ou subdemanda) → `VALIDATION`. Não foi acrescentada a exigência de o serviço estar ligado ao quadro (`create_demand` também não exige).
3. **Gravação segue pela função existente**, uma chamada, com ou sem chave (`mcp_idempotent_write` quando há chave ou origem AEIOU). Nada mudou no banco.
4. **`add_dependency` lê as duas pontas com as regras de acesso da conta.** Qualquer ponta ausente ou invisível → `NOT_FOUND` com o mesmo texto (outra equipe, quadro sem participação e ID inexistente respondem igual). Recusas sem gravar: a si mesma, quadros diferentes, lixeira, subdemanda dependendo da própria principal e ciclo (direto ou por cadeia).
5. **Repetição estável**: a mesma dependência devolve a ligação existente (mesmo ID e data), `effect: "already_applied"`, `already_linked: true`. A recusa de par repetido em chamadas simultâneas também vira "já aplicado".
6. **Ciclo em chamadas simultâneas**: a conferência é repetida depois da gravação; se outra chamada criou o caminho contrário no intervalo, a própria ligação é desfeita e a resposta é `CONFLICT`. É seguro (nunca fica ciclo), mas quando as duas chegam juntas as duas podem ser recusadas (ver "Para decisão").
7. Uma demanda pode ter mais de uma dependência pelo MCP; a tela mantém uma por demanda (troca a anterior). Mantido como estava.
8. Contratos: campos antigos mantidos (`dependency`, `result`, `idempotency`); novos: `effect` e `already_linked` em `add_dependency`, `id_map` em `create_demand_with_subdemands`.

## Arquivos

| Arquivo | Mudança |
|---|---|
| `src/lib/mcp/tools/demands/tree.ts` | novo: convenção de índices, `checkPlan`, `idMap`, `dependencyPath`, recusas de dependência |
| `src/lib/mcp/tools/demands/index.ts` | `add_dependency` reescrita; `create_demand_with_subdemands` com conferência do pedido, serviços e `id_map` |
| `src/lib/mcp/contracts.ts` | contratos das duas ferramentas |
| `src/lib/mcp/tools/demands/tree.test.ts` | novo: 34 testes |
| `src/lib/mcp/_shared/authorize.test.ts`, `contracts.test.ts` | banco fictício passou a responder à leitura das duas pontas |
| `e2e/mcp/arvore.ts`, `e2e/mcp/fixtures/arvore-apoio.sql` | roteiro e apoio do banco local (regras copiadas do SoMA+ e uma falha sintética, só de teste) |
| `e2e/mcp/idempotencia.ts` | o "conteúdo alterado" da criação composta era um pedido inválido (dependência 2→1 com uma subdemanda); passou a ser um pedido válido diferente — a asserção (CONFLICT) é a mesma |
| `docs/mcp/MCP-28-log-local.txt`, `MCP-16-cobertura-de-esquemas.md`, `src/lib/mcp/AGENTS.md`, `roadmap.md` | evidência e registro |
| `supabase/functions/mcp/index.ts`, manifesto | gerados pelo build |

## Migrações e reversão

Nenhuma migração. Reversão: reverter o commit e refazer o build. Para suspender sem publicar: `SOMA_MCP_SUSPENDED_TOOLS=add_dependency,create_demand_with_subdemands`.

## Testes executados

| Teste | Resultado |
|---|---|
| `tools/demands/tree.test.ts` | 34/34 |
| Projeto inteiro (`vitest run`) | 1.374/1.374 |
| Banco local isolado (`e2e/mcp/arvore.ts`) | 49 conferências, 0 falhas, em 9 rodadas |
| MCP-18 (`idempotencia.ts`) | 61/0 |
| MCP-20 (matriz de permissões) | 798/0 |
| MCP-26 (`historico.ts`) / MCP-27 (`transicoes.ts`) | 40/0 · 41/0 |
| Suíte da revisão | 11/13 (E03 e E04 seguem nas issues 32 e 41) |
| Trava (`restricoes-p0.test.mjs`) | 13/13 |
| Inventários de esquema e de saída | sem divergências; 101 ferramentas |
| Checagem de tipos, build e manifesto | sem erros; 101 ferramentas |

## Critérios de aceite

| Critério | Resultado |
|---|---|
| Pai, dois filhos e uma dependência produzem o conjunto esperado uma única vez, com a origem AEIOU | atendido em ambiente isolado: 3 demandas + 1 dependência, origem igual nas três; 1 repetição + 6 simultâneas e 8 primeiras chamadas simultâneas não criam nada a mais |
| Índice fora do intervalo, ciclo ou vínculo sem permissão não deixa registros parciais | atendido em ambiente isolado: 14 pedidos inválidos (incluída uma falha no meio da transação), contagem de demandas, dependências e chaves idêntica antes e depois |
| Repetir a mesma dependência tem retorno estável | atendido em ambiente isolado: mesma ligação (ID e data) em 3 repetições e em 8 chamadas simultâneas |
| Evidência: mapa dos IDs fictícios e reversão integral | `docs/mcp/MCP-28-log-local.txt`, seções A e B |
| Servidor publicado | **não exercitado** |

## Pendências e decisões

- Servidor publicado: repetir criação composta, pedido inválido e dependências com contas de teste depois de uma publicação autorizada.
- Para decisão: função de banco com fila por quadro para `add_dependency` — hoje, em duas dependências opostas simultâneas, nenhuma fica com ciclo, mas em 114 de 120 rodadas medidas as duas foram recusadas e precisam ser repetidas.
- Para decisão: a tela grava dependências direto na tabela e continua aceitando ciclo e demanda de outra equipe pelo ID; fechar isso no banco (gatilho) valeria para todos os caminhos.
- Para decisão: exigir que o serviço esteja ligado ao quadro nas criações (`create_demand` e composta).
