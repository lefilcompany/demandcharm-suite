# MCP-16 — Respostas estruturadas e falhas padronizadas

Data: 28/12/2026 · Dependência: MCP-15 (concluída) · Sem migração · Nada foi gravado no banco.

## Comparação das três camadas (antes)

| Camada | O que acontecia |
|---|---|
| Handler | Sucesso com envelope; erro com `error_code`, `user_message`, `recovery_options`. Sem `request_id` nem `retryable`. `DB_ERROR` sempre sugeria "Tentar novamente em instantes" e levava o texto do banco (SQL, nomes de tabela, restrições). Exceção virava só o texto "tool execution failed". |
| JSON-RPC (servidor MCP) | Nenhuma das 101 ferramentas publicava `outputSchema`. Argumento fora do esquema de entrada e ferramenta inexistente voltam como `isError` com texto `MCP error -32602`, sem conteúdo estruturado. |
| Cliente / conector | **Causa da divergência de códigos:** o cliente padrão do protocolo confere o conteúdo estruturado com o `outputSchema` também quando `isError` é verdadeiro. Se o erro de negócio não couber no esquema publicado, o cliente descarta a resposta e devolve `-32602`, que conectores mostram como `INVALID_ARGUMENT` — enquanto o texto do handler dizia `DB_ERROR`. Reproduzido em teste com cliente e servidor reais em memória. |

## O que foi feito

| Item | Onde |
|---|---|
| Contrato de saída por família para as 101 ferramentas | `src/lib/mcp/contracts.ts` |
| Conferência em toda chamada: sucesso contra o contrato exato; falha sempre como erro de negócio completo; `request_id`; exceção e retorno vazio tratados | `_shared/contract.ts` (`withContract`, aplicado no registro em `index.ts`) |
| Erro de negócio com `domain_code`, `message`, `guidance`, `request_id`, `retryable`, `partial` (campos antigos mantidos) | `_shared/envelope.ts` |
| Falha persistente sem pedido de repetição; passageira (conexão, concorrência, indisponibilidade) com `retryable: true` | `fromPgError` |
| SQL e nomes internos trocados por texto geral; tokens, chaves, endereços assinados e caminhos ocultados; o original vai só para o registro do servidor, com o `request_id` | `redact`, `isTechnical`, `finalizeError` |
| `partial` em todo sucesso e todo erro | envelope |
| `board_summary_stats` passou a devolver blocos nomeados (antes repassava o retorno do banco inteiro e tinha um erro montado à mão) | `tools/analytics/index.ts` |
| `delete_attachment`: só a pendência de retomada pede repetição | `tools/attachments/index.ts` |
| Inventário das respostas de sucesso pelo compilador | `e2e/mcp/contrato-saida.mjs` |

### Decisões

- **`domain_code`**: adotado, igual a `error_code`. É o nome estável do código do SoMA+ quando o conector troca o código externo pela taxonomia dele.
- **Esquema publicado aceita sucesso e erro**: por causa da conferência do cliente em erros, o `outputSchema` de cada ferramenta lista as chaves do sucesso e as do erro, tipadas e sem chave extra; só `source`, `generated_at` e `partial` são obrigatórias nas duas formas. A exigência de presença (contrato exato) é conferida no servidor antes de a resposta sair. A alternativa — erro sem conteúdo estruturado — quebraria quem lê `error_code` hoje (o caso E10 da revisão lê).
- **`request_id` no sucesso fica em `meta.request_id`**: `respond_to_request` já devolve `request_id` como o ID da solicitação. No erro, `request_id` fica no topo, como pede o critério.
- **Resposta de sucesso fora do contrato é retida** e vira `INTERNAL_ERROR` (código novo), com aviso de que a operação pode ter sido concluída e orientação de consultar antes de repetir.
- **Texto compatível**: a primeira linha do erro continua `CÓDIGO: detalhe`; uma segunda linha traz `request_id`, `retryable` e a primeira orientação. No sucesso, o texto continua sendo o JSON do conteúdo estruturado.
- **Erro de protocolo × erro de negócio**: erro de negócio sempre tem `domain_code`; erro de protocolo (argumento fora do esquema de entrada, ferramenta inexistente, conexão) é respondido pelo servidor MCP antes do handler e não tem conteúdo estruturado.

## Exemplos (dados fictícios)

### 1. Catálogo — `tools/list`

101 ferramentas, 101 com `outputSchema` (antes: 0). `list_boards`: `additionalProperties: false`, obrigatórias ["source", "generated_at", "partial"], chaves: source, generated_at, open_url, warnings, partial, meta, boards, count, success, error_code, domain_code, message, user_message, detail, guidance, recovery_options, hint, retryable, request_id, effect, attachment_id, failed_step, steps, resume.

### 2. Sucesso — handler e JSON-RPC iguais; o cliente conferiu com o esquema

```json
{
 "source": "soma",
 "generated_at": "2026-12-28T15:33:12.800Z",
 "open_url": null,
 "warnings": [
  "O SoMA+ não possui arquivamento de quadros; include_archived não altera o resultado."
 ],
 "partial": false,
 "boards": "[1 registro(s) fictício(s)]",
 "count": 1,
 "meta": {
  "request_id": "a5cac7f5-4dc7-4fbc-ab50-5b9c4249df6c"
 }
}
```

### 3. Erro de negócio — banco devolveu `42703 column "x" of relation "boards" does not exist`

