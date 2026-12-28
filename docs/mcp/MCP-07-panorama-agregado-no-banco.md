# MCP-07 — Panorama completo calculado no banco

## Referência e dependências

- Referência da revisão: `1c864ae2`. Dependência MCP-06 concluída em `99b08b7f` (regra única de atraso e vencimento).
- `get_operational_snapshot` não tinha mudado desde a referência. O handler antigo:
  - trazia as linhas de `demands` para somar no servidor; a API de dados entrega no máximo 1.000 linhas por resposta, então qualquer equipe ou quadro acima disso era contado pela metade sem aviso (o caso real: 1.000 itens, 118 atrasos, 2 a vencer);
  - usava a marca `demands.is_overdue` (desatualizada) e "hoje" em UTC, diferente do resumo e das listas;
  - ignorava a falha da leitura de responsáveis e devolvia capacidade vazia (E07);
  - devolvia o escopo ausente como texto solto, fora do contrato de erro (E10).

## O que mudou

- O panorama chama `get_board_metrics` uma vez por quadro visível do escopo — a mesma função SQL de `board_summary_stats` e, por baixo, a mesma `board_demand_facts` das listas da MCP-06. O handler só soma os agregados dos quadros; **nenhuma linha de demanda é lida**, então o teto de 1.000 linhas não corta nada.
- Mesmo escopo permitido da MCP-06: a função valida o acesso ao quadro (integrante do quadro ou administrador/moderador da equipe) e aplica a regra do solicitante, com o token da própria pessoa.
- Data de referência, fuso e janela: `timezone` opcional (padrão `America/Fortaleza`), `window_days` de 1 a 60 (padrão 7). Com janela diferente de 7, as "a vencer" são contadas no banco por `board_demand_facts`, com a mesma data.
- Escopo: `team_id` ou `board_id` obrigatório. Os dois juntos só valem quando o quadro pertence à equipe.

## Decisões

- **Sem migração.** O projeto tem um único banco, que serve a pré-visualização e o aplicativo publicado; uma função SQL nova por equipe seria uma mudança em produção. As funções existentes já agregam no banco por quadro, e a soma entre quadros é exata porque cada demanda pertence a um quadro só. Custo: uma chamada por quadro, em lotes de 6.
- **Contrato preservado.** `status`, `scope`, `period`, `counts {total, active, delivered, overdue, due_soon}`, `by_status` (por `status_id`), `by_priority {low, medium, high, urgent}`, `capacity_by_user [{user_id, active_count, overdue_count}]` e `alerts` continuam com os mesmos nomes.
- **Campos novos (aditivos).** `reference` (`today`, `timezone`, `window_days`, `window_end`, `rule`), `partial`, `coverage` (`boards_total`, `boards_read`, `boards_failed`, `complete`), `by_stage` (por nome da etapa, com atrasos), `capacity` (`available`, `limit`, `total_users`, `returned`, `truncated`, `unassigned_active`), `name` em cada linha de capacidade e o parâmetro `timezone`.
- **Mudanças de significado, de propósito.** "Entregue" passa a ser etapa Entregue *ou* data de entrega (antes, só a data); "atrasada" segue a regra única e não a marca; o alerta de urgentes conta só as abertas; o responsável é o principal da demanda (o mesmo do resumo).
- **Dado incompleto nunca é total final.**
  - Quadro pedido pelo ID, ou todos os quadros, sem leitura: erro, nunca zeros.
  - Parte dos quadros sem leitura: `partial: true`, `coverage.complete: false`, aviso e primeiro alerta dizendo que os números não são totais; `status` vira `indeterminado` quando o parcial não mostra problema.
  - Resposta do banco sem algum dos cinco totais: tratada como falha do quadro.
  - Capacidade indisponível: `capacity_by_user: null`, `capacity.available: false` e aviso — nunca lista vazia.
  - Identificadores de etapa indisponíveis: `by_status: null` com aviso; `by_stage` continua.
- **Corte dos 20 responsáveis.** `capacity` informa quantas pessoas existem, quantas vieram e se houve corte; quando há corte, um aviso diz "20 de N". Demandas abertas sem responsável aparecem em `capacity.unassigned_active`.
- **Validação.** Escopo ausente, fuso desconhecido e quadro que não pertence à equipe devolvem `VALIDATION` estruturado, antes de qualquer cálculo.

## Totais de cada massa

Massa sintética por quadro, a cada 10 demandas: 4 na etapa Entregue (metade sem data de entrega), 3 vencidas, 1 vence hoje, 1 vence em +7 dias, 1 sem prazo; todas com `is_overdue = false`; 25 responsáveis fictícios.

### Banco, funções reais (28/12/2026, 10:10 em Fortaleza)

Uma única operação criou equipe e quatro quadros fictícios, carregou as demandas sem disparar gatilhos, chamou `get_board_metrics` e `board_demand_facts` em nome de uma conta integrante e terminou com erro proposital, que devolve os números e desfaz tudo. Conferido depois: 0 equipes, 0 quadros, 0 demandas e 0 responsáveis `MCP-07` no banco. Nenhuma notificação foi enviada.

