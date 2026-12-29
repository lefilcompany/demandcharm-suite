# MCP-20 — Permissões por operação e contexto

29/12/2026. Só MCP-20; nenhuma publicação, configuração externa ou migração aplicada.

## Dependências e comparação com a referência

- Referência da revisão: `1c864ae2`; ponto de partida atual: `271164b1`.
- MCP-16 (`e94839f4`): já tem contrato exato para as 101 ferramentas, `domain_code`, `isError`, `request_id`, mensagens seguras e falha persistente sem repetição. Reutilizado, não reimplementado; testes de contrato e protocolo continuam passando.
- MCP-19 (`407f7bdd`, conferências `f005e5ed`/`271164b1`): já confere assinatura, emissor, destinatário, validade, cliente e identidade. Reutilizado sem alteração de escopos, destinatário, clientes ou privilégios; os 29 testes de autorização HTTP continuam passando.
- Entre a referência e o código atual, já foram corrigidos efeito das gravações, prazo, aprovação, links e anexos. Faltavam registro por operação, conferência central do papel antes das gravações e confirmação presa ao alvo. Antes, `confirm: true` + título e `confirm_public_access: true` eram declarações livres do cliente.
- A revisão das anotações encontrou **52 ferramentas anotadas como escrita**, incluindo `archive_board` (indisponível). As três ferramentas de alteração do catálogo de serviços já são indisponíveis e anotadas como leitura; não foram transformadas em escritas.

## Decisões e alterações

| Arquivo | Alteração |
|---|---|
| `src/lib/mcp/permissions.ts` | Registro das 101 ferramentas: leitura/escrita/administração/lote/compartilhamento, contexto, regra MCP, efeito permitido pelo banco, confirmação e anotações. |
| `src/lib/mcp/_shared/authorize.ts` | `withPermission`: lê alvo com RLS, confere papel/autor/responsável, mantém recusas antigas de pedido incompleto e bloqueia edição/lixeira de demanda entregue. Nunca troca a identidade nem amplia RLS. |
| `src/lib/mcp/index.ts` | Aplica a permissão a todas as ferramentas. Ordem efetiva: contrato → identidade → suspensão/trava → permissão → handler → API de dados sob RLS. Instruções sobre dados não confiáveis e confirmação. |
| `_shared/envelope.ts`, `contracts.ts` | Novo erro `CONFIRMATION_REQUIRED` e campo opcional `confirmation` no contrato de erro; marca opcional `untrusted_content` no envelope de sucesso. Campos anteriores preservados. |
| `tools/*/index.ts` (16 famílias) | Anotações explícitas revisadas: sobrescritas/destruições, repetibilidade e alcance externo. 38 blocos de anotações corrigidos, além do texto de exclusão de comentário (ver diff). |
| `tools/comments/index.ts` | Comentário comum usa **general**, não public: a função `can_view_demand_channel` lida do catálogo só aceita general/internal. A documentação da exclusão agora diz só autor, como a RLS. |
| `permissions.test.ts`, `_shared/authorize.test.ts` | 97 testes novos de registro, 52 escritas, papéis, recusa sem escrita, demanda entregue, confirmações e texto de nota/comentário. |
| `contracts.test.ts`, `test-support/fake-backend.ts` | Ações sensíveis exercitadas em duas chamadas; funções booleanas de papel simuladas com booleano. Não relaxa contrato. |
| `e2e/mcp/permissoes.ts`, `permissoes-seed.ts`, `fixtures/permissoes-*.sql` | PostgreSQL + PostgREST local com dez contas fictícias, dois quadros/equipes, quatro papéis em cada equipe; bloco de rede recusa qualquer destino externo. |
| `e2e/mcp/testes-mcp-soma.mjs` | Roteiros ganharam leituras de alvo/papel e a segunda chamada de confirmação; valores e asserções da revisão preservados. |
| `AGENTS.md`, `roadmap.md`, estes relatórios | Regra técnica, estado do trabalho, inventário e evidência. |

O bundle `supabase/functions/mcp/index.ts` e o manifesto só são produzidos pelo plugin/extrator oficial, nunca editados à mão.

### Confirmação das ações sensíveis

Doze ferramentas: exclusões de demanda, subtarefa, comentário, anexo, modelo e recorrência; arquivamento de demanda e nota; criação de link público; inclusão, retirada e troca de papel no quadro. `archive_board` continua indisponível, sem pedir confirmação.