```json
{
 "isError": true,
 "content": [
  {
   "type": "text",
   "text": "DB_ERROR: O SoMA+ não conseguiu concluir a operação. A falha é persistente: repetir a mesma chamada não resolve."
  },
  {
   "type": "text",
   "text": "request_id: 4fb5faca-51ab-4278-90fe-9ea7eeb86364 · retryable: false · Não repetir a mesma chamada"
  }
 ],
 "structuredContent": {
  "success": false,
  "error_code": "DB_ERROR",
  "domain_code": "DB_ERROR",
  "message": "O SoMA+ não conseguiu concluir a operação.",
  "user_message": "O SoMA+ não conseguiu concluir a operação.",
  "detail": "O SoMA+ não conseguiu concluir a operação. A falha é persistente: repetir a mesma chamada não resolve.",
  "guidance": [
   "Não repetir a mesma chamada",
   "Informar o request_id ao suporte do SoMA+"
  ],
  "recovery_options": [
   "Não repetir a mesma chamada",
   "Informar o request_id ao suporte do SoMA+"
  ],
  "hint": "Não repita a mesma chamada automaticamente.",
  "retryable": false,
  "request_id": "4fb5faca-51ab-4278-90fe-9ea7eeb86364",
  "partial": false,
  "source": "soma",
  "generated_at": "2026-12-28T15:33:12.804Z"
 }
}
```

Registro do servidor (não sai na resposta): `{"event":"mcp.tool_failure","request_id":"…","tool":"list_boards","domain_code":"DB_ERROR","retryable":false,"raw":"42703 column …"}`.

### 4. Erro de protocolo — argumento fora do esquema de entrada (o handler não é chamado)

```json
{
 "isError": true,
 "content": [
  {
   "type": "text",
   "text": "MCP error -32602: Input validation error: Invalid arguments for tool list_boards: [\n  {\n    \"validation\": \"uuid\",\n    \"code\": \"invalid_string\",\n    \"message\": \"Invalid uuid\",\n    \"path\": [\n      \"team_id\"\n    ]\n  }\n]"
  }
 ],
 "structuredContent": "(ausente)"
}
```

### 5. Erro de protocolo — ferramenta inexistente

```json
{
 "isError": true,
 "content": [
  {
   "type": "text",
   "text": "MCP error -32602: Tool ferramenta_que_nao_existe not found"
  }
 ]
}
```

## Cobertura

Relatório completo em `docs/mcp/MCP-16-cobertura-de-esquemas.md`.

| Verificação | Resultado |
|---|---|
| Ferramentas com contrato de saída | 101 de 101 (manifesto: 101 com `outputSchema`; antes 0) |
| Respostas de sucesso lidas nas fontes e conferidas com o contrato | 104, sem chave não declarada nem declarada à toa |
| Ferramentas que chegam ao sucesso com banco fictício e passam no próprio contrato | 97 de 97 (as outras 4 só respondem `UNSUPPORTED`) |
| Falha do banco em cada uma das 101 | erro de negócio completo, sem texto do banco |
| 101 ferramentas pelo cliente real do protocolo, sucesso e falha | nenhuma resposta recusada pelo cliente |

## Critérios de aceite

| Critério | Resultado |
|---|---|
| Cada ferramenta ativa tem contrato de sucesso verificável | **Atendido** — 101 contratos; 97 exercitados até o sucesso com dados fictícios; 4 indisponíveis por definição |
| Tratamento de falha aplicável; erro de negócio com `isError`, código, mensagem, orientação, `request_id` e `retryable` | **Atendido** — contrato único de erro conferido em toda falha, inclusive exceção, retorno vazio e ferramenta suspensa |
| Falha persistente não induz repetição | **Atendido** — `retryable: false`, orientação sem "tentar novamente"; só falha passageira e pendência de retomada pedem repetição |
| Dados parciais são identificados | **Atendido** — `partial` em todo sucesso e erro; `PARTIAL_RESULT` mantém `steps` e `resume` |
| SQL, caminhos privados e tokens fora da mensagem | **Atendido nos testes** — cinco formas de vazamento cobertas; o original fica só no registro do servidor, sem token |
| Comparação handler, JSON-RPC e conector | **Atendido para handler e JSON-RPC** (cliente e servidor reais em memória). **Não exercitado:** um conector real (ChatGPT, Claude) contra o servidor publicado, com OAuth — não confirmo como cada conector exibe `domain_code` |

## Testes

`bunx vitest run` — 127 arquivos, 960 testes, 0 falhas (27 novos: `_shared/contract.test.ts` 13, `contracts.test.ts` 6, `protocol.test.ts` 8).
Suíte da revisão — 10 de 13 (3 controles, E01, E02, E05, E07, E08, E09, E10); E03, E04, E06 seguem rastreadas. Trava — 14 de 14. Build OK. Manifesto: 101 ferramentas.

## Mudanças visíveis para quem já usa

- Todo sucesso ganha `partial` e `meta.request_id`; todo erro ganha `domain_code`, `message`, `guidance`, `retryable`, `request_id`, `partial` e uma segunda linha de texto.
- `detail` de falha do banco deixa de trazer o texto do banco.
- `DB_ERROR` deixa de sugerir "Tentar novamente em instantes", salvo falha passageira.
- `board_summary_stats`: mesmos blocos de antes; um bloco novo que o banco passe a devolver só aparece depois de entrar no contrato.
- Código novo `INTERNAL_ERROR`.

## Reversão

Sem migração. Reverter o commit devolve o formato anterior. Nada muda no servidor publicado até republicar.

## Pendências

- Servidor publicado e conector real com OAuth de teste: repetir sucesso, erro de negócio e erro de protocolo e registrar o que o conector mostra.
- `user_productivity_stats`, `stop_demand_timer` e `get_demand` ainda engolem falhas de leitura (E03, E04, E06 — issues 32, 41 e 26).
