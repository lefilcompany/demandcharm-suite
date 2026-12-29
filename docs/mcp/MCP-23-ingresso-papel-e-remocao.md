# MCP-23 — Ingresso, mudança de papel e remoção em quadros

29/12/2026. Só a MCP-23. Nenhuma migração instalada, nenhuma configuração externa, nenhuma publicação; o banco do SoMA+ só foi lido (catálogo: restrições, políticas, gatilho e funções de `board_members`, e duas contagens sem dados pessoais).

## Dependências e comparação com a referência

| Ponto | Referência `1c864ae2` | Código antes desta issue (`45a97ae9`) | Situação |
|---|---|---|---|
| Perfil correto do integrante na lista (MCP-05) | relação ambígua | corrigido | Já resolvido (`tools/boards/members.test.ts`, 9 testes passando) |
| Efeito conferido em troca e retirada (MCP-08) | retirada sem conferir linha | exige a linha de volta | Já resolvido; mantido, agora com a condição do papel |
| Papel por operação e confirmação presa ao alvo (MCP-20) | — | registrado; "incluir" quem já participava seguia a regra da troca de papel | Mantido; a inclusão deixou de poder trocar papel |
| Inclusão | `upsert` em `board_id,user_id` | igual | **Faltava** — trocava o papel de quem já participava |
| Troca de papel | gravação sem condição | igual | **Faltava** — duas trocas simultâneas: a última sobrescrevia |
| Último administrador | nenhuma regra | nenhuma regra | **Faltava** — não existe no banco nem na tela |
| Pessoa de outra equipe | aceita | aceita | **Faltava** — o banco aceita; só a lista da tela impedia |

Lido no catálogo: `board_members` tem vínculo único (`board_id`, `user_id`), um gatilho (`enforce_external_board_role`: integrante externo sempre solicitante) e políticas de gravação para administrador **ou coordenador** do quadro e para a gestão da equipe. Não há gatilho, restrição nem função sobre o último administrador; hoje nenhum quadro está sem administrador (contagem: 0).

## O que mudou

| Ferramenta | Antes | Agora |
|---|---|---|
| `add_board_member` | incluía ou atualizava | Inserção pura, com `added_by`. Já participa com o mesmo papel → `effect: "already_applied"`, `already_member: true`. Já participa com outro papel → `CONFLICT`, nada gravado. Pessoa fora da equipe do quadro → mesma recusa de pessoa inexistente. Devolve o papel efetivo (externo entra como solicitante, com aviso). |
| `update_board_member_role` | gravação sem condição | Nunca inclui. Grava só se o papel ainda for o lido; senão `CONFLICT`. Devolve `previous_role`. |
| `remove_board_member` | apagava por quadro + pessoa | Igual no alvo, com a condição do papel lido; devolve `board`, `person`, `removed_role`, `membership_id`, `scope: "board_membership"`. Repetir → `NOT_FOUND`, sem pedido de confirmação. |
| As três | — | Recusas e estado já aplicado saem **antes** do pedido de confirmação. O quadro mantém ao menos um administrador. |

Contratos em uso preservados: `member` e `deleted_id` (ID da pessoa) continuam; as chaves novas são acréscimos. `add_board_member` deixou de ser anunciada como destrutiva.

## Decisões

1. **Incluir com outro papel é recusa, não sucesso.** O estado pedido não vale; devolver sucesso levaria o assistente a informar um papel errado.
2. **Regra do último administrador definida aqui**, porque não existia: "todo quadro mantém pelo menos um integrante com papel de administrador". A gestão da equipe continua administrando qualquer quadro, mas a regra evita o quadro sem dono.
3. **Função de banco só onde a concorrência exige.** Rebaixar ou retirar um administrador vai por `mcp_change_board_member` (`SECURITY INVOKER`, fila por quadro, contagem na mesma transação). As demais gravações são diretas, com a condição do papel lido.
4. **Sem a função instalada, a rota de administrador responde `UNSUPPORTED`** em vez de gravar sem proteção.
5. **Mais restrito que o banco, nunca mais amplo**: coordenador do quadro não troca papel pelo MCP (o banco deixaria); pessoa de outra equipe não entra (o banco deixaria).

## Migração e reversão

`docs/mcp/sql/MCP-23-ultimo-administrador-do-quadro.sql` — uma função nova; não cria tabela, coluna, política, índice nem gatilho. **Não instalada.** Reversão: `DROP FUNCTION public.mcp_change_board_member(uuid, uuid, public.team_role, public.team_role);`. Reversão do código: `git revert` do commit desta issue; por rota, o segredo `SOMA_MCP_SUSPENDED_TOOLS`.

## Testes executados

