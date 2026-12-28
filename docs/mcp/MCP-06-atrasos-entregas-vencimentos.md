# MCP-06 — Atrasos, entregas e vencimentos com uma regra só

## Referência e diagnóstico

- Referência da revisão: `1c864ae2`. Dependência MCP-01 concluída em `2e581bba`.
- `src/lib/mcp/tools/analytics/index.ts` não tinha mudado desde a referência. `board_summary_stats` já lia `get_board_metrics`; as duas listas não:
  - `overdue_demands` filtrava `demands.is_overdue = true`. Essa marca só é recalculada quando a demanda é salva (`trg_compute_demand_is_overdue`, em INSERT ou UPDATE de prazo, etapa ou entrega), então uma demanda que vence sem ser editada continua com a marca antiga.
  - `due_soon_demands` calculava "hoje" em UTC e comparava com o carimbo `due_date`; entre 21:00 e 23:59 de Fortaleza já usava o dia seguinte.
  - A falha na leitura de `demand_due_date_changes` era ignorada e aparecia como zero reagendamentos (E05).

## Regra única

Resumo e listas leem a mesma função SQL, `board_demand_facts` (a base de `get_board_metrics`):

| Conceito | Regra |
| --- | --- |
| Entregue | etapa Entregue/Concluído **ou** `delivered_at` preenchido |
| Prazo (`due_on`) | data UTC de `due_date` |
| Hoje | data atual no fuso pedido (`timezone`, padrão `America/Fortaleza`) |
| Vencida | aberta, não arquivada, com prazo anterior a hoje |
| A vencer | aberta, não arquivada, com prazo de hoje até hoje + janela (inclusive) |
| Arquivada | fora de todos os totais |
| Sem prazo | conta como aberta; nunca é vencida nem a vencer |

- Janela: 7 dias no resumo (`current.due_soon_7d`) e padrão das listas; `window_days` nas listas continua aceito (1 a 60) e usa a mesma data de referência.
- As listas filtram o retorno da função (`is_overdue_now = true`; `is_delivered = false` e `due_in_days` entre 0 e a janela) e contam o total no banco, sem depender de `limit`.

## Decisões

- Sem migração: a regra já existia em SQL e está liberada para usuários autenticados; a função valida o acesso ao quadro e aplica a regra do solicitante. As listas só passaram a chamá-la com o token do próprio usuário.
- Contrato preservado: `overdue` e `due_soon` mantêm os campos anteriores (`id`, `title`, `board_id`, `team_id`, `due_date`, `original_due_date`, `priority`, `status_id`, `is_overdue`, `reschedule_count`, `reschedule_reasons`, `deadline_changes`), lidos de `demands` sob RLS. `count` segue sendo o número de linhas devolvidas.
- Campos novos (aditivos): `total_count`, `truncated`, `partial`, `reference` (`today`, `timezone`, `window_days`, `window_end`, `rule`), `deadline_history_available`, e por linha `due_on`, `days_overdue` ou `due_in_days`, `stage_name`. Parâmetro novo opcional: `timezone`.
- `is_overdue` nas linhas de `overdue_demands` agora reflete a regra única (sempre `true`), não a coluna.
- Histórico indisponível: a lista é devolvida, com aviso, `deadline_history_available: false` e `reschedule_count`, `reschedule_reasons` e `deadline_changes` nulos — nunca zero.
- Fuso inválido: `VALIDATION` antes de qualquer leitura, nas três ferramentas.
- Escopo por equipe ou sem escopo: soma os quadros visíveis ao usuário. Quadro que falhar gera `partial: true` e aviso; quadro único (ou todos) falhando é erro, não lista vazia.

## Massa sintética

181 demandas fictícias em um quadro fictício: 93 na etapa Entregue, 83 abertas com prazo de 1 a 40 dias atrás (uma delas exatamente ontem), 5 abertas com prazo em hoje, +1, +3, +6 e +7 dias; 60 das vencidas com `is_overdue = false`.

Usada de duas formas:

