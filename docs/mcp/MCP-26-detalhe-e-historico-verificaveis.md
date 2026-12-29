# MCP-26 — Detalhe e histórico verificáveis

Ferramentas: `get_demand`, `reschedule_demand`, `demand_deadline_history`. Dependências conferidas: MCP-06 (regra única de atraso), MCP-10 (prazo só pela função `reschedule_demand`), MCP-16 (contratos e erros), MCP-18 (gravação sem repetição).
Data: 29/12/2026. Validação só em banco local isolado, com dados fictícios. Nada foi instalado nem publicado.

## O que foi encontrado (referência × código atual)

| Ponto | Situação antes desta issue |
|---|---|
| `get_demand` com falha na leitura das pessoas | devolvia `assignees: []` sem aviso (caso E06 da revisão) |
| `get_demand.is_overdue` | marca gravada na demanda, que só é recalculada quando a demanda é salva (as listas já usavam a regra do resumo desde a MCP-25) |
| `reschedule_demand`, mesma data do prazo atual | já respondia `already_applied` sem evento (MCP-10) — mantido e demonstrado com teste |
| `reschedule_demand`, repetição tardia (depois de outra mudança) | virava uma terceira mudança, desfazendo o prazo atual |
| `reschedule_demand`, data | só o formato era conferido: `2027-02-30` chegava ao banco e voltava como erro genérico |
| `demand_deadline_history`, ordem | só por data de registro, sem desempate |
| `demand_deadline_history` para quem enxerga a demanda mas não participa do quadro | "0 reagendamentos": o banco só mostra os eventos a participantes do quadro e a leitura voltava vazia, sem erro |
| `demand_deadline_history`, contagem | contava o primeiro prazo (demanda criada sem prazo) como reagendamento |

Conferido no banco do SoMA+ (somente leitura): o evento de prazo é gravado por gatilho **depois** da normalização do prazo, então gravar o mesmo dia não gera evento; 264 eventos em 192 demandas, no máximo 6 por demanda, 143 sem justificativa (mudanças feitas fora da função), 4 de primeiro prazo; nenhum histórico real fora de ordem e nenhum prazo atual diferente do último evento.

## Decisões

1. **Três situações separadas em `get_demand`.** `assignees_status`: `ok`, `no_responsible` (há pessoas, nenhuma marcada como responsável), `none` (ninguém, confirmado) e `unavailable`. Em `unavailable`, `assignees` e `responsible` vão como `null`, com aviso e `partial: true` — nunca lista vazia. Vale para erro do banco, falha de rede e para o caso em que os vínculos voltam vazios mas a própria demanda aponta um responsável. O resto da demanda continua na resposta. Demanda inexistente ou invisível segue `NOT_FOUND` (idêntico nos dois casos) e falha da leitura principal segue `DB_ERROR`.
2. **Atraso do detalhe e do histórico pela regra do resumo**, com `reference` (data, fuso e regra), como nas listas. Sem resposta do resumo: `null`, aviso e `partial`, nunca falso.
3. **A função `reschedule_demand` do aplicativo foi mantida sem alteração.** A data passa a ser conferida como dia de calendário (entre 2000 e 2100) e o motivo precisa ter 3 caracteres depois de aparado e alguma palavra (só pontuação é recusado).
4. **Intenção sem repetição em dois níveis.** Sem chave: mesma data do prazo atual = `already_applied`, sem evento (cobre a repetição imediata e chamadas simultâneas iguais). Com `idempotency_key`: a conferência do prazo, a mudança e o registro da chave acontecem em uma transação, em fila por demanda, pela função `mcp_idempotent_write` (ramo novo); repetir devolve o primeiro resultado mesmo que o prazo já seja outro. Sem chave a resposta avisa que não há proteção contra repetição tardia. Com chave e o ramo ainda não instalado: `UNSUPPORTED`, sem gravar pelo caminho sem proteção.
5. **Histórico ordenado por data de registro e ID**, com `id`, autor, `kind` (`first_deadline`/`reschedule`) e `justified` em cada evento. `reschedule_count` não conta o primeiro prazo; `event_count` conta tudo; `unjustified_count` conta mudanças sem motivo.
6. **`history_status`**: `ok`, `none` (confirmado, para quem participa do quadro), `not_visible` (a conta enxerga a demanda mas não participa do quadro) e `unavailable` (não foi possível conferir). Nos dois últimos, `changes` e as contagens vão como `null`, com aviso e `partial: true`. Falha na leitura dos eventos continua sendo erro.
7. **`checks`** confere o que está guardado: os eventos se encadeiam, o prazo original bate com o primeiro evento e o prazo atual bate com o último. Divergência vira aviso.
8. `update_demand` (prazo com justificativa) não foi alterado: continua pelo caminho da MCP-10, fora desta issue.

## Limite conhecido

O banco data cada evento pelo início da transação. Em mudanças **distintas e simultâneas** da mesma demanda, a ordem por data de registro pode não ser a ordem real (visto no banco local em 4 de 6 rodadas). Nenhum evento se perde e o prazo final é o correto; o histórico acusa pelo `checks.events_chain_consistent: false` e orienta a reconstituir pela sequência prazo anterior → prazo novo. Corrigir a data do evento exigiria mudar o gatilho do aplicativo, o que não foi feito.

