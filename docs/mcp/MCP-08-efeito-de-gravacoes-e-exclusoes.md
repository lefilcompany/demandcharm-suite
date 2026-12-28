# MCP-08 — Efeito confirmado nas gravações e exclusões

## Referência e dependências

- Referência da revisão: `1c864ae2`. Dependência MCP-01 concluída em `2e581bba` (trava e suíte).
- `delete_demand` não tinha mudado desde a referência: executava a exclusão direta e respondia sucesso sem olhar o resultado.
- Achado confirmado no banco, com as políticas reais: a exclusão direta de uma demanda ativa **não dá erro e não remove nada** (0 linhas), porque a política só permite apagar o que já está na lixeira. A ferramenta antiga, portanto, anunciava "excluída" sem nunca excluir uma demanda ativa.

## O que mudou

### Função compartilhada — `src/lib/mcp/_shared/effect.ts`

| Saída | Resposta | Quando |
| --- | --- | --- |
| Efeito confirmado | `success: true`, `effect: "confirmed"` | a linha afetada voltou do banco |
| Estado já aplicado | `success: true`, `effect: "already_applied"` | o estado pedido já valia; nada foi gravado |
| Operação recusada | `success: false`, `effect: "none"`, `error_code` | nenhuma linha afetada, validação ou erro do banco |

- `affectedRow(data)` — linha devolvida por uma gravação de alvo único; vazio ou nulo = nenhum efeito.
- `noEffect(recurso)` — recusa única (`NOT_FOUND`, `effect: "none"`), com o mesmo texto para alvo inexistente, invisível ou sem permissão.
- `applyState(...)` — mudança de estado idempotente: lê com as políticas da conta, não grava se o estado já vale e exige a linha de volta se gravar.
- `okUpdated` e `okDeleted` passaram a declarar `effect` (campo novo, aditivo).

### `delete_demand`

- Segue a **lixeira do produto**: marca a demanda como arquivada; o banco define a expiração em 30 dias (`restorable_until`) e ela pode ser restaurada pelo aplicativo.
- **Confirmação que identifica o recurso**: além de `confirm: true`, exige `confirm_title` com o título atual da demanda (ignora maiúsculas e espaços extras). Sem ele, ou com título diferente, nada é gravado.
- **Exclusão definitiva** só com `permanent: true` e só para demanda que já está na lixeira — a mesma regra do aplicativo e da política do banco.
- A leitura é feita com as políticas da conta antes de comparar o título, então alvo invisível e alvo inexistente recebem a mesma recusa, com qualquer título.
- Saiu da trava P0 (`RESTRICTED_TOOLS`), como previsto para a issue que corrige a rota. Restam sete entradas.

## Inventário dos caminhos revisados

### Exclusões (os nove caminhos da revisão)

| Ferramenta | Antes | Agora |
| --- | --- | --- |
| `delete_demand` | sucesso sem conferir; nunca removia demanda ativa | lixeira, confirmação por título, efeito conferido |
| `delete_template` | sucesso sem conferir | exige a linha removida |
| `delete_subtask` | sucesso sem conferir | exige a linha removida |
| `delete_comment` | sucesso sem conferir | exige a linha removida |
| `delete_recurring` | sucesso sem conferir | exige a linha removida |
| `revoke_demand_share_token` | sucesso sem conferir | exige a linha removida |
| `remove_board_member` | sucesso sem conferir | exige a linha removida |
| `remove_follower` | sucesso sem conferir | exige a linha removida |
| `delete_attachment` | sucesso sem conferir | **não alterada**: suspensa pela trava; a correção inclui a falha do armazenamento e é da MCP-13 |

Nenhuma dessas tabelas tem lixeira no produto além de demandas; as demais exclusões continuam definitivas, agora conferidas.

### Atualizações unitárias

| Ferramenta | Agora |
| --- | --- |
| `archive_demand` | mesma lixeira; `confirmed` ou `already_applied` |
| `move_demand`, `update_board`, `update_board_member_role` | retorno nulo vira recusa |
| `update_template`, `update_subtask`, `toggle_subtask` | retorno nulo vira recusa |
| `update_recurring_demand`, `update_note`, `update_profile` | retorno nulo vira recusa |
| `pause_recurring`, `resume_recurring`, `archive_note`, `mark_notification_read` | `confirmed` ou `already_applied`; retorno nulo vira recusa |
| `update_demand` | **não alterada**: suspensa pela trava; MCP-10 (E02) |
| `assign_demand` | **não alterada**: suspensa pela trava; MCP-09 |
| `respond_to_request` | **não alterada**: suspensa pela trava; MCP-11 |

Fora do recorte "alvo único": `stop_demand_timer` (várias linhas, E03, MCP-32), `mark_all_read` (já devolve a contagem), `update_notification_preferences` (várias chaves), `reschedule_demand` e criações. Não foram tocadas.

