# MCP-10 — Prazo original protegido e edição de demandas

## Referência e dependências

- Referência da revisão: `1c864ae2`. Dependência MCP-08 concluída em `6d708532` (`_shared/effect.ts`: `affectedRow`, `noEffect`).
- `update_demand` não tinha mudado desde a referência: gravava direto o que recebesse (inclusive `due_date: null` ou outra data) e respondia sucesso com `demand: null`. Estava suspensa pela trava desde a MCP-01.
- No aplicativo (`DemandEditForm.tsx`, `useDemands.ts`): o prazo é obrigatório, mudar um prazo existente exige justificativa e vai pela função `reschedule_demand`; os outros campos vão por edição comum.
- No banco, já existiam e continuam iguais: o prazo inicial congelado (`original_due_date`), o registro automático de toda mudança de `due_date` e a normalização para o fim do dia. O que faltava era a regra **antes** da gravação: uma edição direta de `due_date` entra no histórico **sem motivo**.

## O que mudou

### Regra única — `src/lib/mcp/tools/demands/deadline.ts`

| Pedido | Decisão |
| --- | --- |
| sem `due_date` | prazo intocado |
| `due_date` igual ao dia do prazo atual | não é mudança; nada é registrado |
| `due_date: null` em demanda com prazo | recusa `VALIDATION` (prazo obrigatório) |
| outra data, sem `due_date_reason` (mínimo 3 caracteres) | recusa `VALIDATION`, com instrução para informar o motivo ou usar `reschedule_demand` |
| outra data, com `due_date_reason` | função de negócio `reschedule_demand` (um evento de histórico, com o motivo) |
| primeira data em demanda sem prazo | edição comum, sem justificativa (igual ao aplicativo) |

A decisão acontece antes de qualquer gravação: uma recusa de prazo não altera título, descrição, prioridade nem serviço do mesmo pedido.

### `update_demand`

- Lê a demanda com as políticas da conta antes de tudo: invisível e inexistente recebem a mesma recusa (`NOT_FOUND`, `effect: "none"`).
- Novo parâmetro opcional `due_date_reason`.
- Mudança de prazo justificada precisa vir **sozinha** (só `due_date` + `due_date_reason`). Junto com outros campos, o pedido é recusado com a instrução de fazer duas chamadas — são duas operações no banco e, sem uma função nova, uma falha na segunda deixaria gravação parcial.
- Edição comum: grava só os campos que mudam, pede a linha de volta e devolve o registro atualizado (`effect: "confirmed"`); sem linha, recusa. Se nada muda, `effect: "already_applied"` sem gravar.
- `priority` passou a ser convertida para o valor do banco (`high` → `alta`), como em `create_demand`; antes o banco recusaria o valor do contrato.
- `original_due_date` nunca é enviado.
- Saiu da trava (`RESTRICTED_TOOLS`). Restam seis entradas.

### `reschedule_demand`

- Usa o mesmo caminho (`callReschedule`).
- **Achado no banco:** a função `reschedule_demand` roda com privilégio próprio e só confere se a conta participa do quadro. Um solicitante, que não enxerga a demanda de outra pessoa (lê 0 linhas, edita 0 linhas), conseguiu mudar o prazo dela pela função. A ferramenta agora lê a demanda com as políticas da conta antes de chamar a função; sem leitura, recusa genérica.
- A mesma data do prazo atual devolve `already_applied` (antes: sucesso sem evento).
- Recusa da função ("não encontrada" / "sem permissão") vira a recusa genérica, igual nos dois casos.

## Respostas (sanitizadas)

Edição válida:

```json
{ "success": true, "operation": "update", "effect": "confirmed",
  "demand": { "id": "<id>", "title": "Novo título fictício", "due_date": "2027-01-20T23:59:59+00:00", "original_due_date": "2027-01-10T23:59:59+00:00" } }
```

Edição mista com prazo sem motivo (nada gravado):

```json
{ "success": false, "error_code": "VALIDATION",
  "detail": "Mudar o prazo exige justificativa. Informe due_date_reason (mínimo de 3 caracteres) junto com due_date, ou use reschedule_demand. Nada foi alterado, nem os outros campos deste pedido." }
```

Limpeza de prazo (nada gravado):

```json
{ "success": false, "error_code": "VALIDATION",
  "detail": "O prazo é obrigatório e não pode ser removido. Nada foi alterado, nem os outros campos deste pedido." }
```

