# MCP-22 — Leitura e edição de quadros

29/12/2026. Só a MCP-22. Nenhuma migração instalada, nenhuma configuração externa, nenhuma publicação; o banco do SoMA+ só foi lido (catálogo: colunas, políticas, gatilhos e definição de funções).

## Dependências e comparação com a referência

| Ponto | Referência `1c864ae2` | Código antes desta issue (`9020eefe`) | Situação |
|---|---|---|---|
| Descoberta sem coluna de arquivamento (MCP-03) | consultava `archived_at` | corrigido, paginado | Já resolvido (`tools/boards/index.test.ts`) |
| Etapas válidas por quadro (MCP-04) | — | corrigido | Já resolvido (`statuses.test.ts`) |
| Resumo de quadro que a conta não enxerga | função de resumo respondia pelo ID | MCP lê o quadro com as políticas antes da função (MCP-14) | Já resolvido no MCP (`analytics/isolation.test.ts` e seção 1 do log); no banco, a migração da MCP-14 segue **não instalada** |
| Detalhe `NOT_FOUND` com demandas visíveis | sem explicação | sem explicação | **Faltava** — é acesso parcial legítimo (leitor de projeto) |
| Criação | inserção direta em `boards` | igual | **Faltava** — ver achado abaixo |
| Edição | gravação incondicional | conferia a linha de volta (MCP-08), sem versão | **Faltava** |
| Permissão por operação (MCP-20) | — | `create_board` registrado como "quem criou a equipe" | Corrigido para a regra da função do aplicativo |
| Chave de idempotência (MCP-18) | — | `create_board` na "próxima leva" | Entrou aqui |

### Achado: a criação pelo MCP não iniciava o quadro

A tabela `boards` tem três gatilhos (limite do plano, data de alteração, inclusão de gestores de projeto) e **nenhum** que crie etapas ou o vínculo de quem criou. A tela cria quadros pela função `create_board_with_services`, que faz as três coisas em uma transação. O MCP inseria direto na tabela: só o criador da equipe passava pela política, e o quadro nascia sem etapa e sem integrante, apesar de a descrição da ferramenta prometer etapas padrão. Reproduzido no banco local (seção 2 do log: "0 etapas, 0 integrantes").

## Visibilidade: consulta, função de resumo e tela

Regras lidas do catálogo (nenhuma alterada):

- `boards` (leitura): integrante do quadro **ou** administrador/moderador da equipe (inclui o perfil gestor de projetos).
- `board_statuses`: a mesma regra. `board_members`: integrantes do quadro ou gestão da equipe.
- `demands`: integrante do quadro **ou** leitor de projeto ligado à demanda; solicitante só lê o que pediu (política restritiva). Gestão da equipe fora do quadro **não** lê as linhas.
- Funções de resumo (`get_board_metrics`, `board_demand_facts`): `SECURITY DEFINER`; a conferência interna aceita qualquer chamada (MCP-14). O MCP lê o quadro com as políticas antes de chamá-las.
- Tela (`useBoards.ts`): mesma leitura de `boards` com a sessão da conta.

### Tabela por papel (Quadro X da equipe A, banco local)

| Conta | Descoberta | Detalhe | Resumo | Atrasadas | Etapas | Demandas listadas | Tela lê o quadro |
|---|---|---|---|---|---|---|---|
| A · dono da equipe, administrador do quadro | sim | OK · integrante · todas | OK | OK (2, 2 linhas) | 3 | 7 | sim |
| A · coordenador do quadro | sim | OK · integrante · todas | OK | OK (2, 2 linhas) | 3 | 7 | sim |
| A · executor do quadro | sim | OK · integrante · todas | OK | OK (2, 2 linhas) | 3 | 7 | sim |
| A · solicitante do quadro | sim | OK · integrante · só as que pediu | OK | OK (2, 0 linhas) | 3 | 2 | sim |
| A · moderador da equipe, fora do quadro | sim | OK · gestão da equipe · fora do quadro | OK | OK (2, 0 linhas) | 3 | 0 | sim |
| A · executor da equipe, fora do quadro | não | NOT_FOUND | NOT_FOUND | NOT_FOUND | 0 | 0 | não |
| A · leitor de projeto ligado ao quadro | não | acesso parcial declarado | NOT_FOUND | NOT_FOUND | 0 | 7 | não |
| B · administrador de outra equipe | não | NOT_FOUND | NOT_FOUND | NOT_FOUND | 0 | 0 | não |
| B · executor de outra equipe | não | NOT_FOUND | NOT_FOUND | NOT_FOUND | 0 | 0 | não |

