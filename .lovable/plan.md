# Listas de equipes e projetos na API do SoMA+ (chave de plataforma)

## Objetivo
Permitir que o sistema de pedidos sincronize clientes (equipes do SoMA+) e projetos lendo duas listas do SoMA+ com uma chave de API, somente leitura.

## Decisões já tomadas
- Transporte: endpoints com chave de API.
- Cliente no outro sistema = equipe do SoMA+.
- A chave enxerga todas as equipes (chave de plataforma), criada só por administrador do sistema.

## O que foi conferido no SoMA+
- A única API com chave hoje é a financeira (`finance-api-v1`), somente leitura.
- Cada chave atual pertence a uma equipe (a equipe é obrigatória na chave), então ela não serve para listar todas.
- Há 16 equipes; 31 projetos em 2 delas.
- Equipes têm `active` e `updated_at`; projetos têm `status` (ativo/inativo) e `updated_at`.

## Ponto em aberto
Os arquivos enviados (decisões e regras de negócio do outro sistema) não trazem o contrato dos dois endpoints. O contrato abaixo é a proposta deste plano; se o `docs/soma-lovable.md` definir nomes de campos ou paginação diferentes, ajusto antes de construir.

## O que será entregue
1. Chave de plataforma
   - Nova área no painel de administração do sistema: "Chaves de integração".
   - Criar chave com nome; a chave aparece uma única vez; listar, ver último uso e revogar.
   - Só administradores do sistema; criação e revogação ficam registradas.
2. Lista de equipes (GET /teams)
   - Todas as equipes, ativas e inativas, com indicação de ativa.
3. Lista de projetos (GET /projects)
   - Todos os projetos de todas as equipes, com a equipe, a situação (ativo/inativo) e, opcionalmente, filtro por equipe.
4. Documento do contrato para o time do outro sistema (endereços, campos, erros, paginação), salvo em `docs/api-integracao-v1.md`.

## Regras
- Somente leitura; nenhum dado financeiro, de pessoas ou de demandas sai por esses endpoints.
- Chave revogada, vencida ou inexistente: recusa sem detalhar o motivo.
- Cada chamada fica registrada (chave, endereço, resultado).
- Nada é removido das listas: equipe ou projeto inativo continua aparecendo como inativo, para o outro lado inativar o cadastro.
- A API financeira atual e as chaves por equipe não mudam.

## Contrato proposto
```text
Base: https://<backend>/functions/v1/integration-api-v1
Auth: Authorization: Bearer sk_int_...

GET /teams?limit=1..200&cursor=<opaco>&updated_since=<ISO opcional>
200 { "data": [ { "id": uuid, "name": text, "active": bool,
                  "created_at": ISO, "updated_at": ISO } ],
      "next_cursor": text | null }

GET /projects?team_id=<uuid opcional>&limit&cursor&updated_since
200 { "data": [ { "id": uuid, "team_id": uuid, "name": text,
                  "active": bool, "status": "active"|"inactive",
                  "created_at": ISO, "updated_at": ISO } ],
      "next_cursor": text | null }

Erros: 401 UNAUTHORIZED, 400 INVALID_PARAMS, 404 NOT_FOUND,
       405 METHOD_NOT_ALLOWED, 500 INTERNAL  -> { "error": CODE }
Ordem estável: (created_at, id); cursor = último par, codificado.
```

## Detalhes técnicos
- Migration:
  - `platform_api_keys` (id, name, key_hash SHA-256, key_prefix, permissions jsonb `{teams.read, projects.read}`, is_active, expires_at, last_used_at, created_by, created_at) e `platform_api_logs`; RLS: leitura só `has_role(admin)`, escrita só via RPC; GRANTs explícitos.
  - RPC `create_platform_api_key(_name)` e `revoke_platform_api_key(_id)` (SECURITY DEFINER, checam `has_role admin`, gravam auditoria); a chave em claro só é devolvida na criação.
  - RPCs `integration_v1_teams_page` e `integration_v1_projects_page` (só `service_role`), paginação por keyset.
- Edge `integration-api-v1` (`verify_jwt = false`): valida a chave pelo hash, valida parâmetros com Zod, roteia `/teams` e `/projects`, registra log e `last_used_at`; nunca devolve outras colunas.
- Frontend: `src/pages/admin/AdminIntegrationKeys.tsx` + rota e item no menu do admin.
- Testes: Deno para autenticação/roteamento/validação de parâmetros; vitest para a tela; chamada real ao endpoint com chave de teste (401 sem chave, paginação, inativos presentes), removendo a chave ao fim.
- `AGENTS.md`: uma regra — integrações entre sistemas usam chave de plataforma em tabela própria, separada das chaves por equipe.
- `roadmap.md`: registrar a tarefa ao iniciar a construção.

## Fora deste plano
- Criar solicitação no SoMA+ ao aprovar pedido (#33), webhooks e o motor comum de sincronização (#77).

## Ideias opcionais
- Limitar a chave a uma lista de equipes escolhidas.
- Incluir o cliente financeiro do projeto na lista de projetos.