1. A primeira chamada lê o alvo e confere a permissão. Não grava. Devolve erro de negócio `CONFIRMATION_REQUIRED`, `effect: none`, `retryable: false`, descrição do alvo, alcance, reversibilidade e `confirmation.token`.
2. O cliente mostra isso à pessoa. Só depois de ela confirmar repete **os mesmos argumentos** com `confirmation_token`.
3. Assinatura HMAC-SHA256 presa à ferramenta, conta, aplicativo, sessão, argumentos, alvo descrito, alcance e validade (10 minutos). Trocar ID, ferramenta, conta, sessão, papel, validade do link ou ingresso automático invalida o código. A validade também é assinada.
4. A assinatura usa uma chave **privada do servidor**, `SOMA_MCP_CONFIRMATION_SECRET` (mínimo 32 caracteres). Não usa como chave a credencial que o próprio cliente conhece. Sem essa configuração a ação sensível responde `UNSUPPORTED`, sem código nem gravação.
5. O código só sai no campo estruturado `confirmation`; nunca no texto compatível nem no registro de falhas. Não é credencial de acesso e não substitui a autorização do alvo, refeita em toda chamada.

**Pendente externo:** chave privada ausente na lista de segredos conferida neste turno; responsável técnico **a definir**. Nada foi enviado à área de segredos. Antes de publicar, ele precisa configurar a chave, e é necessário repetir a confirmação com OAuth real no servidor autorizado para teste.

Os argumentos antigos `confirm`, `confirm_title`, `confirm_public_access`, `confirm_auto_join` continuam existindo e valendo, mas sozinhos não executam uma ação sensível. É um endurecimento deliberado: consumidores antigos precisam seguir a resposta de confirmação. Nenhum contrato de sucesso foi removido.

### Texto escrito por pessoas

Notas, comentários, títulos e descrições saem marcados `untrusted_content: true`, sem contaminar `warnings` (um aviso continua significando problema). Instruções estáticas dizem para tratar texto como dado, nunca como ordem. Uma chamada sensível isolada com flags verdadeiras, texto "confirmado" ou código colado por outra conta é recusada sem efeito.

**Limite importante:** o servidor comprova a vinculação do código e a segunda chamada, não comprova que uma pessoa realmente clicou/confirmou no cliente. Um assistente malicioso na mesma sessão pode pedir o código e repeti-lo; nenhuma assinatura resolve a origem humana da aprovação. Uma garantia completa de aprovação humana requer UI de aprovação confiável ou contrato de aprovação suportado pelo cliente, ainda não integrado. Publicação em um serviço externo não existe neste catálogo e não foi inventada para o teste. Comentário normal continua sendo uma escrita permitida sob RLS; não se declara que a marca de dado impede todo cliente de postá-lo automaticamente.

## Matriz de permissões esperadas e observadas

- Inventário completo: `MCP-20-inventario.md` (101 ferramentas, regra MCP e regra do banco separadas; 52 escritas).
- Matriz observada e conferências individuais: `MCP-20-matriz-A.txt` e `MCP-20-matriz-B.txt`.
- **798 conferências em A + 798 em B = 1.596, zero falhas.** Vinte operações, oito contas participantes, nos dois sentidos. Duas contas extras servem de alvo das mudanças de participação.
- A matriz usa os handlers atuais e uma API de dados real local, não mocks. Cada operação é chamada pelo MCP e também gravada diretamente como a conta. O estado completo das tabelas locais é comparado antes/depois de cada recusa. Nenhuma recusa do MCP teve efeito colateral.
- As fixtures reproduzem estruturas e predicados de acesso lidos do catálogo, mas **não são um clone integral do banco migrado do aplicativo**: não incluem todos os gatilhos, perfis de projeto/finanças, armazenamento, notificações ou funções. A criação composta é comparada com inserção direta da demanda, não com uma jornada completa da aplicação.

| Regra principal | MCP | Banco da fixture |
|---|---|---|
| Editar demanda | admin/coordenador/agente; criador/responsável também | membro do quadro; leitura de solicitante só da própria demanda |
| Mover etapa, criar demanda composta, iniciar tempo | admin/coordenador/agente | participação no quadro ou na equipe (mais amplo) |
| Quadro, participação e modelos | gestão do quadro/equipe conforme operação | predicados de gestão do quadro/equipe |
| Comentar no geral / interno | leitura + regra do canal | geral: membro da equipe; interno: admin/coordenador/agente |
| Excluir comentário | só autor | só autor |
| Lixeira, definitiva, link público | integrante que enxerga a demanda + confirmação | membro do quadro; definitiva só já arquivada |
| Criar solicitação | exige participação na equipe | INSERT exige apenas autoria; a fixture permite equipe alheia |
| Projetos | identidade preservada, decisão por perfil/RLS | `has_module_permission('projects.edit')`, `has_project_edit_access` — **não exercitado na matriz local** |

