# MCP-05 — Perfil correto dos membros do quadro

## Referência e diagnóstico

- Referência da revisão: `1c864ae2`.
- Dependência MCP-03 concluída em `46b323c5`.
- Antes desta issue, o código estava em `95afb6a2`; `list_board_members` não havia mudado desde a referência.
- A consulta usava `added_at`, coluna inexistente em `board_members`, e `profiles(...)` sem especificar qual das duas relações deveria ser usada.
- O esquema atual confirma duas relações com `profiles`: `board_members_added_by_fkey` (quem adicionou) e `board_members_user_id_fkey` (o membro). A data do vínculo é `joined_at`.
- Nenhuma política por linha foi alterada. A consulta continua usando o cliente autenticado pelo contexto (`sb(ctx)`), com filtro por `board_id`; a visibilidade do perfil continua sendo decidida pelo banco.

## Decisões

1. **Relação explícita:** a projeção usa `profiles:profiles!board_members_user_id_fkey(id, full_name, avatar_url, job_title)`. O alias público `profiles` foi preservado.
2. **Campos do vínculo:** a resposta contém `id`, `board_id`, `user_id`, `role`, `added_by` e `joined_at`, alinhados aos dados usados por `useBoardMembers.ts`.
3. **Minimização de dados:** e-mail não é selecionado nem devolvido para nenhum papel. A resposta é remontada campo a campo, para que um campo inesperado não apareça no objeto ou no JSON serializado.
4. **Ordenação determinística:** `joined_at` crescente e `id` como desempate.
5. **Retornos distinguíveis:**
   - quadro vazio: `members: []`, `count: 0`, sem erro;
   - membro sem perfil visível: o vínculo permanece com `profiles: null` e há aviso em `warnings`;
   - falha da consulta: envelope de erro (`isError: true` e `error_code`), sem lista `members`.

## Evidência sintética — Ana adiciona Bruno

Dados inteiramente fictícios, apenas em memória. Nenhuma conta, equipe, quadro ou pessoa real foi usada; nenhuma notificação foi disparada.

- Ana: papel `admin`, ID fictício `10000000-0000-4000-8000-000000000051`.
- Bruno: papel `executor`, ID fictício `10000000-0000-4000-8000-000000000052`.
- Na linha de Bruno, `added_by` contém o ID de Ana e `joined_at` é `2026-12-28T11:30:00.000Z`.

Trecho sanitizado da resposta de Bruno:

```json
{
  "id": "a0c00005-0000-4000-8000-0000000000a2",
  "board_id": "a0c00005-0000-4000-8000-0000000000b1",
  "user_id": "10000000-0000-4000-8000-000000000052",
  "role": "executor",
  "added_by": "10000000-0000-4000-8000-000000000051",
  "joined_at": "2026-12-28T11:30:00.000Z",
  "profiles": {
    "id": "10000000-0000-4000-8000-000000000052",
    "full_name": "Bruno Fictício",
    "avatar_url": "https://example.invalid/bruno.png",
    "job_title": "Executor de teste"
  }
}
```

O teste confirma que `profiles.id` é o ID de Bruno, não o de Ana. Os quatro papéis (`admin`, `moderator`, `executor`, `requester`) foram exercitados: nenhum retorno contém `email` nem os endereços fictícios usados como armadilha nos dados de entrada.

## Comparação com a interface

`src/hooks/useBoardMembers.ts` lê `id, board_id, user_id, role, added_by, joined_at`, associa o perfil pelo `user_id` e expõe o perfil na propriedade `profile`. A ferramenta preserva seu alias público `profiles`; o teste converte somente esse alias para `profile` e compara os demais campos com o formato da interface. A diferença intencional é que o MCP não devolve e-mail.

## Testes e resultados

- Linha de base, antes da correção: **8 falhas e 1 sucesso** em 9 testes. A falha de consulta já era propagada corretamente; os demais casos reproduziram a relação inválida, a coluna inexistente e a exposição de e-mail.
- Depois da correção: **9/9** testes da MCP-05 passaram.
- Testes de membros, descoberta e etapas de quadros: **17/17** passaram.
- Suíte completa do projeto: **719/719** testes passaram (113 arquivos).
- Trava reversível das escritas P0: **12/12** passaram.
- Suíte da revisão: **3/3 controles** passaram; E01–E10 continuam falhando como esperado para as issues pendentes, sem alteração desta issue.
- Build de produção: **OK**.
- Manifesto regerado pelo extrator oficial: **101 ferramentas** preservadas.

## Pendência externa

O endpoint publicado não foi chamado nem atualizado. Depois de publicação autorizada, ainda é necessário executar `list_board_members` com uma conta OAuth de teste em um quadro fictício com duas pessoas e comparar a resposta com a interface. Esse teste externo não foi marcado como realizado.

## Migrações e reversão

- Migrações: nenhuma.
- Dados ou políticas a desfazer: nenhum.
- Reversão: reverter o commit da MCP-05, executar `bun run build` e regerar o manifesto pelo extrator oficial. Não editar a função gerada manualmente.
