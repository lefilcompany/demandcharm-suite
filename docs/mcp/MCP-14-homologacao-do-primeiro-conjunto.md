# MCP-14 — Homologação do primeiro conjunto de correções

Executada em 28/12/2026. Relatório bruto por conferência: `MCP-14-log-jornadas.txt` (identificadores ocultados).

## 1. Dependências conferidas

| Issue | Commit | Situação |
|---|---|---|
| MCP-02 a MCP-08 | `de118f01` … `6d708532` | concluídas no código |
| MCP-09 | `c7b0e12d` | código pronto; **migração não instalada** por decisão do responsável → `create_demand` e `assign_demand` seguem na trava |
| MCP-10, 11, 12 | `9a750886`, `69db9744`, `36eeddd7` | concluídas no código |
| MCP-13 | `91ed8c75`, `058dbe69` | concluída; migração 0163 instalada |

## 2. Versão do artefato homologado

| Item | Valor |
|---|---|
| Referência da revisão | `1c864ae2` |
| Servidor | `soma-mcp` 2.0.0, SDK `@lovable.dev/mcp-js` 0.22.2, 101 ferramentas (fontes = manifesto = código gerado) |
| Código gerado `supabase/functions/mcp/index.ts` | 3.421 linhas, sha256 `8826df0315e4effd…` |
| Manifesto | sha256 `764e3d17f4f92dec…` (regenerado pelo processo oficial) |
| Commit | o desta issue (ver histórico) |

O servidor publicado **não** foi republicado nem chamado: continua servindo a revisão anterior.

## 3. Como foi a homologação

O SoMA tem um único banco. Com a autorização dada na MCP-01, o ambiente foi criado nele com duas equipes fictícias e seis contas de teste temporárias, e removido ao final:

| Equipe fictícia | Contas de teste |
|---|---|
| MCP TESTE A (1 quadro) | administrador, moderador (coordenador), executor, solicitante |
| MCP TESTE B (1 quadro) | administrador, solicitante |

`e2e/mcp/jornadas.ts` executa os handlers das fontes (com a trava e a suspensão aplicadas como no servidor) com a sessão real de cada conta, e compara com o que o aplicativo lê pela API de dados com a mesma sessão. Demandas iniciais criadas pelo caminho do aplicativo. **Resultado final: 144 conferências, 0 falhas.** A primeira rodada teve 5 falhas: 3 eram do próprio roteiro e 2 eram a falha de isolamento do item 5.

## 4. Relatório por jornada

| Jornada | O que foi exercitado | Resultado |
|---|---|---|
| J1 Descoberta | `whoami`, `list_my_teams`, `get_team` nas seis contas | Cada conta vê só a própria equipe, igual ao aplicativo; sem código de ingresso; outra equipe recusada |
| J2 Seleção de quadro | `list_boards` (dois filtros), `get_board` | Mesmos quadros do aplicativo; quadro de outra equipe não é descoberto |
| J3 Etapas | `list_board_statuses` | Só etapas ativas do quadro, por `status_id`; nenhuma de outra equipe |
| J4 Membros | `list_board_members` | Mesmas pessoas do aplicativo, sem e-mail; nenhuma de outra equipe |
| J5 Criação | `create_demand`, `assign_demand`, `archive_board` | **Não homologada.** As três respondem `UNSUPPORTED` nos quatro papéis e nada é criado. Liberar `create_demand` sem a migração também não cria nada |
| J6 Edição e reagendamento | `update_demand`, `reschedule_demand`, `demand_deadline_history` | Edição devolve o registro; pedido misto e limpeza de prazo recusados sem alterar nada; reagendamento justificado = exatamente 1 evento; repetição não grava; solicitante e equipe B recebem `NOT_FOUND` |
| J7 Solicitação e aprovação | `create_demand_request`, `respond_to_request` | Solicitante, executor e equipe B não aprovam; sem responsável é recusada e segue pendente; aprovação confirma com a demanda criada; repetir devolve a mesma demanda; um único principal; rejeição exige motivo e não cria demanda |
| J8 Resumo | `board_summary_stats`, `overdue_demands`, `due_soon_demands`, `get_operational_snapshot` | Lista = panorama = referência do aplicativo (1 atrasada, 1 a vencer, 4 ativas); equipe = quadro; escopo ausente = `VALIDATION`; solicitante não recebe totais alheios; **equipe B recusada** (depois da correção do item 5) |
| J9 Link, anexo e exclusão | `create/list/revoke_demand_share_token`, `request/confirm_attachment_upload`, `delete_attachment`, `delete_demand` | Link só com confirmação, segredo fora da lista; anexo enviado e excluído pelo **armazenamento real** (arquivo removido, registro excluído; outra pessoa e outra equipe recusadas); lixeira, repetição e definitiva conforme a MCP-08 |
| J10 Reversão | suspender e devolver `update_demand` | Suspensa: `UNSUPPORTED`, demanda inalterada, demais rotas funcionando; retirado o nome, volta a gravar |

## 5. Falha encontrada na homologação: resumo de outra equipe

O administrador e o solicitante da equipe B receberam, pelo ID do quadro da equipe A, nome, descrição, totais, distribuição por etapa e contagem de atrasos.

