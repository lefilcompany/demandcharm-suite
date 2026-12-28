# MCP-12 — Criação e exposição de links públicos

## Referência e dependências

- Referência da revisão: `1c864ae2`. Dependências MCP-01 (`2e581bba`, trava) e MCP-08 (`6d708532`, efeito conferido) concluídas.
- `create_demand_share_token` e `list_demand_share_tokens` não tinham mudado desde a referência.
- **Geração conferida no banco:** a coluna `token` é obrigatória, sem valor padrão e sem gatilho. O aplicativo gera o segredo no navegador; o MCP não enviava nenhum. Resultado: toda criação pelo MCP falhava com erro do banco (confirmado com as regras reais). A ferramenta estava suspensa pela trava desde a MCP-01.
- A lista lia todas as colunas, inclusive o segredo de cada link ativo.

## Política do produto (tela de compartilhamento)

- Validades oferecidas: nunca expira (padrão da tela), 1 hora, 24 horas, 7 dias, 30 dias ou data escolhida.
- Um link ativo por demanda: a tela mostra o link existente e só cria outro depois de revogar.
- Ingresso automático desligado por padrão; só administrador ou coordenador do quadro, ou administrador da equipe, pode ligar.
- Quem enxerga a demanda pode compartilhar; a política do banco exige participação no quadro.

## O que mudou — `src/lib/mcp/tools/sharing/index.ts`

### `create_demand_share_token`

- **Segredo gerado no servidor do MCP** (24 bytes aleatórios, mesmo formato do aplicativo) e enviado na gravação.
- **Confirmação do alcance público**: exige `confirm_public_access: true`. Sem ela, nada é consultado.
- **Validade explícita**: `expires_in` (`1h`, `24h`, `7d`, `30d`, `never`) ou `expires_at` futuro, exatamente um. Não há validade implícita; "nunca expira" só quando pedido.
- **Ingresso automático** desligado por padrão. Para ligar: `auto_join_board: true` **e** `confirm_auto_join: true` **e** papel de administrador/coordenador do quadro ou administrador da equipe. Sem a confirmação: recusa. Sem o papel: recusa (a tela, nesse caso, grava desligado em silêncio).
- **Um link ativo por demanda**: havendo link ativo, recusa com o ID e a validade dele e a instrução de revogar. O endereço existente não é exibido.
- Lê a demanda com as políticas da conta antes de tudo: invisível e inexistente recebem a mesma recusa.
- **O segredo só sai na resposta de criação**, dentro de `share_url`. A gravação pede de volta só metadados; erros do banco passam por um filtro que remove o segredo; o código do MCP não escreve em log.

### `list_demand_share_tokens`

- Lê apenas `id, demand_id, created_by, created_at, expires_at, is_active, auto_join_board` e acrescenta `state` (`active`, `expired`, `revoked`). A coluna do segredo nunca é pedida ao banco.
- Confere antes se a conta enxerga a demanda.

`revoke_demand_share_token` não foi tocada (fora das ferramentas da issue).

## Amostras (valores reutilizáveis ocultados)

Criação:

```json
{ "success": true, "operation": "create", "effect": "confirmed",
  "token": { "id": "<id>", "demand_id": "<demanda>", "created_by": "<conta>", "created_at": "2026-12-28T15:00:00.000Z",
    "expires_at": "2027-01-04T15:00:00.000Z", "is_active": true, "auto_join_board": false, "state": "active" },
  "share_url": "https://<aplicativo>/shared/[oculto]",
  "warnings": ["Qualquer pessoa com este link vê a demanda sem login. O endereço só aparece nesta resposta: entregue-o ao usuário e não o guarde."] }
```

Lista:

```json
{ "tokens": [
  { "id": "<id 1>", "demand_id": "<demanda>", "created_by": "<conta>", "created_at": "…", "expires_at": null, "is_active": true, "auto_join_board": false, "state": "active" },
  { "id": "<id 2>", "…": "…", "expires_at": "2026-12-10T12:00:00.000Z", "is_active": true, "state": "expired" },
  { "id": "<id 3>", "…": "…", "is_active": false, "auto_join_board": true, "state": "revoked" } ], "count": 3 }
```

