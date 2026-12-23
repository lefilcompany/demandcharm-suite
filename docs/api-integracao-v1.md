# API de integração do SoMA+ — v1

Somente leitura. Serve para outro sistema sincronizar **equipes** (clientes) e **projetos** do SoMA+.

## Acesso

- Base: `https://erxhxmetrvkigjwxchbj.supabase.co/functions/v1/integration-api-v1`
- Cabeçalho: `Authorization: Bearer sk_int_...`
- A chave é criada por um administrador do sistema em **menu da conta → Configurações da conta → aba Chaves de integração**, aparece uma única vez e pode ser revogada a qualquer momento. Ela enxerga todas as equipes.
- Guarde a chave apenas no servidor do sistema integrado (`SOMA_API_KEY`); `SOMA_API_URL` é a base acima.

## GET /teams

Parâmetros (todos opcionais): `limit` (1 a 200, padrão 100), `cursor` (valor de `next_cursor` da página anterior), `updated_since` (ISO 8601 com fuso, ex.: `2026-12-01T00:00:00Z`).

```json
{
  "data": [
    { "id": "uuid", "name": "LeFil Company", "active": true,
      "created_at": "2026-01-10T12:00:00+00:00", "updated_at": "2026-12-20T09:30:00+00:00" }
  ],
  "next_cursor": null
}
```

## GET /projects

Parâmetros: os mesmos de `/teams`, mais `team_id` (uuid) para filtrar por equipe.

```json
{
  "data": [
    { "id": "uuid", "team_id": "uuid", "name": "Projeto X", "active": true, "status": "active",
      "created_at": "2026-06-16T12:00:00+00:00", "updated_at": "2026-12-18T14:00:00+00:00" }
  ],
  "next_cursor": "eyJjIjoi..."
}
```

`status` é `active` ou `inactive`; `active` é o mesmo dado em booleano.

## Regras

- Ordem estável por `created_at` e `id`. Leia páginas até `next_cursor` ser `null`. O cursor é opaco: não monte nem altere.
- Inativos **continuam na lista** com `active: false`. Nada é omitido por estar inativo.
- `updated_since` devolve só o que mudou desde a data; um registro apagado no SoMA+ não aparece nessa leitura, então uma sincronização completa periódica (sem `updated_since`) continua necessária.
- Parâmetro desconhecido ou repetido é recusado com 400.
- Nenhum dado financeiro, de pessoas ou de demandas é devolvido.

## Erros

Corpo: `{ "error": "CODIGO" }`.

| Status | Código | Quando |
| --- | --- | --- |
| 401 | `UNAUTHORIZED` | chave ausente, inválida, revogada, vencida ou sem permissão para a lista |
| 400 | `INVALID_PARAMS` | parâmetro inválido |
| 404 | `NOT_FOUND` | endereço diferente de `/teams` e `/projects` |
| 405 | `METHOD_NOT_ALLOWED` | método diferente de GET |
| 500 | `INTERNAL` | falha interna; tente de novo |

Não há limite de chamadas imposto pela API; trate 429 e 5xx com nova tentativa mesmo assim.