## Arquivos

| Arquivo | O que mudou |
|---|---|
| `src/lib/mcp/tools/demands/detail.ts` (novo) | situação das pessoas, visão do histórico e conferências |
| `src/lib/mcp/tools/demands/detail.test.ts` (novo) | 28 testes |
| `src/lib/mcp/tools/demands/index.ts` | as três ferramentas |
| `src/lib/mcp/tools/demands/listing.ts` | leitura de atraso aceita uma demanda só |
| `src/lib/mcp/_shared/zod-common.ts` | `zCalendarDate` / `isCalendarDay` |
| `src/lib/mcp/_shared/idempotency.ts` e teste | `reschedule_demand` na lista de comandos protegidos |
| `src/lib/mcp/contracts.ts` | contratos das três respostas |
| `docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql` (novo) | migração preparada, **não instalada** |
| `e2e/mcp/historico.ts`, `e2e/mcp/fixtures/historico-apoio.sql` (novos) | roteiro e apoio do banco local (gatilhos e função de prazo copiados sem alteração) |
| `e2e/mcp/testes-mcp-soma.mjs` | roteiro de E06 ganhou a resposta do resumo (em dia); asserção original |
| `supabase/functions/mcp/index.ts`, manifesto | gerados pelo build |
| `docs/mcp/MCP-26-*`, `MCP-16`, `MCP-18`, `AGENTS.md` do MCP, `roadmap.md` | registro |

## Migrações e reversão

| Migração | Situação | Efeito | Reversão |
|---|---|---|---|
| `docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql` | **preparada, não instalada** | acrescenta o comando `reschedule_demand` à função de gravação protegida (mesmo corpo da migração 0165, com um ramo e quatro variáveis); continua sem privilégio elevado; não cria tabela, coluna, regra de acesso nem gatilho; não altera `reschedule_demand` | reaplicar a função de `drizzle/migrations/0165_mcp22_create_board_once.sql` |

Enquanto não for instalada: `reschedule_demand` sem chave funciona como hoje; com `idempotency_key` responde `UNSUPPORTED` e nada é gravado.
Reversão do código: voltar ao commit anterior a esta issue e republicar; por rota, `SOMA_MCP_SUSPENDED_TOOLS=get_demand,reschedule_demand,demand_deadline_history`.

## Testes executados

| Teste | Resultado |
|---|---|
| `tools/demands/detail.test.ts` (novo) | 28 de 28 |
| Suíte do projeto (`bunx vitest run`) | 1.313 de 1.313 |
| Banco local isolado, `e2e/mcp/historico.ts` | 40 conferências, 0 falhas, em 6 rodadas seguidas (`MCP-26-log-local.txt`) |
| Repetição: listas da MCP-25 (`demandas.ts`) | 48 conferências, 0 falhas |
| Repetição: gravações sem duplicidade da MCP-18 (`idempotencia.ts`) | 61 conferências, 0 falhas |
| Suíte da revisão | 11 de 13 — **E06 passa**; E03 e E04 seguem nas issues 32 e 41 |
| Trava dos fluxos suspensos | 14 de 14 |
| Checagem de tipos, build e manifesto | sem erros; 101 ferramentas |

## Critérios de aceite

| Critério | Resultado |
|---|---|
| E06 passa | Atendido (suíte da revisão sobre a função gerada). O roteiro simulado responde o resumo com sucesso, então o único sinal da resposta é o da falha das pessoas |
| Falha da leitura auxiliar indica indisponibilidade, sem afirmar ausência | Atendido em ambiente isolado: recusa real do banco e erro 500 da API local, nas demandas com e sem pessoas |
| Duas mudanças distintas e uma tentativa repetida geram dois eventos | Atendido em ambiente isolado, nas duas ordens: repetição imediata (sem chave) e repetição tardia depois da segunda mudança (com chave e a migração no banco local). **No banco do SoMA+ a repetição tardia só fica protegida depois de instalar a migração** |
| Prazo original, prazo atual, justificativas e situação de atraso conferem | Atendido em ambiente isolado, comparando com o banco e com `overdue_demands` na mesma data |
| Servidor publicado | **Não exercitado** |

## Evidências

Em `MCP-26-log-local.txt`: a resposta de falha auxiliar de `get_demand` e o histórico sintético das três chamadas (mudança 1, mudança 2, repetição da 1), com dois eventos.

## Pendências e pontos para decisão

- Instalar a migração da MCP-26 (pergunta feita ao Kelven).
- Publicar e exercitar as três ferramentas com conta de teste (não exercitado).
- `update_demand` com prazo e justificativa não aceita chave de repetição (fora desta issue).
- As outras ferramentas que recebem data (`create_demand`, `update_demand` etc.) ainda conferem só o formato.
- 143 mudanças reais de prazo não têm justificativa: foram gravadas fora da função `reschedule_demand`. O histórico agora as conta à parte (`unjustified_count`).
- Só quem participa do quadro lê o histórico de prazo; quem enxerga a demanda por outro caminho recebe `not_visible`.