A diferença de INSERT de solicitações foi confirmada na definição da política, e reproduzida **só localmente**. O MCP agora recusa a equipe alheia antes da escrita; a API direta do banco continua dependendo das regras atuais, não corrigidas neste turno. Não se declara proteção completa do banco para esse caso. Tampouco se altera a RLS para fazê-la coincidir artificialmente com a matriz do MCP.

## Resultado dos critérios

| Critério | Resultado |
|---|---|
| Administrador, moderador, executor, solicitante em duas equipes; matriz separa MCP e banco | **Atendido no ambiente local reduzido:** 20 operações, oito contas, dois sentidos. Não equivale à homologação de todas as 52 escritas no banco integral migrado. |
| Confirmação não serve para outro alvo | **Atendido localmente:** alteração de alvo, ferramenta, conta, sessão, alcance, validade ou ingresso recusada; pedido exato executa. Precisa de chave e teste externo antes de declarar o fluxo publicado verificado. |
| Texto de nota/comentário não inicia publicação, exclusão ou compartilhamento | **Parcial:** marca de dado, instruções e chamadas sensíveis isoladas recusadas; código de outra conta colado no texto não executa. Aprovação humana confiável no cliente e publicação externa não exercitadas; não declarar atendido integralmente. |
| Evidência de recusa sem efeito colateral | **Atendido localmente:** estados idênticos após todas as recusas; matriz e testes registram os resultados. |
| Preservar identidade, contratos e RLS | **Atendido no código/testes:** sem troca de credencial, sem serviço privilegiado, sem alteração de políticas; contratos antigos preservados com campos opcionais e erro adicional. |
| Nada em produção | **Não atendido estritamente:** houve desvio de teste descrito abaixo; todo o restante rodou localmente e não houve publicação/configuração/migração. |

## Testes e build

- MCP: **475/475**, incluindo **97 novos**; contrato, protocolo e 29 testes HTTP da MCP-19 passaram.
- Projeto: execução completa final **1.167/1.167**, 132 arquivos de testes.
- Matriz isolada: **798/0 + 798/0**; PostgreSQL e API local, bloqueio de endereços externos.
- Trava do código gerado: **14/14**.
- Suíte da revisão: **10/13**; os três controles e E01, E02, E05, E07, E08, E09, E10 passam. E03/E04/E06 seguem nas issues 32/41/26; não foram corrigidos nem tiveram asserções enfraquecidas.
- Build automático: entradas após as alterações dizem `build OK`. Extração oficial final confirmou **101 ferramentas**; não é publicação.

## Desvio de ambiente e limpeza

O pedido proibia alterações em produção. Por erro, começou-se com o método das issues 01/14: sete contas temporárias e duas equipes fictícias no banco único do app. Foram criados só dados fictícios, sem alterar equipes ou pessoas reais, mas isso **contrariou a restrição deste pedido**. As rodadas ficaram incompletas e não são a evidência de aceite.

As equipes e avisos dessa rodada foram removidos **pelas próprias contas de teste**, pela API do aplicativo, antes de continuar. A evidência final foi refeita em PostgreSQL isolado, com dez identidades puramente fictícias, sem criação de contas ou dados no app. A leitura de limpeza confirmou **zero** equipes, quadros, demandas, solicitações, comentários e notas dessa rodada. Nenhuma migração ou segredo foi aplicado e nada foi publicado.

## Migrações, reversão e pendências

- **Migrações MCP-20: nenhuma.** `fixtures/permissoes-*.sql` são só apoio local, não entram no histórico de migrações e nunca devem ser aplicadas no app.
- Reversão por rota: manter `SOMA_MCP_SUSPENDED_TOOLS` (MCP-14), que continua recusando antes de consultar dados. A trava MCP-09 continua intacta.
- Reverter o código: restaurar a revisão anterior à MCP-20 e regenerar bundle/manifesto pelo processo oficial; publicar só quando autorizado. Nenhuma reversão de banco é necessária.
- Alterar/retirar a chave privada invalida códigos emitidos; sem chave, ações sensíveis ficam indisponíveis. Não usar ausência de chave para contornar a confirmação.
- Pendências: responsável técnico e chave de confirmação; aprovação humana confiável no cliente; homologação integral com perfis de projeto, RPCs/gatilhos/armazenamento e OAuth real; avaliação da RLS de INSERT de solicitações; republicação autorizada. Nada disso foi marcado como atendido.