Descoberta, detalhe e métricas concordam para as nove contas, e concordam com a leitura da tela. Outra equipe, mesma equipe sem acesso e quadro inexistente recebem a mesma recusa, palavra por palavra, nas três ferramentas. O caso do contexto da issue é a penúltima linha: demandas visíveis por projeto com o quadro invisível. É intencional nas políticas; agora `get_board` diz isso (`board_access: "partial"`) em vez de `NOT_FOUND`, sem devolver nome, equipe ou qualquer dado do quadro, e só para quem já recebe essas demandas.

Acessos parciais registrados, não alterados: o solicitante recebe resumo e contagem de atrasadas do quadro inteiro e lista só o que pediu; a gestão da equipe fora do quadro recebe quadro, etapas e resumo sem as linhas de demandas.

**"Matriz aprovada":** não há no projeto uma matriz de leitura de quadros aprovada como documento; usei as políticas do banco como a regra vigente e a matriz da MCP-20 para as escritas. A tabela acima fica para aprovação do Kelven.

## Decisões

1. **`get_board`** — projeção nomeada (as mesmas colunas de antes), mais `access` (`board_role`, `via`, `demand_rows`). Quadro invisível: `NOT_FOUND`; com demandas visíveis: `PERMISSION_DENIED` com `board_access: "partial"`.
2. **`create_board`** — passa pela função protegida `mcp_idempotent_write` (com ou sem chave), que chama a função do aplicativo sem alteração. Efeitos: quem cria vira administrador do quadro; seis etapas (Solicitações, Backlog, Fazendo, Aprovação Interna, Em Ajuste, Entregue), lidas depois da criação e devolvidas em `statuses`; nome único na equipe; limite de quadros do plano. Quem pode: administrador ou moderador da equipe (a regra da tela), conferido antes pelo MCP. Nome já usado → devolve o quadro existente (`already_existed: true`, `effect: already_applied`), sem alterar. Nome limitado a 100 caracteres (limite da função; antes o esquema aceitava 200 e falharia).
3. **Criação única** — três camadas: nome único (vale hoje); `idempotency_key` com registro na mesma transação; fila por nome dentro da função protegida (as duas últimas dependem da migração). Sem a migração: com chave → `UNSUPPORTED`, nada gravado; sem chave → função do aplicativo direto, com aviso de que criações simultâneas do mesmo nome podem duplicar (a conferência de nome da função do aplicativo não é atômica — observado: 6 chamadas simultâneas, 6 quadros).
4. **`update_board`** — `expected_updated_at` (o `updated_at` lido). A gravação leva a condição de versão; sem linha afetada, o MCP confere se a versão ainda vale para distinguir conflito de falta de permissão. Sem `expected_updated_at` a edição usa a versão lida na própria chamada e avisa — mesma linha da decisão "sem chave: gravar e avisar" da MCP-18. Valores já vigentes → `already_applied`, sem gravar. Descrição vazia limpa o campo, como na tela.
5. `create_board` continua anotado como não repetível (regra geral das criações na MCP-20), embora repetir devolva o mesmo quadro.

## Arquivos

| Arquivo | Alteração |
|---|---|
| `src/lib/mcp/tools/boards/index.ts` | `get_board`, `create_board`, `update_board` reescritos; `boardAccess`, `readBoardStages` |
| `src/lib/mcp/_shared/idempotency.ts` | `create_board` na lista; função sem a operação instalada responde `UNSUPPORTED`; falha original disponível ao handler |
| `src/lib/mcp/contracts.ts`, `permissions.ts` | contratos novos; `board_access` nos extras de erro; regra de criação |
| `src/lib/mcp/tools/boards/read-write.test.ts` | 22 testes novos |
| `_shared/idempotency.test.ts`, `contracts.test.ts` | `create_board` incluído (3 testes a mais), respostas fictícias da função protegida |
| `docs/mcp/sql/MCP-22-criacao-unica-de-quadro.sql` | migração instalada em 29/12/2026 como `drizzle/migrations/0165_mcp22_create_board_once.sql` (arquivos idênticos) |
| `e2e/mcp/quadros.ts`, `fixtures/quadros-apoio.sql` | roteiro e banco local desta issue |
| `e2e/mcp/fixtures/idempotencia-apoio.sql`, `permissoes-seed.ts` | banco local do roteiro de repetição atualizado para a conferência de permissão da MCP-20 (o roteiro falhava em dois comandos desde então; não tinha sido repetido); conexão local do seed |
| `supabase/functions/mcp/index.ts`, manifesto | gerados pelo build e pelo extrator |
| `docs/mcp/MCP-16-cobertura-de-esquemas.md`, `MCP-18-*.md`, `MCP-20-inventario.md`, `src/lib/mcp/AGENTS.md`, `roadmap.md` | atualizados |

