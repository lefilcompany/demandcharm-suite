# MCP-25 — Listas e busca de demandas refletindo os filtros

29/12/2026. Só a MCP-25. Nenhuma migração, nenhuma configuração externa, nenhuma publicação. O banco do SoMA+ só foi lido (catálogo: colunas, políticas, índices, definição das funções de resumo, e contagens agregadas de vínculos de pessoas, sem nomes nem conteúdo). Toda a validação usou dados fictícios em banco local isolado.

Ferramentas: `list_demands`, `search_demands`. Dependências conferidas: MCP-06 (regra única de atraso em `board_demand_facts`, usada pelo resumo) e MCP-17 (paginação por cursor, projeção resumida).

## Referência × código atual

| Ponto da issue | Como estava | Situação |
|---|---|---|
| Filtro por responsável | não existia na entrada de nenhuma das duas | **faltava** — implementado |
| Busca parametrizada | texto entre aspas (MCP-17), mas `%`, `_` e `*` digitados viravam curingas; `*` não tem como ser escrito como texto no operador antigo | **faltava** — implementado |
| Filtros no banco | etapa, prioridade e quadro já iam na consulta; a busca não aceitava etapa, prioridade nem pessoa | **parcial** — completado |
| Paginação estável | já resolvida na MCP-17 | demonstrado de novo, agora com filtro de pessoa (seções 1 e 4 do log) |
| Projeção resumida | já existia (`view: "summary"`) | mantida; ganhou `responsible_id` e `is_overdue` |
| Atraso igual ao resumo | a linha levava a marca gravada `is_overdue`, que só é recalculada quando a demanda é salva | **faltava** — implementado |
| Acesso ao detalhe | `get_demand` | preservado, sem alteração |

## Decisões

1. **Responsável = vínculo principal.** `assignee_id` filtra por `demand_assignees.is_primary = true` (regra do produto: um responsável e N seguidores). `assignee_role: "any"` inclui seguidores. Papel sem pessoa é recusado. O filtro é uma junção obrigatória na mesma consulta paginada; contagem, página e cursor já saem certos. As políticas de `demand_assignees` continuam valendo.
2. **Cada linha leva `responsible_id`** (o vínculo principal, ou `null`). Os vínculos lidos para o filtro não saem na resposta.
3. **Busca literal.** O texto vira uma expressão em que todo caractere especial é neutralizado (`literalPattern`) e vai ao banco pelo operador de expressão sem diferenciar maiúsculas. Resultado: "contém o texto digitado", com acentos e pontuação respeitados. `ação` acha `Ação` e `AÇÃO`; não acha `Acao` (o banco não tem a extensão de remoção de acentos; ver decisões pendentes).
4. **A busca aceita os mesmos filtros**: `team_id`, `board_id`, `status_id`, `priority`, `assignee_id`, `assignee_role`. Todos entram no cursor: trocar qualquer um entre páginas invalida a continuação.
5. **Atraso pela regra do resumo.** Depois de ler a página, o handler pergunta à função do resumo (`board_demand_facts`) o atraso dos IDs da página, uma vez por quadro, e devolve `is_overdue` com esse valor, mais `reference` (data, fuso e regra). A marca gravada não sai mais. Demanda na lixeira sai como não atrasada (fica fora do resumo). Só são consultados IDs que a conta acabou de ler com as próprias políticas.
6. **Atraso desconhecido nunca vira "em dia".** Se o resumo não responde para a conta (ou falha), as linhas saem com `is_overdue: null`, com aviso e `partial: true`.
7. **Lista completa continua sendo o padrão** (regra registrada: só `list_services` é resumida por padrão até decisão do Kelven). O modo curto é pedido com `view: "summary"`.
8. **Sem migração.** Tudo usa a API de dados e a função de resumo já instalada.

## Arquivos

| Arquivo | O que mudou |
|---|---|
| `src/lib/mcp/tools/demands/listing.ts` (novo) | filtro de pessoa, busca literal, atraso pela regra do resumo, linha devolvida |
| `src/lib/mcp/tools/demands/listing.test.ts` (novo) | 26 testes |
| `src/lib/mcp/tools/demands/index.ts` | `list_demands` e `search_demands` com os filtros novos |
| `src/lib/mcp/contracts.ts` | `reference` nas duas respostas |
| `src/lib/mcp/test-support/fake-backend.ts` | linha fictícia responde ao campo de atraso |
| `e2e/mcp/demandas.ts`, `e2e/mcp/fixtures/demandas-apoio.sql` (novos) | roteiro e apoio do banco local (funções de resumo reais, copiadas sem alteração) |
| `e2e/mcp/fixtures/quadros-apoio.sql`, `permissoes-apoio.sql`, `paginacao-apoio.sql`, `e2e/mcp/paginacao.ts` | chave entre vínculos e demandas, como no SoMA+; o substituto de resumo da MCP-17 responde às linhas da lista; a conferência de campos passa a esperar `responsible_id` além dos 18 de antes |
| `supabase/functions/mcp/index.ts`, manifesto | gerados pelo build |
| `docs/mcp/MCP-25-*`, `MCP-16`, `MCP-17`, `AGENTS.md` do MCP, `roadmap.md` | registro |

## Migrações e reversão

Nenhuma migração. Reversão do código: voltar ao commit anterior a esta issue e republicar; por rota, `SOMA_MCP_SUSPENDED_TOOLS=list_demands,search_demands`.

## Testes executados