| Teste | Resultado |
|---|---|
| `tools/boards/membership.test.ts` (novo) | 21 de 21 |
| Suíte do projeto | 1.237 de 1.237 |
| Banco local isolado `e2e/mcp/membros.ts` | 50 conferências, 0 falhas (`MCP-23-log-local.txt`) |
| Matriz da MCP-20 repetida (`permissoes.ts`) | 798 conferências, 0 falhas |
| Projeções conferidas com o esquema | 151, nenhuma recusada |
| Suíte da revisão | 10 de 13 (E03, E04 e E06 seguem em outras issues) |
| Trava | 14 de 14 |
| Verificação de tipos, build e manifesto | sem erros; 101 ferramentas |

O banco local copia do SoMA+ as políticas e o gatilho de `board_members`; as conferências de gestão da equipe são as versões simplificadas já usadas na MCP-22 (sem perfis de acesso).

### Concorrência (banco local, chamadas realmente simultâneas)

| Disputa | Rodadas | Resultado |
|---|---|---|
| Duas contas incluem a mesma pessoa com papéis diferentes | 20 | sempre um vínculo; a segunda recebe `CONFLICT` |
| Duas trocas de papel da mesma pessoa | 20 | sempre uma grava; a outra `CONFLICT`, sem sobrescrever |
| Dois administradores rebaixam um ao outro (MCP) | 40 | quadro sem administrador: 0 |
| Dois administradores retiram um ao outro (MCP) | 40 | quadro sem administrador: 0 |
| As duas chamadas direto na função | 40 | nunca as duas aplicam; sem administrador: 0 |
| **Comparação:** a mesma disputa por gravação direta (caminho antigo do MCP e o da tela) | 40 | **quadro sem administrador em 40 de 40** |

### Papéis e vínculos antes e depois (retirada)

Antes: `X:adminA:admin, X:admin2A:admin, X:coordA:moderator, X:agenteA:executor, X:solicitanteA:requester, X2:adminA:admin, X2:agenteA:moderator, Y:adminB:admin, Y:agenteB:executor`.
Depois de retirar agenteA do Quadro X: saiu `X:agenteA:executor`, nada entrou; `X2:agenteA:moderator` permanece; contas e participações na equipe idênticas (mesma impressão digital antes e depois).

## Critérios de aceite

| Critério | Resultado |
|---|---|
| Adicionar um membro existente não altera seu papel silenciosamente | Atendido em ambiente isolado (log, seção 1; comparação com o `upsert` antigo no mesmo log) |
| Somente um usuário habilitado pode mudar o nível de acesso | Atendido em ambiente isolado (seção 2, sete contas, duas equipes) |
| Remover confirma o quadro e a pessoa corretos | Atendido em ambiente isolado (seção 3) |
| A conta e os demais quadros permanecem intactos | Atendido em ambiente isolado (seção 3) |
| Repetir não confirma uma nova remoção | Atendido em ambiente isolado (seção 3) |
| Duas alterações concorrentes não deixam o quadro sem administração | Atendido **só no banco local, com a função instalada lá**. No banco do SoMA+ a função não está instalada: a rota responde `UNSUPPORTED`. **Não atendido em produção.** |
| Servidor publicado | **Não exercitado** |

## Pendências

- Instalar a função (decisão do Kelven).
- A tela grava direto e não tem a regra do último administrador; uma disputa entre a tela e o MCP, ou só na tela, ainda pode deixar um quadro sem administrador. Fechar para todos os clientes exige um gatilho no banco — fora desta issue.
- O banco aceita incluir pessoa de outra equipe pela API de dados (só o MCP e a lista da tela impedem).
- A tela avisa a pessoa incluída, alterada ou retirada (notificação, e-mail); o MCP não avisa.
- Homologação por jornada e servidor publicado: não repetidos.

## Atualização de 29/12/2026 — função instalada

A pedido do Kelven, `docs/mcp/sql/MCP-23-ultimo-administrador-do-quadro.sql` foi instalada no banco do SoMA+ como
`drizzle/migrations/0166_mcp23_last_board_admin.sql` (arquivo idêntico). Conferido no catálogo: `mcp_change_board_member`
existe, sem SECURITY DEFINER; `anon` não executa, `authenticated` e `service_role` executam.

Com isso, rebaixar ou retirar um administrador pelo MCP deixa de responder `UNSUPPORTED` e passa pela conferência do
último administrador. **Ainda não exercitado** no servidor publicado nem com contas reais: o critério de concorrência
segue provado só no banco local. A tela continua gravando direto, sem essa regra.

Reversão: `DROP FUNCTION public.mcp_change_board_member(uuid, uuid, public.team_role, public.team_role);`
