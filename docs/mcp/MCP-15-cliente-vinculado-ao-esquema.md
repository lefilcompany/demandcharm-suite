# MCP-15 — Cliente vinculado ao esquema do banco

Data: 28/12/2026 · Dependência: MCP-01 (conferida) · Sem migração · Nada foi gravado no banco.

## O que havia

`_shared/supabase.ts` devolvia um cliente genérico (`SupabaseClient` sem esquema). Nome de tabela, coluna,
relação e parâmetro de função eram só texto: o compilador aceitava qualquer coisa e o erro só aparecia
na chamada real. Havia ainda 56 conversões (`as any`, `as unknown as`, `: any`) nas fontes, boa parte
sobre resultados de consulta.

## O que foi feito

| Item | Onde |
|---|---|
| Tipos gerados de novo a partir do banco (único ambiente; é o esquema migrado) — **0 diferenças** | `src/integrations/supabase/types.ts` |
| `createClient<McpDatabase>` e tipo `Db`; atalhos `Row`, `Insert`, `Update`, `RpcArgs`, `RpcReturns`, `Enum` | `_shared/supabase.ts` |
| Funções da MCP-09 ainda não instaladas declaradas com a assinatura do arquivo da migração; trava de compilação avisa quando forem instaladas (apagar a entrada) | `_shared/supabase.ts` (`PendingFunctions`, `PendingStillPending`) |
| `applyState` confere tabela, colunas do filtro e campos gravados com o esquema | `_shared/effect.ts` |
| Ajudantes de leitura recebem `Db` | `demands/deadline.ts`, `analytics/deadlines.ts`, `analytics/snapshot.ts` |
| `definedOnly` (substitui o apagar-indefinidos com `as any`) e `PRIORITY_DB` compartilhado | `_shared/zod-common.ts` |
| `jsonObject` para retorno `Json` de função (no lugar de `data as any`) | `_shared/json.ts` |
| Conversões sobre resultados de consulta retiradas: de 56 para 9 (nenhuma sobre linha de tabela, exceto as duas funções genéricas abaixo) | 14 arquivos de ferramentas |
| Exemplo controlado de erros de contrato | `_shared/schema-contract.typecheck.ts` |
| Inventário das consultas pelo compilador + conferência no banco | `e2e/mcp/contrato-esquema.mjs` |

Conversões que ficaram, e por quê: o interior de `applyState` (tabela genérica; a assinatura é que confere),
a linha de `readDemandRows` (projeção recebida como texto), `withRestriction` (envolve qualquer handler),
uma resposta de erro montada à mão em `analytics/index.ts` e o formulário de reunião em `requests` — as três
últimas não tocam o banco. As duas projeções recebidas como texto são lidas em cada chamada pelo inventário
e conferidas no banco.

## Erros de contrato que a tipagem revelou (corrigidos)

| Ferramenta | Erro | Efeito antes | Correção |
|---|---|---|---|
| `get_plan_limits` | lia `plans.max_team_members`, que não existe (a coluna é `max_members`) | falhava sempre | lê `max_members` com o nome que a ferramenta já prometia |
| `create_recurring_demand` | não enviava `next_run_date`, obrigatório e sem padrão | falhava sempre | calcula a próxima execução com a mesma função da tela (movida, sem alteração, para `src/lib/recurrence.ts`) e grava a prioridade no valor do banco |
| `list_services` | `parent_id` informado ia para o filtro `is`, que só aceita nulo | falhava ao filtrar por pasta | ID usa igualdade; nulo usa `is` |
| `update_demand`, `update_profile` | gravação montada como mapa aberto de chaves | qualquer nome de campo passava | campos explícitos com o tipo da tabela |
| `create_demand`, `assign_demand` | funções sem assinatura | parâmetro errado passaria | assinatura declarada |

## Critérios de aceite

| Critério | Resultado |
|---|---|
| O typecheck detecta campo de gravação ou parâmetro de função inexistente em exemplo controlado | **Atendido** — 13 erros acusados (campo de gravação, campo obrigatório, parâmetro, função, tabela, filtro, coluna e relação na projeção, `applyState`); se o cliente voltar a ser genérico, a compilação falha |
| O código válido compila sem ampliar permissões | **Atendido** — 0 erros; nenhuma política, função ou chave foi alterada; o cliente continua usando o token da conta |
| A integração valida relações e projeções críticas contra banco migrado | **Atendido para projeções e relações** — 115 projeções (67 distintas) aceitas pelo banco, com dois controles negativos recusados (coluna e relação inexistentes); parâmetros das 9 funções instaladas iguais aos do banco. **Não exercitado:** execução dos handlers corrigidos com sessão real (as contas de teste da MCP-14 foram removidas) |
| A geração de tipos não deixa diferenças inesperadas | **Atendido** — 0 linhas de diferença; a única diferença esperada (duas funções pendentes) fica declarada à parte e travada |

## Como repetir

```
tsgo -b --noEmit                              # compilação, inclui o exemplo controlado
node e2e/mcp/contrato-esquema.mjs --live      # inventário + banco (sem sessão, limite 0: nenhuma linha lida)
bunx vitest run src/lib/mcp                   # 241 testes
node --test e2e/mcp/testes-mcp-soma.mjs       # suíte da revisão
node --test e2e/mcp/restricoes-p0.test.mjs    # trava
```

## Reversão

Sem migração e sem mudança no banco. Reverter o commit devolve o cliente genérico; as três correções de
consulta voltam a falhar como antes. Nada muda no servidor publicado até republicar.

## Achado fora do escopo (não alterado)

`create_template`, `update_template`, `update_recurring_demand` e `create_demand_request` gravam a
prioridade como chega (`low`, `medium`…), enquanto o banco e a tela usam `baixa`, `média`, `alta`,
`urgente`. O tipo da coluna é texto livre, então o compilador não vê. Precisa de decisão e de issue própria.

## Pendências

- Servidor publicado: só muda ao republicar.
- Handlers corrigidos (`get_plan_limits`, `create_recurring_demand`, `list_services`) com sessão real de teste.
- Quando a migração da MCP-09 for instalada: gerar os tipos e apagar `PendingFunctions`.

Log: `docs/mcp/MCP-15-log-compilacao.txt`.