1. **Banco, funções reais.** Uma única operação criou equipe, quadro e demandas, chamou `get_board_metrics` e `board_demand_facts` e terminou com erro proposital, que devolve os números e desfaz tudo. Conferido depois: 0 equipes, 0 quadros e 0 demandas `MCP-06` no banco. Nenhuma notificação foi enviada.
2. **Handlers, vitest.** A mesma massa em memória, com o relógio fixado, exercita as três ferramentas (`src/lib/mcp/tools/analytics/deadlines.test.ts`).

## Reconciliação no banco (28/12/2026, 09:58 em Fortaleza)

| Cenário | Fonte | Total | Entregues | Abertas | Vencidas | A vencer 7d |
| --- | --- | --- | --- | --- | --- | --- |
| Hoje em Fortaleza (28/12) | resumo | 181 | 93 | 88 | 83 | 5 |
| | listas | — | — | — | 83 | 5 |
| | marca `is_overdue` (regra antiga) | — | — | — | 24 | — |
| Fuso já em 29/12 (`Pacific/Kiritimati`) | resumo | 181 | 93 | 88 | 84 | 4 |
| | listas | — | — | — | 84 | 4 |
| Com extras* | resumo | 184 | 94 | 90 | 83 | 5 |
| | listas | — | — | — | 83 | 5 |

\* Extras: uma vencida arquivada (fora de tudo), uma aberta sem prazo (`no_due_date = 1`), uma com prazo em +8 dias (fora da janela de 7; entra com `window_days = 8`: 6) e uma na etapa Entregue sem `delivered_at` (conta como entregue, não como vencida).

A marca antiga achou 24, e não 23, porque a demanda que vence hoje também foi marcada como atrasada ao ser criada: mais um motivo para não usá-la. Ela não foi alterada nesta issue.

### Por data (Fortaleza)

| Prazo | Demandas | Vencida | A vencer |
| --- | --- | --- | --- |
| ontem | 3 | sim | não |
| hoje | 1 | não | sim |
| +1 | 1 | não | sim |
| +3 | 1 | não | sim |
| +6 | 1 | não | sim |
| +7 (último dia) | 1 | não | sim |

### Por janela (listas)

| `window_days` | Fortaleza | Kiritimati |
| --- | --- | --- |
| 1 | 2 | 1 |
| 6 | 4 | 4 |
| 7 | 5 | 4 |
| 8 | 5 | 4 |

## Virada de data em Fortaleza (handlers, relógio fixado)

| Instante | Hoje em Fortaleza | Resumo (vencidas / a vencer) | Listas |
| --- | --- | --- | --- |
| 28/12 12:00 | 28/12 | 83 / 5 | 83 / 5 |
| 28/12 23:30 (29/12 em UTC) | 28/12 | 83 / 5 | 83 / 5 |
| 29/12 00:00:01 | 29/12 | 84 / 4 | 84 / 4 |

O banco não permite adiantar o relógio; a virada real foi observada pelo fuso alternativo (tabela acima) e a de Fortaleza pelos testes com relógio fixado.

## Testes

- Linha de base: 14 dos 15 testes novos falharam (a lista antiga devolvia 23 de 83).
- Depois: 15/15 em `deadlines.test.ts`; suíte do projeto 734/734 (114 arquivos); trava P0 12/12; build OK; manifesto com 101 ferramentas.
- Suíte da revisão: 3 controles e **E05 passam**; E01–E04 e E06–E10 seguem nas issues pendentes. O roteiro de E05 ganhou a resposta simulada de `board_demand_facts`; a asserção é a original.

## Fora desta issue

- `get_operational_snapshot` e `risk_of_delay` ainda usam a marca `is_overdue` e a data em UTC. Não estão na lista de ferramentas da MCP-06 e não foram tocadas.
- A marca `demands.is_overdue` e seu gatilho não foram alterados.

## Pendência

- Servidor publicado: não chamado nem atualizado. Após publicação autorizada, repetir `board_summary_stats`, `overdue_demands` e `due_soon_demands` com OAuth de teste em um quadro fictício e comparar os totais.

## Reversão

`git revert` do commit da MCP-06, `bun run build` e regerar o manifesto pelo extrator oficial. Não há migração nem dado a desfazer. Não editar a função gerada manualmente.