| Itens | Fonte | Total | Abertas | Entregues | Vencidas | A vencer 7d | A vencer 3d | Responsáveis | Tempo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 999 | panorama | 999 | 599 | 400 | 300 | 200 | 100 | 25 | 0,4 s |
| | referência | 999 | 599 | 400 | 300 | 200 | 100 | | |
| 1.000 | panorama | 1.000 | 600 | 400 | 300 | 200 | 100 | 25 | 0,3 s |
| | referência | 1.000 | 600 | 400 | 300 | 200 | 100 | | |
| 1.001 | panorama | 1.001 | 600 | 401 | 300 | 200 | 100 | 25 | 0,2 s |
| | referência | 1.001 | 600 | 401 | 300 | 200 | 100 | | |
| 5.000 | panorama | 5.000 | 3.000 | 2.000 | 1.500 | 1.000 | 500 | 25 | 3,1 s |
| | referência | 5.000 | 3.000 | 2.000 | 1.500 | 1.000 | 500 | | |
| Equipe (4 quadros) | panorama | 8.000 | 4.799 | 3.201 | 2.400 | 1.600 | — | | |
| | referência | 8.000 | 4.799 | 3.201 | 2.400 | 1.600 | — | | |

A referência é uma contagem escrita à parte, direto sobre a tabela de demandas. As somas por etapa e por prioridade também fecharam com o total em cada quadro. A marca antiga `is_overdue` teria contado 0 atrasos.

Observação: a primeira execução rodou sem pessoa conectada e o banco devolveu zero, porque a regra de visibilidade esconde demandas de quem não é identificado. É o comportamento de acesso esperado, não uma falha silenciosa; a execução válida foi feita como integrante da equipe fictícia.

### Handlers, vitest (`snapshot.test.ts`)

As mesmas quatro massas em memória, em um quadro e na equipe com dois quadros, com as leituras de tabela limitadas a 1.000 linhas como na API real.

| Itens | Antes (handler antigo) | Depois | Referência |
| --- | --- | --- | --- |
| 999 | total 999, abertas 799, atrasadas 0 | 999 / 599 / 400 / 300 / 200 | igual |
| 1.000 | total 1.000, abertas 800, atrasadas 0 | 1.000 / 600 / 400 / 300 / 200 | igual |
| 1.001 | total **1.000**, abertas 800, atrasadas 0 | 1.001 / 600 / 401 / 300 / 200 | igual |
| 5.000 | total **1.000**, abertas 800, atrasadas 0 | 5.000 / 3.000 / 2.000 / 1.500 / 1.000 | igual |

## Respostas para falha auxiliar e escopo ausente (sanitizadas)

Escopo ausente (`{}`) — E10:

```json
{ "success": false, "error_code": "VALIDATION",
  "user_message": "Uma informação está inválida ou incompleta.",
  "detail": "Informe team_id ou board_id: o panorama precisa de uma equipe ou de um quadro.",
  "recovery_options": ["Usar list_my_teams para escolher a equipe", "Usar list_boards para escolher o quadro"] }
```

Capacidade indisponível com o restante calculado — E07:

```json
{ "counts": { "total": 1001, "active": 600, "delivered": 401, "overdue": 300, "due_soon": 200 },
  "capacity_by_user": null,
  "capacity": { "available": false, "limit": 20, "total_users": null, "returned": null, "truncated": null, "unassigned_active": null },
  "warnings": ["Cálculo de capacidade indisponível: capacity_by_user não foi calculado. Isso não significa que ninguém tem demandas."] }
```

Um de dois quadros sem leitura:

```json
{ "partial": true,
  "coverage": { "boards_total": 2, "boards_read": 1, "boards_failed": 1, "complete": false },
  "warnings": ["Leitura parcial: 1 de 2 quadro(s) não puderam ser lidos; os números cobrem apenas os demais e não são totais finais."] }
```

Falha do cálculo no banco (quadro único ou todos): erro `DB_ERROR` ou `PERMISSION_DENIED`, sem `counts`.

## Testes

- Linha de base: os 25 testes novos falharam no handler antigo.
- Depois: 25/25 em `snapshot.test.ts`; 40/40 na pasta de analytics.
- Suíte da revisão: 3 controles, E05, **E07 e E10 passam**; E01–E04, E06, E08 e E09 seguem nas issues pendentes. O roteiro simulado de E07 foi adaptado ao novo fluxo (totais do banco sem o bloco de capacidade); a asserção é a original. E10 não foi alterado.
- Trava P0: 12/12. Build OK. Manifesto regenerado pelo extrator oficial: 101 ferramentas; `get_operational_snapshot` ganhou `timezone` e a nova descrição.

## Fora desta issue

- `risk_of_delay` ainda calcula a data em UTC e lê linhas de `demands`. Não está na lista da MCP-07 e não foi tocada.
- Uma função SQL única por equipe (uma chamada em vez de uma por quadro) fica como melhoria possível; exige migração aplicada ao banco único do projeto.

## Pendências

- Servidor publicado: não chamado nem atualizado. Após publicação autorizada, repetir `get_operational_snapshot` com OAuth de teste em equipe e quadro fictícios e comparar com `board_summary_stats`.
- A chamada pela API de dados com um token real de usuário não foi exercitada; a conferência no banco chamou as funções diretamente em nome de uma conta.
- Equipes com muitos quadros: o tempo cresce com o número de quadros (uma chamada por quadro, 6 em paralelo); não medido contra uma equipe real.

## Reversão

`git revert` do commit da MCP-07, `bun run build` e regerar o manifesto pelo extrator oficial. Não há migração nem dado a desfazer. Não editar a função gerada manualmente.