| Teste | Resultado |
|---|---|
| `tools/demands/listing.test.ts` (novo) | 26 de 26 |
| Suíte do projeto | 1.282 de 1.282 |
| Banco local isolado `e2e/mcp/demandas.ts` | 48 conferências, 0 falhas (`MCP-25-log-local.txt`) |
| Paginação da MCP-17 repetida | 103 conferências, 0 falhas |
| Matriz da MCP-20 repetida | 798 conferências, 0 falhas |
| Quadros (MCP-22), membros (MCP-23), serviços (MCP-24) repetidos | 44, 50 e 46 conferências, 0 falhas |
| Projeções conferidas com o esquema | 157, nenhuma recusada |
| Suíte da revisão | 10 de 13 (E03, E04 e E06 seguem em outras issues) |
| Trava | 14 de 14 |
| Verificação de tipos, build e manifesto | sem erros; 101 ferramentas |

## Evidência (banco local, dados fictícios)

Filtros combinados em `list_demands`, união das páginas (limite 37) × consulta de referência:

| Filtros | Linhas | Referência | Mesmos IDs e ordem |
|---|---|---|---|
| responsável = agente | 246 | 246 | sim |
| qualquer vínculo = agente | 731 | 731 | sim |
| etapa Fazendo + prioridade alta | 102 | 102 | sim |
| etapa A Iniciar + responsável = agente | 83 | 83 | sim |
| prioridade urgente + responsável = administração | 60 | 60 | sim |
| etapa Entregue + prioridade baixa + qualquer vínculo = agente | 60 | 60 | sim |
| etapa Fazendo + prioridade média + responsável = coordenação | 21 | 21 | sim |

Busca (21 textos; todos iguais à referência): `ação`, `AÇÃO`, `Acao`, `e-mail (v2), "final"`, `100%`, `%`, `_`, `relatorio_2026`, `a*b`, `*`, `C++`, `[urgente]?`, `R$ 1.500,00`, `d'água & cia.`, `C:\pasta\arquivo`, `(`, `.`, títulos iguais (3 com o mesmo horário; 134 iguais em páginas de 25). Antes: `a*b` devolvia 1.393 linhas e `%` devolvia todas as 1.401; agora, 1 cada.

Busca com filtros: 5 combinações de texto + quadro/equipe + etapa + prioridade + pessoa, todas iguais à referência.

Atraso na mesma data (29/12/2026, America/Fortaleza): resumo 348, `overdue_demands` 348, lista 348, as mesmas demandas uma a uma; marca gravada: 0.

Tamanho com 181 demandas (caracteres):

| Chamada | Demandas | Caracteres |
|---|---|---|
| referência (consulta antiga) | 181 | 187.961 |
| `list_demands` completa, limite 200 | 181 | 192.397 (2% maior: `responsible_id` e `reference`) |
| `list_demands` `view: "summary"`, limite 200 | 181 | 71.358 (62% menor) |
| `list_demands` padrão (50, completa) | 50 | 53.451 |
| `list_demands` `view: "summary"` (50) | 50 | 20.313 |
| `search_demands` completa / curta, limite 100 | 100 | 107.031 / 39.931 (63% menor) |

## Critérios de aceite

| Critério | Resultado |
|---|---|
| Testes incluem acentos, pontuação, títulos iguais e combinação de etapa, prioridade, quadro e responsável | Atendido em ambiente isolado (seções 1 e 2 do log; `listing.test.ts`) |
| A busca mantém o escopo autorizado | Atendido em ambiente isolado (seção 3: outra equipe, integrante fora dos quadros, solicitante, comparação com a API de dados na mesma sessão) |
| A união das páginas corresponde à consulta de referência | Atendido em ambiente isolado (seções 1, 2 e 4, inclusive com mudança no meio da leitura) |
| O atraso coincide com o resumo na mesma data | Atendido em ambiente isolado, com as funções de resumo reais copiadas (seção 5) |
| O modo curto reduz o volume | Atendido em ambiente isolado: 62% menor na lista, 63% na busca. Com dados reais: **não medido** |
| Servidor publicado | **Não exercitado** (sem publicação autorizada) |

## Pendências e decisões para o Kelven

- **Demandas sem responsável marcado.** No SoMA+ há 3.933 demandas; 984 têm participantes mas nenhum marcado como responsável, e 653 não têm ninguém. O resumo do quadro trata o participante mais antigo como responsável; o filtro novo segue só o vínculo marcado, como a issue pede. Para essas 984, "demandas do Fulano" na lista (`assignee_id`) e "por responsável" no resumo dão números diferentes; `assignee_role: "any"` cobre todas. Decidir: marcar o responsável nessas demandas (dado) ou alinhar a regra do resumo.
- **Busca sem acento.** `acao` não acha `ação`. Ignorar acentos exige instalar uma extensão no banco e uma função de busca; não foi feito.
- **Padrão da lista.** A página padrão completa (50 demandas) tem cerca de 53 mil caracteres; a curta, 20 mil. Tornar a curta o padrão muda o contrato para quem lê `description` na lista.
- **Custo.** Cada página faz uma chamada a mais à função de resumo por quadro presente na página.
- **Leitor de projeto fora do quadro.** Hoje a função de resumo responde a qualquer conta (achado da MCP-14, correção ainda não instalada); a lista só pergunta por demandas que a conta já leu. Quando a correção da MCP-14 for instalada, esse leitor passa a receber `is_overdue: null` com aviso (conferido no banco local).
- Publicação autorizada: exercitar as duas ferramentas no servidor publicado com conta de teste e medir o tamanho com dados reais.
- Seguem prontas, sem instalar: função da MCP-23 e correção da MCP-14.
