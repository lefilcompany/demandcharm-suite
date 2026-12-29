# MCP-27 — Transições, seguidores e arquivo protegidos

Ferramentas: `move_demand`, `add_follower`, `remove_follower`, `archive_demand`. Dependências conferidas: MCP-04 (etapas ativas do quadro por `status_id`), MCP-08 (efeito confirmado / já aplicado / recusado), MCP-09 (responsável trocado só por `assign_demand`; migração instalada em 29/12/2026), MCP-20 (papel, regra de demanda entregue e confirmação em duas chamadas).
Data: 29/12/2026. Validação só em banco local isolado, com dados fictícios. Sem migração. Nada foi instalado nem publicado.

## O que foi encontrado (referência × código atual)

| Ferramenta | Situação antes desta issue | Demonstração |
|---|---|---|
| `move_demand` | gravava a etapa junto com a data do servidor (`status_changed_at`) e quem moveu, sem ler a demanda: repetir o mesmo movimento trocava a data e o autor da transição | linha "antes" do log local |
| `move_demand` | não conferia a etapa: o banco não recusa etapa de outro quadro, troca em silêncio pela etapa de mesmo nome ou pela de entrada, e a resposta dizia "confirmado" | linha "antes" do log local |
| `move_demand` | aceitava etapa inativa, etapa oculta para o papel e demanda na lixeira | testes |
| `add_follower` | incluir-ou-atualizar com `is_primary: false`: a responsável adicionada como seguidora era rebaixada e a demanda ficava sem responsável | linha "antes" do log local |
| `add_follower` | aceitava pessoa de fora do quadro; não dizia se a pessoa já estava ligada | testes |
| `remove_follower` | **já protegia o responsável** (condição `is_primary = false` na exclusão), mas respondia a mesma recusa de "não encontrado" para o responsável | demonstrado com teste; mantida a condição |
| `archive_demand` | **já não regravava** quando a demanda estava na lixeira (MCP-08), mas enviava a data do servidor: duas chamadas simultâneas podiam gravar por cima da primeira data | linha "antes" do log local |
| `archive_demand` | resposta sem a data da lixeira, sem prazo de restauração e sem dizer como restaurar | — |

Conferido no banco do SoMA+ (somente leitura do catálogo): o gatilho da data de transição só age quando a etapa muda, mas aceita um valor enviado; o gatilho de etapa ativa remapeia em vez de recusar; o gatilho da lixeira define a data só na primeira vez (`coalesce`) e limpa as datas quando `archived` volta a falso; `demand_assignees` tem um vínculo por pessoa e um responsável por demanda; a regra de gravação dos vínculos (`can_manage_demand_assignees`) não confere se a pessoa incluída participa do quadro.

## Decisões

1. **`move_demand` lê antes de gravar.** A demanda é lida com as regras de acesso da conta; a etapa pedida precisa estar entre as etapas **ativas do quadro da própria demanda** que o papel da conta enxerga (mesma leitura de `create_demand`). Etapa de outro quadro, inativa, inexistente, oculta para o papel ou informada pelo ID do vínculo: `VALIDATION`, sem gravação — o remapeamento silencioso do banco nunca chega a rodar.
2. **Repetição não grava.** Se a demanda já está na etapa pedida: `effect: "already_applied"`, `transition.changed: false`, e `transition.changed_at`/`changed_by` são os da transição original. Quando grava, o MCP envia só a etapa e quem moveu, com a condição da etapa lida; **a data é a do banco**. Em chamadas simultâneas iguais só uma grava; as outras relêem e respondem "já aplicado" com a mesma data. Se outra mudança aconteceu no meio: `CONFLICT`.
3. **Regra de entrega.** Demanda em Entregue não sai (regra do produto, já aplicada na MCP-20; agora também no handler). Repetir o movimento para Entregue deixou de ser recusa e responde "já aplicado" (a regra da MCP-20 abre exceção só quando a etapa pedida é a atual). Ao entrar em Entregue a resposta devolve `transition.delivered_at`, gravada pelo banco. Demanda na lixeira não muda de etapa. As recusas do banco por dependência não entregue e por projeto inativo viram `VALIDATION` com texto próprio (o texto do banco cita o título de outra demanda e não é repassado).
4. **`add_follower` é inserção pura.** Quem já está ligado fica como está: `already_applied`, com `role` (`responsible` ou `follower`), `already_linked: true` e, para a responsável, um aviso de que ela continua responsável. A pessoa precisa participar do quadro da demanda (pessoa da equipe fora do quadro, de outra equipe ou inexistente recebem a mesma recusa). Demanda na lixeira não recebe acompanhante. Vínculo repetido por chamada simultânea vira "já aplicado".
5. **`remove_follower` nunca retira o responsável.** O pedido para o responsável é recusado com `VALIDATION` e orientação (trocar antes com `assign_demand`), sem enviar exclusão. A exclusão continua com a condição `is_primary = false` no banco, então quem foi promovido durante a chamada fica. Repetir a retirada responde `NOT_FOUND` com `effect: "none"`. A única pessoa de uma demanda sem responsável marcado não é retirada (regra do produto: toda demanda tem ao menos uma pessoa).
6. **`archive_demand` não envia data.** Grava só `archived = true`, com a condição `archived = false`; a primeira data é a do banco. A resposta traz `trash` (`archived_at`, `restorable_until`) e `restore` (como restaurar e como conferir). Repetição, simultânea ou não, devolve a primeira data.
7. **Restauração: documentada, não criada.** O MCP não tem ferramenta de restauração e esta issue não cria uma (ver "Como restaurar").
8. Contratos: os campos antigos foram mantidos (`demand`, `assignee`, `deleted_id`, `effect`); os novos (`transition`, `role`, `already_linked`, `demand_id`, `responsible_user_id`, `remaining_people`, `trash`, `restore`) foram acrescentados em `contracts.ts`.