## Decisões

- **Sem migração.** A lixeira, a expiração e a regra "só apaga o que está na lixeira" já existem no banco.
- **Mudança de contrato em `delete_demand`, de propósito**: `confirm_title` é obrigatório, `permanent` é opcional, o padrão passou a ser a lixeira e o título da ferramenta deixou de dizer "irreversível". `deleted_id`, `success` e `operation` continuam.
- **Repetição de exclusão definitiva** devolve a recusa genérica, não "já aplicado": depois de apagada, a linha é indistinguível de uma que nunca existiu ou é invisível, e afirmar o contrário revelaria existência.
- **Recusa com `NOT_FOUND`** para "nenhuma linha afetada", com texto que cobre inexistente, invisível e sem permissão.
- **Demais ferramentas**: só a conferência do efeito foi acrescentada; regras próprias de cada uma ficam nas issues delas.

## Respostas (sanitizadas)

Sucesso — primeira exclusão:

```json
{ "success": true, "operation": "delete", "deleted_id": "<id>", "effect": "confirmed",
  "mode": "trash", "restorable_until": "2027-01-27T15:00:00.000Z" }
```

Repetição — mesma chamada de novo (nada é gravado):

```json
{ "success": true, "operation": "delete", "deleted_id": "<id>", "effect": "already_applied",
  "mode": "trash", "restorable_until": "2027-01-27T15:00:00.000Z" }
```

Ausência de efeito — alvo inexistente, invisível ou gravação recusada pela política (resposta idêntica):

```json
{ "success": false, "error_code": "NOT_FOUND", "effect": "none",
  "detail": "Nenhuma alteração foi feita: a demanda não existe, não está visível para sua conta ou a ação não é permitida para você.",
  "hint": "Nenhum dado foi alterado. Não repita a chamada automaticamente." }
```

Confirmação que não identifica o recurso:

```json
{ "success": false, "error_code": "VALIDATION",
  "detail": "confirm_title não corresponde ao título atual desta demanda. Nada foi excluído." }
```

## Conferência no banco, políticas reais (28/12/2026)

Uma única operação criou equipe, quadro e duas demandas fictícias, executou as gravações em nome de uma conta integrante e de uma conta de fora e terminou com erro proposital, que devolve os números e desfaz tudo. Conferido depois: 0 equipes, 0 quadros e 0 demandas `MCP-08`. Nenhuma notificação enviada.

| Passo | Conta | Linhas afetadas |
| --- | --- | --- |
| Ler a demanda | de fora | 0 |
| Enviar para a lixeira | de fora | 0 |
| Excluir | de fora | 0 |
| Ler a demanda | integrante | 1 |
| Exclusão direta de demanda ativa (caminho antigo) | integrante | **0, sem erro** — a demanda continuou existindo |
| Enviar para a lixeira | integrante | 1 (expira em 30 dias) |
| Enviar para a lixeira de novo | integrante | 0 |
| Excluir em definitivo, da lixeira | integrante | 1 |
| Excluir em definitivo de novo | integrante | 0 |
| Excluir em definitivo o que não está na lixeira | integrante | 0 |

## Testes

- Linha de base: 37 dos 61 testes novos falharam (os 24 que passavam são os de caminho feliz e os da própria função).
- Depois: 61/61 (`tools/demands/delete.test.ts` e `_shared/effect.test.ts`); pasta do MCP 128/128; suíte do projeto 820/820.
- Suíte da revisão: 3 controles, **E01**, E05, E07 e E10 passam; E02, E03, E04, E06, E08 e E09 seguem nas issues pendentes. A chamada de E01 ganhou `confirm_title` para continuar exercitando a ausência de linha afetada (e não a validação de entrada); roteiro simulado e asserção são os originais.
- Trava P0: 12/12, agora com sete rotas restritas e um caso para `delete_demand` liberada. Build OK. Manifesto regenerado pelo extrator oficial: 101 ferramentas.

## Pendências

- Servidor publicado: não chamado nem atualizado. Após publicação autorizada, repetir com OAuth de teste em quadro fictício: excluir, repetir, alvo de outra equipe e exclusão definitiva.
- A conferência no banco executou as gravações em nome das contas direto no banco; a chamada pela ferramenta com token real não foi exercitada.
- As exclusões das outras tabelas foram verificadas só com banco simulado; cada uma tem issue própria.
- Clientes que já chamavam `delete_demand` sem `confirm_title` passam a receber erro de validação.

## Reversão

`git revert` do commit da MCP-08, `bun run build` e regerar o manifesto pelo extrator oficial. Não há migração nem dado a desfazer. Para suspender só `delete_demand` sem reverter: devolver a entrada a `RESTRICTED_TOOLS` em `_shared/restrictions.ts`.