## Contratos em uso

| Ferramenta | Preservado | Novo | Mudança visível |
|---|---|---|---|
| `get_board` | `board` com as mesmas colunas | `access` | acesso parcial deixa de ser `NOT_FOUND` |
| `create_board` | `success`, `operation`, `board`, entradas | `statuses`, `statuses_count`, `effect`, `already_existed`, `idempotency`, `idempotency_key` | moderador da equipe passa a criar (regra da tela); nome repetido deixa de ser erro; nome até 100 |
| `update_board` | `success`, `operation`, `effect`, `board`, entradas | `expected_updated_at`, `effect: already_applied`, `CONFLICT` | edição sem versão recebe aviso |

## Migração e reversão

`docs/mcp/sql/MCP-22-criacao-unica-de-quadro.sql`: substitui a função `mcp_idempotent_write` (migração 0164) pelo mesmo corpo com um ramo a mais, `create_board`. Não cria tabela, coluna, política nem índice; não altera `create_board_with_services`. Reversão: reaplicar a função do arquivo da MCP-18. Reversão do código: voltar a `9020eefe` e republicar; por rota, `SOMA_MCP_SUSPENDED_TOOLS`.

## Testes

| Conjunto | Resultado |
|---|---|
| Testes novos | 25 de 25 |
| Projeto | 1.215 de 1.215 |
| Banco local isolado (`quadros.ts`) | 44 conferências, 0 falhas — `MCP-22-log-local.txt` |
| Matriz de permissões da MCP-20 (banco local) | 798 conferências, 0 falhas |
| Repetição da MCP-18 (banco local) | 61 conferências, 0 falhas |
| Suíte da revisão | 10 de 13 (E03, E04, E06 nas issues 32, 41, 26) |
| Trava | 14 de 14 |
| Projeções contra o banco migrado (sem sessão, nenhuma linha lida) | 82 aceitas, 0 recusadas |
| Build e catálogo | build OK; 101 ferramentas |

Banco local: `create_board_with_services`, o gatilho de limite de quadros, a leitura de demandas por projeto e as políticas de quadros, integrantes, etapas e demandas foram copiados do catálogo. Simplificações declaradas no arquivo: sem o perfil gestor de projetos; `can_view_project` reduzida; funções de resumo substituídas por versões locais sem conferência de acesso (pior caso).

## Critérios de aceite

| Critério | Resultado | Evidência |
|---|---|---|
| Para cada papel, descoberta, detalhe e métricas respeitam a matriz | Atendido em ambiente isolado, contra as políticas vigentes; a matriz desta página aguarda aprovação | seção 1 do log, 9 contas |
| Uma ausência não revela dados de outro time | Atendido em ambiente isolado | recusa idêntica para outra equipe, sem acesso e inexistente; lista vazia idêntica |
| Repetir a criação devolve o mesmo quadro | Atendido em ambiente isolado para repetição em sequência (vale sem migração). Simultânea: atendido só com a migração instalada — **não atendido no banco do SoMA+ até instalar** | seção 2 |
| Edição concorrente obsoleta resulta em conflito e preserva a mais recente | Atendido em ambiente isolado | seção 3: sequência e 6 edições simultâneas |
| Servidor publicado | **Não exercitado** | depende de publicação autorizada |

## Diferenças entre MCP e banco (registradas, não alteradas)

- A política de inserção em `boards` só admite o criador da equipe; a função da tela admite administrador e moderador. O MCP segue a função.
- A política de alteração de `boards` só admite administrador/coordenador do quadro; a matriz da MCP-20 também lista a gestão da equipe. Para o moderador da equipe fora do quadro o MCP autoriza e o banco não grava: a resposta é recusa sem efeito.
- Pela tela, a edição de quadro não leva versão e sobrescreve.
- Chamadas diretas às funções de resumo, fora do MCP, seguem respondendo para qualquer quadro até a migração da MCP-14.

## Pendências

- Migração da MCP-22 instalada em 29/12/2026 a pedido do Kelven; conferida só no catálogo (função sem SECURITY DEFINER, ramo `create_board` presente). Falta exercitar no servidor publicado criação com chave e fila por nome.
- Após publicar: as três ferramentas com conta de teste pelo servidor publicado; a homologação por jornada (`jornadas.ts`) não foi repetida.


## Atualização de 29/12/2026 — migração instalada

A pedido do Kelven, a migração foi aplicada ao banco como `0165_mcp22_create_board_once.sql`, byte a byte igual ao arquivo preparado. Nenhum dado foi gravado para teste. Reversão: reaplicar a função do arquivo da MCP-18 (`0164`).