## Como restaurar uma demanda (conforme a aplicação)

- **Onde:** na tela do SoMA+, abrir o quadro (Kanban ou Demandas) → **Lixeira** → **Restaurar** na demanda. Qualquer integrante do quadro pode restaurar, até a data em `trash.restorable_until` (30 dias).
- **O que a tela grava:** `archived = false`. O banco apaga `archived_at` e `trash_expires_at`; a etapa, os responsáveis e o histórico ficam como estavam.
- **Como conferir pelo MCP:** `get_demand` → `demand.archived: false`, `archived_at: null`, `trash_expires_at: null`. Enviar de novo à lixeira registra uma nova data.
- A mesma orientação sai em `restore` na resposta de `archive_demand`.

## Limites conhecidos

- **Demanda principal com subdemandas.** Na tela, a demanda principal só é movida à mão para etapas de revisão ou entrega, e não quando uma subdemanda tem dependência pendente. Essa regra existe só na tela (o banco não a aplica) e **não foi levada ao MCP** nesta issue. Fica para decisão.
- **Última pessoa sem responsável.** A conferência é feita por leitura antes da exclusão: duas retiradas simultâneas das duas últimas seguidoras de uma demanda sem responsável ainda podem deixar a demanda sem ninguém. Fechar isso exige uma função de banco.
- **Avisos.** A tela e o banco avisam a pessoa incluída como acompanhante (gatilho do banco); isso continua valendo, porque a inclusão passa pelo mesmo gatilho.
- `delete_demand` (mesma lixeira) já gravava com a condição `archived = false` e não foi alterado.

## Arquivos

| Arquivo | O que mudou |
|---|---|
| `src/lib/mcp/tools/demands/transitions.ts` (novo) | recusas e textos de mover, seguidores e lixeira; orientação de restauração |
| `src/lib/mcp/tools/demands/index.ts` | as quatro ferramentas reescritas |
| `src/lib/mcp/_shared/authorize.ts` | a regra de demanda entregue não recusa `move_demand` para a etapa em que a demanda já está |
| `src/lib/mcp/contracts.ts` | contratos das quatro ferramentas |
| `src/lib/mcp/tools/demands/transitions.test.ts` (novo) | 30 testes |
| `src/lib/mcp/_shared/authorize.test.ts`, `effect.test.ts`, `contracts.test.ts` | 1 teste novo; ajustes do banco fictício (etapas do quadro, vínculos da demanda); 4 testes genéricos de `move_demand` e `remove_follower` saíram de `effect.test.ts`, substituídos pelos novos, que conferem a leitura antes da gravação |
| `e2e/mcp/transicoes.ts`, `e2e/mcp/fixtures/transicoes-apoio.sql` (novos) | roteiro no banco local, com os gatilhos e as regras de gravação copiados do SoMA+ |
| `docs/mcp/MCP-27-log-local.txt` | evidência |
| `supabase/functions/mcp/index.ts` | gerado pelo build (não editado à mão) |

## Migrações e reversão

Nenhuma migração. Reversão: voltar ao commit anterior e republicar, ou suspender sem publicar com `SOMA_MCP_SUSPENDED_TOOLS=move_demand,add_follower,remove_follower,archive_demand`.

## Testes

| Teste | Resultado |
|---|---|
| Novos (30 em `transitions.test.ts` + 1 em `authorize.test.ts`; 4 genéricos substituídos) | 31 novos, saldo de 27 |
| Suíte do projeto | 1.340/1.340 |
| Banco local isolado (`e2e/mcp/transicoes.ts`) | 41 conferências, 0 falhas, em 20 rodadas seguidas |
| Matriz da MCP-20 repetida (`permissoes.ts`) | 798 conferências, 0 falhas |
| MCP-26 repetida (`historico.ts`) | 40 conferências, 0 falhas |
| Suíte da revisão | 11 de 13 (E03 e E04 seguem nas issues delas) |
| Trava (`restricoes-p0.test.mjs`) | 13/13 |
| Build e catálogo | OK, 101 ferramentas |

Durante as rodadas, uma conferência falhou 2 vezes em 17. A causa era do próprio roteiro (a conta fictícia recebia uma credencial nova a cada chamada, e o código de confirmação é preso à sessão); corrigido no roteiro, sem mudança no código do MCP, e repetido 20 vezes sem falha.

## Critérios de aceite

| Critério | Resultado |
|---|---|
| Repetir o mesmo movimento não desloca a data da transição | atendido em ambiente isolado (3 repetições e 20 chamadas simultâneas: uma data só) |
| Etapa de outro quadro é recusada | atendido em ambiente isolado |
| Um responsável adicionado como seguidor permanece principal | atendido em ambiente isolado |
| Remover um seguidor nunca remove o principal | atendido em ambiente isolado (inclusive 20 rodadas de retirada × promoção simultâneas) |
| Repetir o arquivamento preserva a primeira data | atendido em ambiente isolado (3 repetições e 20 chamadas simultâneas) |
| Permite verificar a restauração | atendido em ambiente isolado (restauração feita como a tela, conferida por `get_demand`) |
| Servidor publicado | **não exercitado** — depende de publicação autorizada e de contas de teste |

Nas 20 rodadas de retirada × promoção, a retirada sempre chegou antes da promoção (a pessoa saiu e voltou como responsável). A ordem inversa — promovida antes da retirada — está coberta por teste de handler, não por disputa real no banco local.
