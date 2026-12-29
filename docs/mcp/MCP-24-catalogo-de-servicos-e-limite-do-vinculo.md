# MCP-24 — Catálogo de serviços e limite do vínculo

29/12/2026. Só a MCP-24. Nenhuma migração, nenhuma configuração externa, nenhuma publicação; o banco do SoMA+ só foi lido (catálogo: colunas, restrições, políticas e gatilhos de `services` e `board_services`, a função `can_create_demand_with_service` e contagens sem dados pessoais).

## Dependências e comparação com a referência

| Ponto | Referência `1c864ae2` | Código antes desta issue (`afb142fb`) | Situação |
|---|---|---|---|
| Paginação de `list_services` (MCP-17) | sem página | cursor, `limit`, `has_more` | Já resolvido (roteiro da MCP-17 repetido: 103 conferências, 0 falhas) |
| Filtro de pasta | `IS` com um ID — o banco recusa (PGRST100) | igualdade de ID (corrigido na MCP-15) | Já resolvido; demonstrado em `tools/services/index.test.ts` e no log, seção 2 |
| Projeção | todas as colunas | todas por padrão; resumida só com `view: "summary"` | **Faltava** — o retorno padrão seguia grande |
| Escopo declarado | — | — | **Faltava** — a resposta não dizia se era tudo, raiz ou pasta |
| Vínculo | incluir-ou-atualizar com limite nulo quando omitido | igual | **Faltava** |
| Papel por operação (MCP-20) | — | administrador ou coordenador do quadro, gestão da equipe | Mantido |

### Achado: como o limite se perde

Lido no catálogo: `board_services.monthly_limit` é **obrigatório, com padrão 0**, e **0 significa "sem limite"** (tela e função `can_create_demand_with_service`). Hoje há 181 vínculos, 180 com 0.

- A gravação antiga, sem o campo, enviava limite nulo: o banco recusa (23502). Ou seja, reassociar sem `monthly_limit` **falhava**.
- Qualquer valor "vazio" que o banco aceite é 0 — e incluir-ou-atualizar com 0 apaga o limite existente sem aviso (log, seção 4, comparação).

Segundo ponto lido: quando um quadro tem ao menos um serviço vinculado, só serviços vinculados podem ser usados em novas demandas dele. O primeiro vínculo, portanto, restringe o quadro; a resposta agora avisa.

## O que mudou

| Ferramenta | Agora |
|---|---|
| `list_services` | Resumida por padrão: `id, name, parent_id, is_folder, is_active, estimated_hours, price_cents, sort_order`, pedidos assim ao banco. `view: "full"` traz todas as colunas. A resposta declara `view` e `scope` (`all`, `root`, `children`). |
| `attach_service_to_board` | Inserção pura ou alteração condicionada, nunca incluir-ou-atualizar. `monthly_limit` omitido: não entra na gravação. Número positivo: define ou altera. `null`: remove o limite. `0`: aceito só quando não muda nada; recusado se apagaria um limite. Serviço precisa ser da equipe do quadro. Resposta: `limit_change` (`created`, `kept`, `changed`, `removed`), `previous_monthly_limit`, `unlimited`, `board`, `service`. |

Contratos em uso: as chaves anteriores continuam (`services`, paginação, `attachment`). Muda o conteúdo padrão das linhas de `list_services` — quem precisa de todas as colunas envia `view: "full"`.

## Decisões

1. **Projeção curta como padrão só nesta lista**, porque a issue pede. As outras oito listas com resumo seguem completas por padrão.
2. **Tamanho padrão da página mantido em 200**: os 180 serviços continuam vindo em uma chamada para quem não pagina; a redução vem da projeção. Com `limit: 50` cada página fica perto de 11 mil caracteres.
3. **Remoção explícita é `null`**, guardada como 0. `0` não é tratado como remoção porque é o valor que um assistente envia por padrão.
4. **Alteração só a partir do valor lido**: duas alterações simultâneas não se sobrescrevem; a segunda recebe `CONFLICT`.
5. **Pasta inexistente ou de outra equipe devolve lista vazia**, igual a pasta sem filhos — não revela existência.
6. **Sem confirmação em duas chamadas para remover o limite**: a issue pede remoção "explícita e permitida"; a permissão é a mesma de alterar. Fica para decisão.