- **Causa:** a função do banco `board_demand_facts` (setembro, migração 0004) é `SECURITY DEFINER` e aceita a chamada quando `current_user` é `postgres`. Dentro de uma função desse tipo, `current_user` é sempre o dono, então a conferência de acesso nunca recusava. `get_board_metrics` depende dela. Vale também para o aplicativo, por chamada direta à função.
- **Corrigido no MCP (nesta issue):** o quadro pedido pelo ID passa a ser lido com as políticas da conta antes de qualquer função de resumo (`resolveBoardIds` + `BOARD_NOT_VISIBLE` em `tools/analytics/deadlines.ts`); invisível e inexistente recebem a mesma recusa. Vale para `board_summary_stats`, `overdue_demands`, `due_soon_demands` e `get_operational_snapshot`.
- **Banco: preparado, NÃO instalado** (decisão do responsável em 28/12/2026): `docs/mcp/sql/MCP-14-isolamento-do-resumo.sql` retira só essa condição. Ensaio com a função trocada e desfeita na mesma operação: antes, as seis contas liam (equipe B via 3 abertas); depois, as quatro contas de A leem como antes (solicitante vê 1) e as duas de B recebem recusa; chamada de serviço inalterada.
- **Pendência aberta:** enquanto a migração não for instalada, uma conta conectada que conheça o ID de um quadro de outra equipe ainda lê o resumo dele chamando a função direto, fora do MCP.

## 6. Rotas que podem voltar ao piloto

Homologadas nas jornadas, com os quatro papéis e as duas equipes:

- Leitura: `whoami`, `list_my_teams`, `get_team`, `list_boards`, `get_board`, `list_board_statuses`, `list_board_members`, `list_demands`, `demand_deadline_history`, `board_summary_stats`, `overdue_demands`, `due_soon_demands`, `get_operational_snapshot`, `list_demand_share_tokens`.
- Escrita: `update_demand`, `reschedule_demand`, `delete_demand`, `create_demand_request`, `respond_to_request`, `create_demand_share_token`, `revoke_demand_share_token`, `request_attachment_upload`, `confirm_attachment_upload`, `delete_attachment`.

## 7. Rotas fora do piloto

| Rota | Motivo | Volta quando |
|---|---|---|
| `create_demand`, `assign_demand` | P0 pendente: migração da MCP-09 não instalada (na trava) | instalar a migração e homologar criação e concorrência |
| `archive_board` | o produto não tem arquivamento de quadros (na trava) | não volta |
| `stop_demand_timer` | E03 ainda falha | MCP-32 |
| `user_productivity_stats` | E04 ainda falha | MCP-41 |
| `get_demand` | E06 ainda falha (falha ao ler responsáveis não aparece); nas jornadas respeitou o isolamento | MCP-26 |
| `risk_of_delay` | não revisada neste conjunto (lê a marca antiga de atraso) | issue própria |
| Demais ferramentas do catálogo | não fazem parte deste conjunto nem das jornadas | issues seguintes |

As rotas fora do piloto e sem trava continuam respondendo no servidor; para tirá-las de fato, usar a suspensão do item 8.

## 8. Plano de reversão por rota

Novo nesta issue (`_shared/restrictions.ts`): o segredo `SOMA_MCP_SUSPENDED_TOOLS` recebe nomes separados por vírgula (ou `all`). A rota passa a responder `UNSUPPORTED` sem tocar no banco, sem alterar código nem publicar; prevalece sobre `SOMA_MCP_RELEASED_TOOLS`; nome digitado errado não tem efeito. Para devolver, retirar o nome.

| Situação | Ação |
|---|---|
| Reverter uma rota do piloto | acrescentar o nome a `SOMA_MCP_SUSPENDED_TOOLS` |
| Reverter todas | `SOMA_MCP_SUSPENDED_TOOLS=all` |
| Reverter o código de uma issue | reverter o commit da issue e republicar |
| Reverter a migração 0163 (MCP-13) | suspender `delete_attachment`; nova migração com `DROP POLICY` + `DROP FUNCTION` |

Verificado: 3 testes nas fontes, 2 no código gerado e a jornada J10 com sessão real. **Não verificado:** gravar o segredo no servidor publicado.

## 9. Testes

- Suíte da revisão: 3 controles e E01, E02, E05, E07, E08, E09, E10 passam; E03, E04, E06 falham e seguem rastreadas (MCP-32, 41, 26). Roteiro do E05 adaptado (leitura do quadro antes do resumo); asserção original.
- Trava e reversão no código gerado: 14 de 14. Projeto: 926 de 926 (7 novos: 3 de suspensão, 4 de isolamento do resumo). Build OK.
- Jornadas: 144 conferências, 0 falhas.

## 10. Ambiente e sobras

Equipes, quadros, demandas, solicitações, anexo e arquivo removidos pelas próprias contas de teste; conferido depois: 0 de cada. As contas temporárias somem ao fim da rodada, levando seus avisos internos (29, só para elas). Sobraram 2 linhas de controle de cache dos quadros excluídos, sem dado pessoal. Nenhuma chamada externa originada dos dados de teste.

## 11. Não exercitado

- Servidor publicado, OAuth e chamada pelo endereço público.
- Jornada de criação e duas atribuições simultâneas (MCP-09).
- Os quatro papéis na equipe B (só administrador e solicitante).
- Reunião com agenda conectada na aprovação.

## Atualização de 29/12/2026 — correção do resumo instalada

A pedido do Kelven, `docs/mcp/sql/MCP-14-isolamento-do-resumo.sql` foi instalada no banco do SoMA+ como
`drizzle/migrations/0167_mcp14_board_summary_isolation.sql` (arquivo idêntico). Antes de instalar, a função em uso foi
comparada com o arquivo: a única diferença era a condição retirada. Conferido no catálogo depois: `board_demand_facts`
não contém mais `current_user`; permissões de execução inalteradas.

Quem continua lendo: participante do quadro, administrador, moderador ou gestor de projetos da equipe do quadro e
chamadas de serviço (a indexação da busca por significado usa a chave de serviço; o assistente do quadro usa a conta
da pessoa). **Não exercitado** no banco do app com contas de duas equipes — a recusa foi provada só no banco local.

Reversão: recolocar `OR (current_user IN ('postgres', 'supabase_admin'))` (não recomendado).
