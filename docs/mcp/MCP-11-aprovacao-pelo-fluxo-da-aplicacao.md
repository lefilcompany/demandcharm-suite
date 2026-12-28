# MCP-11 — Aprovação de solicitações pelo fluxo da aplicação

## Referência e dependências

- Referência da revisão: `1c864ae2`. Dependências: MCP-08 (`6d708532`, efeito conferido) concluída; MCP-09 (`c7b0e12d`) com o código pronto e a migração preparada, **não instalada**. Esta issue não depende das funções da MCP-09: a aprovação usa a função `approve_demand_request`, que já existe no banco e é a mesma do aplicativo.
- `respond_to_request` não tinha mudado desde a referência: só alterava o status da solicitação. "Aprovar" deixava a solicitação aprovada **sem demanda**, sem subdemandas e sem anexos, e respondia sucesso mesmo com retorno nulo. Estava suspensa pela trava desde a MCP-01.

## Comparação: interface × MCP

| Situação | Interface (`useDemandRequests.ts`, `DemandRequests.tsx`) | MCP antes | MCP agora |
| --- | --- | --- | --- |
| Aprovação comum | `approve_demand_request` cria demanda, subdemandas, dependências e anexos e marca a solicitação, tudo junto; exige `parent_id` na resposta | só mudava o status; nenhuma demanda | mesma função; só confirma com `parent_id`; devolve `subdemand_ids` |
| Responsáveis e prazo | opcionais na tela | não recebia | `responsible_user_id` obrigatório e do quadro; `follower_user_ids` e `due_date` opcionais |
| Reunião | confere `get_request_meeting_readiness`; recusa se o solicitante não conectou o Google Calendar; registra a reunião com `upsert_demand_meeting` quando há data; depois envia à agenda | ignorava | mesma conferência antes de aprovar, com orientação; exige `due_date`; registra a reunião no horário do plano; envio à agenda fica com o aplicativo |
| Repetição | a função devolve a mesma demanda (`already_approved`) | regravava o status | mesmo `parent_id`, mesmas subdemandas (lidas das filhas), `effect: "already_applied"`; não cria outra reunião |
| Falha na criação | a função desfaz tudo; solicitação segue pendente | não se aplicava | erro com "nenhuma demanda foi criada"; solicitação pendente |
| Devolver | atualização com motivo; sem linha de volta = erro de permissão | sucesso com retorno nulo | motivo obrigatório (3+), só de pendente, linha conferida, `already_applied` na repetição |
| Rejeitar | não existe na tela (só o filtro "Rejeitadas") | sucesso com retorno nulo | igual a devolver; nunca cria demanda |

Diferenças propositais em relação à tela: responsável obrigatório (regra do produto: toda demanda tem ao menos um responsável) e data obrigatória para reunião (sem data a tela aprova e simplesmente não cria a reunião).

## O que mudou — `src/lib/mcp/tools/requests/index.ts`

- Lê a solicitação com as políticas da conta antes de tudo: invisível e inexistente recebem a mesma recusa (`NOT_FOUND`, `effect: "none"`).
- **Aprovar**: valida status pendente, quadro vinculado, responsável e participação no quadro; para reunião, confere os requisitos; chama `approve_demand_request` uma única vez; sem `parent_id`, erro. Erros da função saem com o texto "A solicitação continua como estava e nenhuma demanda foi criada".
- **Reunião**: horário calculado com o mesmo utilitário da tela (`src/lib/meetingUtils.ts`). Se o registro da reunião falhar depois da aprovação, a resposta avisa (`meeting.scheduled: false`) e a repetição da mesma chamada completa só o que faltou.
- **Rejeitar/devolver**: gravação condicionada a `status = pending`, linha de volta obrigatória. Quem pediu só responde à própria solicitação se for administrador ou coordenador do quadro ou da equipe.
- Parâmetros novos, opcionais no esquema: `due_date`, `responsible_user_id`, `follower_user_ids`. Resposta: `effect`, `status`, `parent_id`, `subdemand_ids`, `meeting`, `demand_created`, além de `request`.
- Saiu da trava (`RESTRICTED_TOOLS`). Restam cinco entradas.

## Respostas (sanitizadas)

Aprovação comum:

```json
{ "success": true, "operation": "update", "effect": "confirmed", "request_id": "<id>", "status": "approved",
  "parent_id": "<demanda>", "subdemand_ids": ["<sub 1>", "<sub 2>"], "meeting": null }
```

Repetição: igual, com `"effect": "already_applied"`, o mesmo `parent_id` e as mesmas subdemandas.

Reunião sem requisito:

```json
{ "success": false, "error_code": "VALIDATION",
  "detail": "O solicitante precisa conectar o Google Calendar antes da aprovação, porque a reunião é criada na agenda dele. A solicitação continua como estava e nenhuma demanda foi criada." }
```

Reunião aprovada:

```json
{ "success": true, "effect": "confirmed", "parent_id": "<demanda>",
  "meeting": { "scheduled": true, "meeting_id": "<id>", "starts_at": "2027-02-10T17:00:00.000Z", "ends_at": "2027-02-10T18:00:00.000Z", "timezone": "America/Recife", "calendar_sync": "pending" },
  "warnings": ["A reunião está registrada, mas ainda não foi enviada ao Google Calendar: abra a demanda no SoMA+ e use o botão Tentar novamente na reunião."] }
```

Recusa (rejeitar ou devolver):

```json
{ "success": true, "operation": "update", "effect": "confirmed", "request_id": "<id>", "status": "rejected", "demand_created": false }
```

Sem justificativa: `VALIDATION`, sem consultar o banco.

## Conferência no banco, regras reais (28/12/2026)

Uma única operação criou quatro solicitações fictícias no quadro da equipe de testes, executou os passos em nome de um administrador do quadro, do solicitante e de uma conta de fora e terminou com erro proposital, que devolve os números e desfaz tudo. Conferido depois: 0 solicitações, 0 demandas e 0 avisos `MCP-11`.

| Passo | Conta | Resultado |
| --- | --- | --- |
| Aprovar (plano com 2 subdemandas) | administrador | demanda + 2 subdemandas; 1 responsável principal; solicitação aprovada e vinculada |
| Aprovar de novo | administrador | mesmo `parent_id`, `already_approved`; 2 filhas no banco; 3 demandas criadas no total |
| Requisitos da solicitação de reunião | administrador | reunião: sim; agenda do solicitante conectada: **não** (o MCP recusaria com orientação) |
| Aprovar com responsável inexistente (falha induzida) | administrador | erro; solicitação **pendente**; 0 demandas |
| Rejeitar com motivo | administrador | 1 linha; 0 demandas |
| Rejeitar de novo (condição pendente) | administrador | 0 linhas |
| Aprovar pela função | solicitante | recusado: sem permissão de aprovador |
| Marcar como aprovada direto (caminho antigo) | solicitante | recusado pela política |
| Devolver a própria solicitação direto | solicitante | **1 linha** — a política permite; o MCP agora recusa para quem não é aprovador |
| Ler / rejeitar / aprovar | de fora | 0 / 0 linhas / recusado |

## Testes

- Linha de base: os 22 testes novos falharam antes da mudança.
- Depois: `tools/requests/respond.test.ts` 22/22; pasta do MCP 193/193; suíte do projeto completa.
- Suíte da revisão: os mesmos 9 de 13 (não há caso para esta ferramenta; E03, E04, E06 e E09 seguem nas issues pendentes).
- Trava: 12/12, com cinco rotas restritas e um caso para `respond_to_request` liberada. Build OK. Manifesto regenerado pelo extrator oficial: 101 ferramentas.

## Decisões

- **Sem migração.** As funções de aprovação e de reunião já existem e são as do aplicativo.
- **Responsável obrigatório** e **data obrigatória para reunião**, mais rígidos que a tela.
- **Envio ao Google Calendar não é feito pelo MCP** (diferença em relação à tela, que envia logo após aprovar): cria um evento real na conta Google do solicitante e não pôde ser validado aqui. A reunião fica registrada como pendente e a resposta orienta a usar "Tentar novamente" na demanda.
- **Rejeitar** continua disponível no MCP embora a tela só devolva; segue as mesmas regras de devolver.
- **Mudança de contrato**: aprovar sem `responsible_user_id` passa a ser recusado.

## Pendências (não marcadas como atendidas)

- Servidor publicado: não chamado nem atualizado. Após publicação autorizada, repetir com OAuth de teste: aprovação comum, repetição, reunião e recusas.
- A conferência no banco executou as funções em nome das contas direto no banco; a chamada pela ferramenta com token real não foi exercitada.
- Reunião com agenda conectada: o registro da reunião (`upsert_demand_meeting`) e o envio ao Google Calendar não foram exercitados no banco real — a equipe de testes não tem agenda conectada. Verificado só com banco simulado.
- Pessoa indisponível (férias) como responsável: a recusa vem do banco e desfaz a aprovação, mas o caso não foi exercitado.

## Reversão

`git revert` do commit da MCP-11, `bun run build` e regerar o manifesto pelo extrator oficial. Não há migração nem dado a desfazer. Para suspender só `respond_to_request` sem reverter: devolver a entrada a `RESTRICTED_TOOLS` em `_shared/restrictions.ts`.