Mudança justificada:

```json
{ "success": true, "operation": "update", "effect": "confirmed",
  "demand": { "id": "<id>", "due_date": "2027-02-15T23:59:59+00:00", "original_due_date": "2027-01-10T23:59:59+00:00" },
  "deadline": { "previous_due_date": "2027-01-20T23:59:59+00:00", "new_due_date": "2027-02-15T23:59:59+00:00",
    "original_due_date": "2027-01-10T23:59:59+00:00", "reason": "Cliente pediu mais prazo", "reschedule_count": 2 } }
```

Histórico no teste de edição mista (banco simulado com os gatilhos do produto):

| Momento | Eventos | Motivos |
| --- | --- | --- |
| Antes | 1 | "Mudança anterior" |
| Depois da edição mista recusada | 1 | igual; título, prioridade e prazo iguais |
| Depois da mudança justificada | 2 | + "Cliente pediu mais prazo" |

## Conferência no banco, regras reais (28/12/2026)

Uma única operação, em uma demanda da equipe de testes, executou as gravações em nome de um administrador do quadro, de um solicitante e de uma conta de fora e terminou com erro proposital, que devolve os números e desfaz tudo. Conferido depois: título, prazo e prazo inicial iguais e 0 eventos de histórico.

| Passo | Conta | Resultado |
| --- | --- | --- |
| Histórico antes | administrador | 0 eventos |
| Editar só o título | administrador | 1 linha; histórico 0 |
| Mudar `due_date` direto (caminho antigo) | administrador | 1 linha; histórico 1, **evento sem motivo** |
| `reschedule_demand` com motivo | administrador | histórico 2; exatamente 1 evento com o motivo; prazo no fim do dia pedido |
| Prazo inicial | administrador | preservado; tentativa de reescrever `original_due_date` não alterou |
| Gravar a mesma data | administrador | histórico continua 2 |
| Ler / editar a demanda | solicitante | 0 / 0 linhas |
| `reschedule_demand` | solicitante | **passou** (achado acima; a ferramenta agora barra antes) |
| Ler / editar / `reschedule_demand` | de fora | 0 / 0 / recusado pela função |

## Testes

- Linha de base: 17 dos 21 testes novos falharam antes da mudança.
- Depois: `tools/demands/update.test.ts` 23/23; pasta do MCP 171/171; suíte do projeto completa.
- Suíte da revisão: 3 controles, E01, **E02**, E05, E07, E08 e E10 passam; E03, E04, E06 e E09 seguem nas issues pendentes. O roteiro do controle de prazo ganhou a leitura prévia e a asserção passou a olhar a chamada da função (valor esperado original). E02 não foi tocado.
- Trava: 12/12, com seis rotas restritas e um caso para `update_demand` liberada. Build OK. Manifesto regenerado pelo extrator oficial: 101 ferramentas.

## Decisões

- **Sem migração.** Toda a proteção do prazo inicial e o histórico já estão no banco.
- **Prazo justificado em chamada própria**, em vez de gravar em duas etapas no mesmo pedido: evita estado parcial e garante um único evento. Gravar tudo junto exigiria uma função nova no banco.
- **Primeiro prazo sem justificativa**, como no aplicativo.
- **Mudança aditiva de contrato**: `due_date_reason` (novo, opcional), `effect` e `deadline` na resposta. Pedidos que mudavam ou limpavam prazo sem motivo passam a ser recusados — é o objetivo da issue.

## Pendências (não marcadas como atendidas)

- Servidor publicado: não chamado nem atualizado. Após publicação autorizada, repetir com OAuth de teste: edição mista recusada, mudança justificada (um evento) e solicitante sem acesso.
- A conferência no banco executou as gravações direto no banco em nome das contas; a chamada pela ferramenta com token real não foi exercitada.
- A função `reschedule_demand` do banco continua aceitando o solicitante quando chamada fora do MCP (o aplicativo usa a mesma função). Corrigir na origem exige migração e decisão do responsável.
- Em demanda sem prazo, a primeira data entra no histórico do banco sem motivo (comportamento atual do produto).

## Reversão

`git revert` do commit da MCP-10, `bun run build` e regerar o manifesto pelo extrator oficial. Não há migração nem dado a desfazer. Para suspender só `update_demand` sem reverter: devolver a entrada a `RESTRICTED_TOOLS` em `_shared/restrictions.ts`.