## Migração e reversão

Nenhuma migração. Reversão: `git revert` do commit desta issue; por rota, o segredo `SOMA_MCP_SUSPENDED_TOOLS`.

## Tamanho antes e depois (180 serviços fictícios, caracteres do JSON)

| Chamada | Serviços | Caracteres | Redução |
|---|---|---|---|
| Referência: todas as colunas, sem página | 180 | 161.978 | — |
| `view: "full"` | 180 | 162.240 | 0% |
| **Padrão agora** | 180 | **38.250** | **76%** |
| `limit: 50` (uma página) | 50 | 10.715 | 93% |
| Raiz (`parent_id: null`) | 12 | 2.405 | 99% |
| Uma pasta | 14 | 3.281 | 98% |

As linhas fictícias têm em média 938 caracteres; as do SoMA+, 678 (medido no banco, sem ler conteúdo). Com a média real, 180 serviços dariam perto de 122 mil caracteres antes — compatível com os 110 mil relatados — e a mesma proporção de redução é esperada, **não medida** com o catálogo real.

## Três testes do limite mensal

| # | Chamada | Antes | Depois | Resposta |
|---|---|---|---|---|
| 1 | reassociar sem `monthly_limit` | 12 | 12 | `already_applied`, `limit_change: "kept"` |
| 2 | `monthly_limit: 20` | 12 | 20 | `confirmed`, `limit_change: "changed"`, `previous_monthly_limit: 12` |
| 3 | `monthly_limit: null` | 20 | 0 (sem limite) | `confirmed`, `limit_change: "removed"`, `unlimited: true` |

Complementos no mesmo log: `0` sobre limite existente é recusado; agente e solicitante não removem nem alteram; moderador da equipe fora do quadro não grava (o banco não deixa); 20 disputas alterar × remover terminam com uma gravação e um `CONFLICT`.

## Testes executados

| Teste | Resultado |
|---|---|
| `tools/services/index.test.ts` (novo) | 8 de 8 |
| `tools/boards/service-link.test.ts` (novo) | 11 de 11 |
| Suíte do projeto | 1.256 de 1.256 |
| Banco local isolado `e2e/mcp/servicos.ts` | 46 conferências, 0 falhas (`MCP-24-log-local.txt`) |
| Paginação da MCP-17 repetida | 103 conferências, 0 falhas (a medição passou a pedir `view: "full"` por nome) |
| Projeções conferidas com o esquema | 157, nenhuma recusada |
| Suíte da revisão | 10 de 13 (E03, E04 e E06 seguem em outras issues) |
| Trava | 14 de 14 |
| Verificação de tipos, build e manifesto | sem erros; 101 ferramentas |

## Critérios de aceite

| Critério | Resultado |
|---|---|
| Raiz e pasta retornam apenas os serviços esperados | Atendido em ambiente isolado (seção 2: 12 pastas, cada uma com os seus 14 filhos; raiz + filhos = todos) |
| A união das páginas mantém os mesmos IDs autorizados | Atendido em ambiente isolado (seção 3: três escopos, três tamanhos de página, seis contas em duas equipes) |
| Reduz o tamanho do retorno padrão | Atendido em ambiente isolado (−76%). Com o catálogo real: **não medido** |
| Reassociar sem `monthly_limit` preserva o valor anterior | Atendido em ambiente isolado |
| Somente uma remoção explícita e permitida limpa o limite | Atendido em ambiente isolado |
| Servidor publicado | **Não exercitado** |

## Pendências

- Publicação e teste com conta real, incluindo o tamanho com o catálogo real.
- A tela permite incluir vínculos em lote e alterar limite sem a condição do valor lido; não foi alterada.
- Homologação por jornada não repetida.
