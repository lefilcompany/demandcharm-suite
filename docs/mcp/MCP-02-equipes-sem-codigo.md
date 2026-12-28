# MCP-02 — consultas de equipe sem código de ingresso

## Referência e escopo

- Referência da revisão: `1c864ae2`.
- Código imediatamente anterior a esta issue: `2e581bba` (MCP-01).
- A falha continuava presente: `list_my_teams` selecionava `access_code` e `get_team` usava `select("*")`.
- Escopo alterado: somente `src/lib/mcp/tools/teams/index.ts`, seu teste de regressão, documentação e o código/manifesto gerados pelo processo oficial.
- Nenhuma migração, política, papel ou dado de produção foi alterado.

## Decisões

1. As duas consultas usam a mesma projeção operacional explícita:
   `id, name, description, created_at, updated_at, created_by, active`.
2. A descoberta preserva `role`, `team_id` e `joined_at`; o detalhe preserva o contrato `{ team }` e seu `open_url`.
3. Os objetos são remontados antes da resposta, além da projeção no banco. Assim, campos fora da lista não chegam ao `structuredContent` nem ao JSON de `content[].text`.
4. Ficam fora desse fluxo `access_code`, `contract_start_date`, `contract_end_date`, `monthly_demand_limit` e `scope_description`.
5. O ingresso legítimo permanece em `join_team_with_code`. O teste confirmou que a chamada usava `p_access_code`, enquanto a função do banco e os tipos gerados esperam `p_code`; o parâmetro foi corrigido sem mudar a regra de ingresso.
6. Não há escrita de código de ingresso nos logs dessas ferramentas. O teste espiona `console.log`, `info`, `warn` e `error`.

## Exemplos sanitizados

Recortes do `structuredContent`, com IDs e datas sintéticos. Os demais campos do envelope foram omitidos apenas para encurtar os exemplos.

### `list_my_teams`

```json
{
  "teams": [
    {
      "role": "admin",
      "team_id": "a0c00002-0000-4000-8000-0000000000a1",
      "joined_at": "2026-12-28T10:00:00.000Z",
      "teams": {
        "id": "a0c00002-0000-4000-8000-0000000000a1",
        "name": "MCP TESTE A",
        "description": "Equipe fictícia para teste MCP",
        "created_at": "2026-12-28T10:00:00.000Z",
        "updated_at": "2026-12-28T10:00:00.000Z",
        "created_by": "10000000-0000-4000-8000-000000000001",
        "active": true
      }
    },
    {
      "role": "executor",
      "team_id": "a0c00002-0000-4000-8000-0000000000b1",
      "joined_at": "2026-12-28T11:00:00.000Z",
      "teams": {
        "id": "a0c00002-0000-4000-8000-0000000000b1",
        "name": "MCP TESTE B",
        "description": "Equipe fictícia para teste MCP",
        "created_at": "2026-12-28T10:00:00.000Z",
        "updated_at": "2026-12-28T10:00:00.000Z",
        "created_by": "10000000-0000-4000-8000-000000000001",
        "active": true
      }
    }
  ],
  "count": 2
}
```

### `get_team`

```json
{
  "team": {
    "id": "a0c00002-0000-4000-8000-0000000000a1",
    "name": "MCP TESTE A",
    "description": "Equipe fictícia para teste MCP",
    "created_at": "2026-12-28T10:00:00.000Z",
    "updated_at": "2026-12-28T10:00:00.000Z",
    "created_by": "10000000-0000-4000-8000-000000000001",
    "active": true
  }
}
```

## Testes e resultados

| Verificação | Resultado |
|---|---|
| Antes da correção: `bunx vitest run src/lib/mcp/tools/teams/index.test.ts` | 5 falhas, reproduzindo o vazamento e o parâmetro incorreto do ingresso |
| Depois da correção: mesmo comando | 5/5 passaram |
| `bunx vitest run` | 110 arquivos, 702/702 testes passaram |
| `node --test e2e/mcp/restricoes-p0.test.mjs` | 12/12 passaram |
| `node --test e2e/mcp/testes-mcp-soma.mjs` | 3 controles passaram; E01–E10 continuam falhando nas issues já mapeadas, sem alteração de resultado |
| `bun run build` | Passou |
| Extração oficial do manifesto | 101 ferramentas; catálogo preservado |

Os testes usam somente dados sintéticos em memória e clientes simulados. Nenhuma equipe real foi consultada, nenhuma escrita foi feita no banco e nenhuma notificação foi disparada.

## Critérios de aceite

- **Nenhuma resposta contém `access_code`, inclusive no texto serializado, avisos e logs:** atendido nos handlers e no teste, que procura campos proibidos e os valores sintéticos em toda a resposta e nos consoles.
- **Pessoa em duas equipes escolhe pelo ID e distingue papéis:** atendido no teste com as equipes A/B e papéis `admin`/`executor`, seguido da abertura de cada ID.
- **Ingresso legítimo por código continua em fluxo próprio:** atendido no contrato local da chamada, que agora usa `p_code` e não devolve o código. Não foi feito um ingresso real no banco publicado.

## Reversão

Reverter o commit desta issue e executar novamente o build e a extração oficial do manifesto. Não há migração nem dado a desfazer. A reversão restaura também `p_access_code` no ingresso; por isso, se for necessário reverter apenas as projeções, deve-se preservar a correção para `p_code` e seu teste.

## Pendência fora do ambiente local

O endpoint publicado não foi chamado e o app não foi publicado nesta issue. Depois de uma publicação autorizada, repetir `list_my_teams` e `get_team` com uma conta OAuth de teste e confirmar que o servidor publicado responde sem os campos proibidos. O ingresso real por código também deve ser ensaiado em ambiente de teste, com equipe fictícia e remoção ao final.
