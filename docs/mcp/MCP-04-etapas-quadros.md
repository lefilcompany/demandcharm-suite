# MCP-04 — etapas válidas de cada quadro

## Referência e diagnóstico

- Referência da revisão: `1c864ae2`.
- Código de partida: `46b323c5` (MCP-03 concluída).
- Diferença antes desta issue: `list_board_statuses` não havia mudado desde `1c864ae2` e ainda consultava `id, name, position, color, board_id` diretamente em `board_statuses`.
- Esquema confirmado no banco:
  - `board_statuses`: `id`, `board_id`, `status_id`, `position`, `is_active`, `created_at`, `adjustment_type`, `visible_to_roles`.
  - `demand_statuses`: `id`, `name`, `color`, `is_system`, `created_at`, `board_id`.
- Políticas de linha preservadas (sem alteração):
  - `board_statuses_select`: membro do quadro ou admin/moderador da equipe.
  - `demand_statuses`: etapas de sistema (`board_id IS NULL`), etapas personalizadas para membros do quadro, leitores de projeto e admins.

## Decisões

1. **Leitura pela relação `status_id`:** `list_board_statuses` consulta `board_statuses` com `status:demand_statuses(id, name, color, is_system)`, filtrando `board_id` e `is_active = true`, ordenado por `position` e `id` (com desempate determinístico também em memória).
2. **Distinção entre ID do vínculo e ID da etapa:** cada item devolve:
   - `id` e `board_status_id`: identificador do vínculo em `board_statuses` (preserva o significado original de `id` para clientes existentes).
   - `status_id`: identificador da etapa em `demand_statuses`, aceito em `demands.status_id`.
   - `name`, `color`, `position`, `board_id` no primeiro nível (compatível com o contrato documentado), além de `is_active`, `is_system`, `adjustment_type` e `visible_to_roles`.
3. **Ativação e visibilidade do quadro:** espelha `src/hooks/useBoardStatuses.ts` (`useBoardStatuses` + `useKanbanColumns`):
   - Descarta etapas inativas (`is_active = false`) e vínculos cuja relação `demand_statuses` venha nula (inacessíveis por RLS ou órfãs).
   - Consulta o papel do usuário autenticado em `board_members` (`role`) e aplica `visible_to_roles` (`null`/vazio = visível para todos; lista não vazia = exige `visible_to_roles.includes(role)`).
   - Propaga erro caso a leitura de `board_members` falhe, evitando omitir o filtro de visibilidade.
4. **Quadro sem etapa válida:** retorna `statuses: []`, `count: 0` e aviso explícito em `warnings` (`"Nenhuma etapa ativa e visível encontrada para este quadro."`), sem inventar etapas padrão.

## Evidência — comparação interface × ferramenta para dois papéis (dados sintéticos)

Cenário sintético no quadro `a0c00004-0000-4000-8000-0000000000b1` com cinco vínculos:
- `A Iniciar` (`id: ...101`, `status_id: ...201`, `position: 1`, `is_active: true`, `visible_to_roles: null`)
- `Aprovação Interna` (`id: ...102`, `status_id: ...202`, `position: 2`, `is_active: true`, `visible_to_roles: ["admin","moderator","executor"]`)
- `Revisão Admin` (`id: ...103`, `status_id: ...203`, `position: 2`, `is_active: true`, `visible_to_roles: ["admin"]`)
- `Etapa Desativada` (`id: ...104`, `status_id: ...204`, `position: 3`, `is_active: false`, `visible_to_roles: null`)
- Vínculo inacessível (`id: ...105`, `status_id: ...205`, `position: 4`, `is_active: true`, `status: null`)

| Papel | Etapas esperadas pela interface (`useBoardStatuses.ts`) | Etapas retornadas por `list_board_statuses` | Coincide? |
| --- | --- | --- | --- |
| `executor` (Agente) | `A Iniciar` (`...201`), `Aprovação Interna` (`...202`) | `A Iniciar` (`...201`), `Aprovação Interna` (`...202`) | Sim |
| `requester` (Solicitante) | `A Iniciar` (`...201`) | `A Iniciar` (`...201`) | Sim |

Exemplo sanitizado de item retornado (IDs distintos):

```json
{
  "id": "a0c00004-0000-4000-8000-000000000101",
  "board_status_id": "a0c00004-0000-4000-8000-000000000101",
  "status_id": "a0c00004-0000-4000-8000-000000000201",
  "board_id": "a0c00004-0000-4000-8000-0000000000b1",
  "name": "A Iniciar",
  "color": "#6B7280",
  "position": 1,
  "is_active": true,
  "is_system": true,
  "adjustment_type": "none",
  "visible_to_roles": null
}
```

Quadro sem etapa válida:

```json
{
  "statuses": [],
  "count": 0,
  "warnings": ["Nenhuma etapa ativa e visível encontrada para este quadro."]
}
```

## Migrações e reversão

- Migrações: nenhuma.
- Reversão: `git revert <commit-da-MCP-04>`, executar `bun run build` e regerar o manifesto MCP. Sem dados ou políticas a desfazer.

## Pendência externa

- O servidor publicado não foi alterado nem chamado. Após publicação autorizada, repetir `list_board_statuses` com contas OAuth de teste em dois papéis diferentes (ex.: agente e solicitante) em um quadro fictício e comparar com o Kanban da interface.