Sem confirmação do alcance público:

```json
{ "success": false, "error_code": "VALIDATION",
  "detail": "Um link público deixa qualquer pessoa com o endereço ver a demanda sem login. Confirme com o usuário e repita com confirm_public_access: true. Nenhum link foi criado." }
```

Ingresso automático sem confirmação: `VALIDATION` citando `confirm_auto_join`. Sem papel: `PERMISSION_DENIED`. Já existe link ativo: `VALIDATION` com o ID e a validade, sem o endereço.

## Conferência no banco, regras reais (28/12/2026)

Uma única operação numa demanda da equipe de testes, em nome de um administrador do quadro, de um solicitante que não enxerga a demanda e de uma conta de fora, terminou com erro proposital, que devolve os números e desfaz tudo. Conferido depois: 0 links fictícios.

| Passo | Conta | Resultado |
| --- | --- | --- |
| Gravar link sem segredo (caminho antigo do MCP) | administrador | erro do banco: coluna obrigatória |
| Gravar link com segredo e validade de 7 dias | administrador | 1 linha; ingresso automático desligado |
| Validar link ativo / link expirado | — | 1 / 0 — o expirado não abre |
| Ler demanda e links | solicitante | 0 / 0 |
| Emitir link | solicitante | recusado pela política |
| Ler links / emitir link | de fora | 0 / recusado pela política |
| Ingresso automático com a opção desligada | de fora | recusado: desligado |
| Ingresso automático por link expirado | de fora | recusado: link inválido |

## Testes

- Linha de base: 15 dos 17 testes novos falharam antes da mudança.
- Depois: `tools/sharing/share.test.ts` 17/17 (inclui cada validade, ingresso automático, segredo fora de erros e da lista); pasta do MCP 210/210; suíte do projeto completa.
- Suíte da revisão: os mesmos 9 de 13 (não há caso para estas ferramentas).
- Trava: 12/12, com quatro rotas restritas e um caso para `create_demand_share_token` liberada. Build OK. Manifesto regenerado pelo extrator oficial: 101 ferramentas.

## Decisões

- **Sem migração.** O segredo é gerado no servidor do MCP; o banco continua igual.
- **Validade sem padrão implícito**: a tela tem "nunca expira" como padrão; no MCP quem chama precisa escolher, e "nunca" exige pedido explícito.
- **30 dias contados como 30 × 24 h** (a tela soma um mês de calendário).
- **Um link ativo por demanda**, em vez de devolver o existente: o endereço existente não pode ser lido de novo.
- **Contrato**: `token` na resposta de criação passou a ser só metadados; o endereço vem em `share_url`. A lista perdeu a coluna do segredo. A criação nunca funcionou no MCP, então não havia uso a preservar.

## Pendências (não marcadas como atendidas)

- Servidor publicado: não chamado nem atualizado. Após publicação autorizada, repetir com OAuth de teste: emitir, abrir o link sem login, listar, deixar expirar.
- A conferência no banco gravou os links direto no banco em nome das contas; a chamada pela ferramenta com token real não foi exercitada.
- Logs: o código do MCP não registra nada, mas os registros da plataforma para a função publicada não puderam ser inspecionados sem publicação.
- O ingresso automático efetivo (uma conta da equipe entrando no quadro pelo link) não foi exercitado no banco real; só as recusas.
- Fora do MCP: a tela do aplicativo lê o segredo para montar o link (necessário para copiar) e a política do banco permite a qualquer participante do quadro ler os links das demandas que enxerga.

## Reversão

`git revert` do commit da MCP-12, `bun run build` e regerar o manifesto pelo extrator oficial. Não há migração nem dado a desfazer. Para suspender só `create_demand_share_token` sem reverter: devolver a entrada a `RESTRICTED_TOOLS` em `_shared/restrictions.ts`.
