# MCP-03 — descoberta de quadros sem coluna de arquivamento

## Referência e diagnóstico

- Referência da revisão: `1c864ae2`.
- Código imediatamente anterior a esta issue: `de118f01` (MCP-02).
- A falha continuava presente: `list_boards` selecionava `archived_at` e aplicava `is("archived_at", null)`.
- Os tipos atuais de `boards` contêm `created_at`, `created_by`, `description`, `id`, `is_default`, `kanban_cleared_at`, `monthly_demand_limit`, `name`, `team_id`, `updated_at` e `whatsapp_enabled`; não contêm `archived_at`.
- As migrações atuais e `src/hooks/useBoards.ts` não apresentam arquivamento de quadros. A regra de arquivamento existente no produto é de demandas, não de quadros.

## Decisões

1. `list_boards` passou a usar uma projeção explícita sem `archived_at`:
   `id, name, description, team_id, created_at, created_by, updated_at, is_default, monthly_demand_limit`.
2. O parâmetro `include_archived` foi preservado para não quebrar o contrato. Como não existe estado de quadro arquivado, os dois valores fazem a mesma leitura, filtrada por `team_id` e pelas políticas de linha já existentes.
3. Toda resposta de `list_boards` inclui o aviso: **"O SoMA+ não possui arquivamento de quadros; include_archived não altera o resultado."**
4. `archive_board` permanece no catálogo e na trava da MCP-01, mas seu próprio handler também responde `UNSUPPORTED` sem consultar ou atualizar o banco. Isso continua verdadeiro mesmo se a trava for liberada pelo ambiente.
5. Não foi criada uma coluna ou regra nova de arquivamento, pois a issue pede recuperar a descoberta sem inventar suporte inexistente.

## Evidências sanitizadas

Os IDs e dados abaixo são sintéticos. Os exemplos mostram o `structuredContent` relevante; os demais campos do envelope foram omitidos.

### `include_archived: false`

```json
{
  "boards": [
    {
      "id": "a0c00003-0000-4000-8000-0000000000b1",
      "name": "MCP TESTE QUADRO A",
      "description": "Quadro fictício permitido",
      "team_id": "a0c00003-0000-4000-8000-0000000000a1",
      "created_at": "2026-12-28T10:00:00.000Z",
      "created_by": "10000000-0000-4000-8000-000000000001",
      "updated_at": "2026-12-28T10:00:00.000Z",
      "is_default": false,
      "monthly_demand_limit": 50
    }
  ],
  "count": 1,
  "warnings": [
    "O SoMA+ não possui arquivamento de quadros; include_archived não altera o resultado."
  ]
}
```

### `include_archived: true`

A resposta tem os mesmos quadros permitidos e o mesmo aviso; nenhuma consulta a `archived_at` é feita. O teste compara o ID retornado e confirma que um segundo quadro não permitido não aparece.

### Equipe sem quadros

```json
{
  "boards": [],
  "count": 0,
  "warnings": [
    "O SoMA+ não possui arquivamento de quadros; include_archived não altera o resultado."
  ]
}
```

### `archive_board`

```json
{
  "success": false,
  "error_code": "UNSUPPORTED",
  "detail": "O SoMA+ não possui arquivamento de quadros. Nenhum dado foi alterado."
}
```

O teste executa a ferramenta com a trava liberada e confirma que nenhuma chamada `from`, `update` ou escrita ocorre.

## Testes e resultados

| Verificação | Resultado |
|---|---|
| Antes da correção: `bunx vitest run src/lib/mcp/tools/boards/index.test.ts` | 4 falhas, reproduzindo a coluna inválida e a escrita não bloqueada |
| Depois da correção: mesmo comando | 4/4 passaram |
| `bunx vitest run` | 111 arquivos, 706/706 testes passaram |
| `node --test e2e/mcp/restricoes-p0.test.mjs` | 12/12 passaram |
| `node --test e2e/mcp/testes-mcp-soma.mjs` | 3 controles passaram; E01–E10 seguem nas issues já mapeadas |
| `bun run build` | Passou |
| Extração oficial do manifesto | 101 ferramentas; catálogo preservado |

Os testes usam dados sintéticos em memória e clientes simulados. Nenhum quadro real foi consultado ou alterado, nenhuma política foi modificada e nenhuma notificação foi disparada.

## Critérios de aceite

- **As duas opções de `include_archived` respondem sem erro de coluna e mostram apenas quadros permitidos:** atendido nos testes do handler, com filtro por equipe, ausência de `archived_at` e preservação das políticas existentes. A política real do banco não foi alterada.
- **A ausência do recurso fica explícita:** atendido pelo aviso na listagem e pela descrição/`UNSUPPORTED` de `archive_board`.
- **Arquivar e restaurar preservam vínculos quando houver suporte:** não se aplica; o produto não possui esse suporte.
- **Sem suporte, `archive_board` retorna `UNSUPPORTED` sem modificar dados:** atendido, inclusive com a trava liberada pelo ambiente.

## Reversão

Reverter o commit desta issue e executar novamente o build e a extração oficial do manifesto. Não há migração, dado ou vínculo a desfazer. A reversão restaura a referência inválida a `archived_at` e a escrita antiga; por isso deve ser feita apenas como rollback completo da correção.

## Pendência fora do ambiente local

O endpoint publicado não foi chamado e o app não foi publicado nesta issue. Depois de uma publicação autorizada, repetir `list_boards` com `include_archived` falso e verdadeiro usando uma conta OAuth de teste e confirmar o aviso e a ausência do erro de coluna. Não há teste real de arquivar/restaurar a fazer enquanto o produto não oferecer esse recurso.
