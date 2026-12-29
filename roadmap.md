# Roadmap

## Consulta de clientes pelo MCP (29/12/2026)
- [x] `list_clients`: clientes do financeiro por segmento, cidade, UF, CEP, endereço e nome; exige acesso financeiro; documento e observações nunca saem. 19 testes; catálogo passa a 102 ferramentas.
- [ ] `list_clients` com dados e contas reais — após publicação, conferir os filtros com uma conta com acesso financeiro e a recusa com uma conta sem; não exercitado (só 1 de 18 clientes tem segmento e nenhum tem cidade).

## MCP-30 — canais de comentários (29/12/2026)

- [x] list_comments marca comentário × evento (`kind`), aplica o canal na consulta pelo papel de quem chama e declara os canais lidos; post_comment virou ação confirmada (destino, canal, quem lê e texto na confirmação) e grava sempre pela função protegida — uma confirmação, um comentário; delete_comment recusa evento do histórico e devolve só o item afetado. Sem migração.
- [x] Banco local isolado: 74 conferências, 0 falhas em 9 rodadas (docs/mcp/MCP-30-log-local.txt); 27 testes novos, 1.428 no projeto; MCP-17 103/0, MCP-18 62/0, matriz MCP-20 812/0, MCP-27 41/0, MCP-29 46/0.
- [ ] Configurar a chave privada SOMA_MCP_CONFIRMATION_SECRET (não está nos segredos do projeto): sem ela, depois de publicado, post_comment e as outras 12 ações sensíveis respondem UNSUPPORTED. Responsável a definir.
- [ ] MCP-30 no servidor publicado — após publicação autorizada, repetir a matriz de canais e o ciclo publicar/repetir/excluir com contas de teste; não exercitado.
- [ ] Decisão do Kelven: padrão de list_comments (hoje comentários e eventos, marcados) e canal padrão de post_comment (hoje Geral, declarado na confirmação).
- [ ] Decisão do Kelven: levar ao MCP a regra da tela que esconde o canal Geral em demanda só de internos, e o aviso aos participantes a cada mensagem.

## MCP-29 — gravações de subtarefas (29/12/2026)

- [x] create_subtask lê a demanda, limpa o título (em branco é recusado) e grava a posição "último + 1"; toggle_subtask é estado desejado e não grava em repetição; update_subtask troca só o título; delete_subtask devolve o item excluído e a demanda, e a repetição responde NOT_FOUND. Sem migração.
- [x] Banco local isolado: 46 conferências, 0 falhas em 6 rodadas (docs/mcp/MCP-29-log-local.txt); 27 testes novos, 1.401 no projeto; MCP-17 103/0, MCP-18 61/0, matriz MCP-20 798/0, MCP-27 41/0.
- [ ] MCP-29 no servidor publicado — após publicação autorizada, repetir o ciclo completo com contas de teste; não exercitado.
- [ ] Decisão do Kelven: posição única de subtarefa em criações simultâneas sem chave (exige regra no banco).
- [ ] Decisão do Kelven: regra no banco contra título de subtarefa em branco (hoje só a tela e o MCP validam).
- [ ] Decisão do Kelven: limite do título de subtarefa — MCP aceita 500 caracteres, a tela 200.

## MCP-28 — criação composta e dependências (29/12/2026)

- [x] create_demand_with_subdemands confere índices (1..N, principal sem índice), autorreferência, par repetido, ciclo e serviço visível antes de gravar, segue pela função do aplicativo em uma transação e devolve id_map; add_dependency lê as duas pontas, recusa ciclo, outro quadro, lixeira e a própria principal, e repetir devolve a mesma ligação. Sem migração.
- [x] Banco local isolado: 49 conferências, 0 falhas em 9 rodadas (docs/mcp/MCP-28-log-local.txt); 34 testes novos, 1.374 no projeto; MCP-18 61/0, matriz MCP-20 798/0, MCP-26 40/0, MCP-27 41/0.
- [ ] MCP-28 no servidor publicado — após publicação autorizada, repetir criação composta, pedido inválido e dependências com contas de teste; não exercitado.
- [ ] Decisão do Kelven: função de banco com fila por quadro para add_dependency (hoje duas dependências opostas simultâneas nunca deixam ciclo, mas quase sempre as duas são recusadas).
- [ ] Decisão do Kelven: impedir ciclo e demanda de outra equipe em dependências no próprio banco (a tela grava direto e continua aceitando).
- [ ] Decisão do Kelven: exigir serviço ligado ao quadro nas criações pelo MCP.

## MCP-27 — transições, seguidores e arquivo (29/12/2026)

- [x] move_demand lê a demanda, só aceita etapa ativa do próprio quadro e não grava em repetição (a data da transição é do banco); add_follower por inserção pura (responsável permanece principal); remove_follower nunca retira o responsável; archive_demand sem data enviada, com a primeira data e a orientação de restauração na resposta. Sem migração. Evidências em docs/mcp/MCP-27-transicoes-seguidores-e-arquivo.md.
- [x] Banco local isolado: 41 conferências, 0 falhas em 20 rodadas (docs/mcp/MCP-27-log-local.txt); 31 testes novos (saldo de 27, 4 genéricos substituídos), 1.340 no projeto; matriz MCP-20 798/0, MCP-26 40/0.
- [ ] MCP-27 no servidor publicado — após publicação autorizada, repetir movimento, seguidores, lixeira e restauração com contas de teste; não exercitado.
- [ ] Decisão do Kelven: levar ao MCP a regra da tela para demanda principal com subdemandas (só revisão/entrega, sem dependência pendente); hoje só a tela aplica.
- [ ] Decisão do Kelven: função de banco para impedir que duas retiradas simultâneas deixem sem ninguém uma demanda sem responsável marcado.

## MCP-26 — detalhe e histórico verificáveis (29/12/2026)
- [x] get_demand separa responsável presente, sem responsável marcado, ninguém (confirmado) e indisponível (assignees null, aviso, parcial); atraso pela regra do resumo. E06 passa (suíte da revisão 11/13).
- [x] reschedule_demand: dia de calendário, motivo com palavra, mesma data = já aplicado; com idempotency_key a repetição tardia devolve o primeiro resultado (função protegida, fila por demanda).
- [x] demand_deadline_history: ordem por data e ID, autor e tipo de cada evento, não visível/indisponível sem afirmar zero, conferências entre eventos e prazos guardados, atraso pela regra do resumo.
- [x] Banco local isolado: 40 conferências, 0 falhas em 6 rodadas (docs/mcp/MCP-26-log-local.txt); 28 testes novos; MCP-25 48/0, MCP-18 61/0.
- [ ] Decisão do Kelven: instalar docs/mcp/sql/MCP-26-reagendamento-sem-evento-repetido.sql; até lá, reschedule_demand com idempotency_key responde UNSUPPORTED (sem chave funciona como hoje).
- [ ] Aguardando publicação autorizada: as três ferramentas no servidor publicado com conta de teste (não exercitado).
- [ ] Limite conhecido: mudanças distintas e simultâneas da mesma demanda podem ser registradas fora da ordem real (o banco data o evento pelo início da transação); o histórico acusa, corrigir exige mudar o gatilho do aplicativo.

## MCP-25 — listas e busca de demandas (29/12/2026)
- [x] list_demands e search_demands com filtro de responsável (vínculo principal; assignee_role any inclui seguidores), combinado no banco com etapa, prioridade, quadro e equipe.
- [x] Busca literal: acentos e pontuação respeitados; %, _ e * deixaram de ser curingas.
- [x] is_overdue da linha pela regra do resumo, com data e fuso de referência; desconhecido sai null com aviso.
- [x] Banco local isolado: 48 conferências, 0 falhas (docs/mcp/MCP-25-log-local.txt); 181 demandas: 187.961 → 71.358 caracteres no modo curto (−62%); 26 testes novos; MCP-17 103/0, MCP-20 798/0.
- [ ] Aguardando publicação autorizada: as duas ferramentas no servidor publicado com conta de teste e o tamanho com dados reais (não exercitado).
- [ ] Decisão do Kelven: 984 demandas reais têm participantes sem responsável marcado; o resumo conta o participante mais antigo e o filtro novo só o marcado.
- [ ] Decisão do Kelven: busca que ignore acentos (exige extensão no banco) e modo curto como padrão da lista de demandas.

## MCP-24 — catálogo de serviços e limite do vínculo (29/12/2026)
- [x] list_services resumida por padrão (view: full disponível), escopos todos / raiz / filhos declarados na resposta; união das páginas conferida por conta.
- [x] attach_service_to_board sem incluir-ou-atualizar: omitido preserva, número altera, null remove, 0 não apaga limite existente; só serviço da equipe do quadro.
- [x] Banco local isolado: 46 conferências, 0 falhas (docs/mcp/MCP-24-log-local.txt); 180 serviços: 161.978 → 38.250 caracteres (−76%); 19 testes novos; paginação MCP-17 103/0.
- [ ] Aguardando publicação autorizada: as duas ferramentas no servidor publicado com conta de teste e o tamanho com o catálogo real (não exercitado).
- [ ] Decisão do Kelven: remover o limite sem confirmação em duas chamadas (hoje basta ser administrador ou coordenador do quadro e enviar null).

## MCP-23 — ingresso, mudança de papel e remoção em quadros (29/12/2026)
- [x] add_board_member só inclui (sem upsert): mesmo papel = já aplicado; outro papel = CONFLICT, papel preservado; só pessoas da equipe do quadro.
- [x] update_board_member_role e remove_board_member gravam com a condição do papel lido; retirada nomeia quadro e pessoa e repetir responde NOT_FOUND.
- [x] Regra nova no MCP: o quadro mantém ao menos um administrador; rebaixar/retirar administrador vai pela função mcp_change_board_member (fila por quadro).
- [x] Banco local isolado: 50 conferências, 0 falhas (docs/mcp/MCP-23-log-local.txt), com disputas simultâneas; 21 testes novos; matriz MCP-20 798/0.
- [x] Função da MCP-23 instalada em 29/12/2026 a pedido do Kelven (drizzle/migrations/0166_mcp23_last_board_admin.sql, idêntica a docs/mcp/sql/MCP-23-ultimo-administrador-do-quadro.sql); conferida no catálogo (sem SECURITY DEFINER, anon não executa). Rebaixar/retirar administrador pelo MCP ainda não exercitado no servidor publicado.
- [ ] Decisão do Kelven: a tela não tem a regra do último administrador nem impede incluir pessoa de outra equipe pela API; levar as duas regras ao banco (gatilho) vale para todos os clientes e fica fora desta issue.
- [ ] Aguardando publicação autorizada: as três ferramentas no servidor publicado com conta de teste (não exercitado); a tela avisa a pessoa ao incluir/alterar/retirar e o MCP ainda não.

## MCP-22 — leitura e edição de quadros (29/12/2026)
- [x] Comparar visibilidade de consulta, função de resumo e tela; matriz por papel (9 contas) sem alterar políticas.
- [x] create_board pela função do aplicativo, com etapas conferidas e criação única por nome; update_board com versão (updated_at) e CONFLICT; get_board com a forma de acesso.
- [x] Banco local isolado: 44 conferências, 0 falhas (docs/mcp/MCP-22-log-local.txt); 25 testes novos; matriz MCP-20 798/0; repetição 61/0.
- [x] Migração da MCP-22 instalada em 29/12/2026 a pedido do Kelven (drizzle/migrations/0165_mcp22_create_board_once.sql, idêntica a docs/mcp/sql/MCP-22-criacao-unica-de-quadro.sql); conferido no catálogo. Criação com chave e fila por nome ainda não exercitadas no servidor publicado.
- [ ] Aguardando publicação autorizada: as três ferramentas no servidor publicado com conta de teste (não exercitado).
- [x] Pendência herdada resolvida: migração da MCP-14 instalada em 29/12/2026 (drizzle/migrations/0167_mcp14_board_summary_isolation.sql).

## MCP-21 — perfis, ingresso e limites do plano (29/12/2026)
- [x] Conferir dependências e referência: `max_members` (MCP-15) e `p_code` (MCP-02) já estavam corrigidos; demonstrado por teste.
- [x] get_plan_limits com situação da assinatura e limites aplicados pelo banco; ingresso repetido como estado já aplicado com papel efetivo; retorno do perfil limitado; integrantes sem e-mail por padrão, com e-mail só para dono/moderador.
- [x] Banco local isolado: 58 conferências, 0 falhas (docs/mcp/MCP-21-log-local.txt); 23 testes novos; paginação 103/0.
- [ ] Aguardando publicação autorizada: as quatro ferramentas no servidor publicado com conta de teste (não exercitado).
- [ ] Decisão do Kelven: tornar a função join_team_with_code idempotente no banco (hoje a repetição é resolvida no MCP; a tela segue mostrando "já é membro").

## MCP-20 — permissões por operação e contexto (29/12/2026)
- [x] Conferir MCP-16/MCP-19 e referência; registrar as 101 ferramentas e revisar as 52 anotações de escrita.
- [x] Conferir alvo/papel antes da escrita; confirmação assinada presa à conta, sessão, alvo e alcance; sem chave privada, ação sensível indisponível.
- [x] Matriz isolada em dois sentidos, quatro papéis em cada equipe: 1.596 conferências, 0 falhas; 97 testes novos; relatórios em docs/mcp/MCP-20-*.
- [x] Remover as equipes fictícias do banco único usadas por desvio; refazer evidência só no PostgreSQL local.
- [ ] Aguardando responsável técnico a definir: chave privada de confirmação e autorização para teste externo/republicação.
- [ ] Aguardando aprovação confiável no cliente: comprovar origem humana da confirmação; não declarar proteção integral contra instrução maliciosa em textos.
- [ ] Aguardando ambiente integral isolado: homologar todas as 52 escritas, perfis de projeto, RPCs, gatilhos e armazenamento; avaliar INSERT de solicitação fora da equipe (MCP recusa; RLS preservada).




## MCP-12 — criação e exposição de links públicos (28/12/2026)
- [x] `create_demand_share_token`: segredo gerado no servidor, validade explícita, confirmação do alcance público e do ingresso automático, um link ativo por demanda, fora da trava; `list_demand_share_tokens` só com metadados. 17 testes novos.
- [ ] Aguardando publicação autorizada: repetir no servidor publicado com OAuth de teste (emitir, abrir o link sem login, listar, expirar).

## MCP-11 — aprovação de solicitações pelo fluxo da aplicação (28/12/2026)
- [x] `respond_to_request`: aprova pela função do aplicativo, só confirma com a demanda criada, confere reunião, repetição devolve a mesma demanda; rejeitar/devolver com motivo e efeito conferido; fora da trava. 22 testes novos.
- [ ] Aguardando publicação autorizada: repetir no servidor publicado com OAuth de teste.
- [ ] Aguardando conta de teste com Google Calendar conectado: exercitar o registro e o envio da reunião após aprovação pelo MCP.

## MCP-10 — prazo original e edição de demandas (28/12/2026)
- [x] `update_demand`: regra de prazo única, recusa antes de qualquer gravação, efeito conferido, fora da trava; `reschedule_demand` lê a demanda com as políticas da conta. 23 testes novos, E02 passa.
- [ ] Aguardando publicação autorizada: repetir no servidor publicado com OAuth de teste (edição mista recusada, mudança justificada com um evento, solicitante sem acesso).
- [ ] Decisão do Kelven: a função `reschedule_demand` do banco, usada também pelo aplicativo, aceita mudança de prazo de solicitante em demanda que ele não enxerga; corrigir exige migração.

## Autenticação da documentação MCP (28/12/2026)
- [x] Retirar login por senha e tokens copiados: não são autorização OAuth de um cliente MCP. Manter exemplos e preparação de parâmetros sem executar chamadas.
- [x] Descontinuar mcp-test-login sem processar credenciais; função publicada conferida: 410 oauth_required, sem tokens.
- [x] Conferir documentação no navegador e dois testes de regressão, sem alterar senhas, permissões ou configuração do servidor MCP.

## Segmentos dos clientes (24/12/2026)
- [x] Campo opcional de segmento no cadastro e edição do cliente, com sugestões e entrada livre.
- [x] Visão Por segmento com receita, custos, resultado, margem e projetos, pelos mesmos valores projeto×mês; sem classificação fica em Sem segmento.
- [x] 10 testes passaram; cadastro, edição, resultado e celular conferidos com dados simulados, sem alterar clientes reais.

## API de integração: equipes e projetos (23/12/2026)
- [x] Chave de plataforma (só administrador do sistema), listas GET /teams e GET /projects somente leitura, registro de chamadas. Conferido ao vivo com chave temporária (15 verificações), depois apagada.
- [x] Tela "Chaves de integração" como aba nas configurações da conta de administrador do sistema (/admin/profile?tab=integration-keys) e contrato em docs/api-integracao-v1.md.
- [ ] Aguardando o outro sistema: confirmar o contrato contra o docs/soma-lovable.md (não recebido).
- [ ] Aguardando administrador do sistema: criar a chave real na tela (Kelven não é administrador do sistema).

## Nomenclatura Motor e cadastro AEIOU (23/12/2026)
- [x] Trocar Performance(s) por Motor/Motores nos textos do recurso, sem alterar cálculos ou identificadores internos.
- [x] Criar o motor AEIOU na LeFil Company e conferir sua disponibilidade em Projetos e no Painel Financeiro.

## GitHub: administração do quadro e conta privada (23/12/2026)
- [x] Substituir a permissão anterior de agentes: somente o dono/administradores do quadro configuram a ligação, inclusive nas chamadas diretas.
- [x] Lista de repositórios exige administração do quadro e usa exclusivamente a conta autorizada pelo próprio usuário; chave de consulta separada por usuário e quadro.
- [x] Conferidos 13 testes da regra, 5 da autorização no servidor e tela com administrador, agente e solicitante simulados, sem mudar vínculos reais.

## GitHub → demandas do quadro (22/12/2026)
- [x] Plano aprovado: qualquer equipe conecta a própria conta; um quadro por repositório; importar issues abertas; estado e título vêm do GitHub; issue removida manda demanda para a Lixeira.
- [x] Aplicativo OAuth do GitHub vinculado ao projeto (23/12/2026).
- [x] Construído: dados e permissões, autorização por usuário, importação, aviso assinado do GitHub, aba GitHub do quadro (somente administradores) e selo da issue no cartão e no detalhe.
- [x] Conferido sem GitHub real: regra de sincronização no banco (LIMA TESTES, ligação fictícia removida), 10 testes da regra, 5 da assinatura, endereço público recusando chamadas sem assinatura.
- [ ] Teste de ponta a ponta com repositório real na LIMA TESTES (ligar, importar, abrir, fechar, reabrir, apagar issue, desligar) — depende de o Kelven autorizar a própria conta do GitHub na aba do quadro.

## Revisão dos cálculos do financeiro (21/12/2026)
- [x] Conferência na LeFil (somente leitura): 900 meses de projeto (2025–2027) iguais ao recálculo independente; rateio geral e por performance fecham com a origem; 75 telas de Horas e custos iguais ao Resultado. Relatório nos Arquivos.
- [x] Fechamento do mês destravado: a conferência de totais acusava diferença falsa (R$ 31.247,20 em 11/2026) por comparar despesas lançadas com a distribuição por quadro; agora compara custos lançados com projetos + fora dos projetos (R$ 0,00 em 10 e 11/2026). Mês termina na virada de São Paulo.
- [x] Aba Pró-bono abria com erro no ano inteiro (consulta acima de 8 s); agora 0,8 s para 12 meses.
- [x] Horas de Pessoas, por quadro e do fechamento pela regra dos projetos (mês trabalhado, 16 h por dia): 09/2026 em Pessoas de 27.790 h para 1.786,8 h.
- [x] Despesa direta em Horas e custos pela regra do Resultado (VARZEA - COMUNIDADE 12/2026: R$ 0,00 → R$ 578,00).
- [x] Meta dos totais (Sumário, performance, cliente, quadros) = média ponderada pela receita líquida; régua e selo com o mesmo arredondamento e a mesma fronteira.
- [x] Projeto criado inativo com contrato retroativo não recebe rateio nos meses anteriores ao cadastro.
- [x] Decisões do Kelven: pessoal fora de projeto continua fora do resultado; fechamento trava com qualquer pessoa com horas sem custo (externos do cliente não contam).
- [ ] Centavos: soma das partes de pessoal nos projetos difere da folha em até R$ 0,03 por mês (arredondamento por projeto) e o imposto por quadro em R$ 0,08 no ano; dar o resíduo à maior parte, como no rateio.
- [ ] Visão por quadro, exportação de rentabilidade e fotografia por quadro do fechamento não mostram projetos sem quadro (OFB - TRAFEGO PAGO, VARZEA - COMUNIDADE, COMUNIDADE - PORTO DIGITAL: R$ 132.000,00 de faturamento em 2026); avisar na tela ou vincular os quadros (pendência de vínculos abaixo).
- [ ] Previsto × Realizado (aba oculta): parcela marcada como realizada ainda aparece em mês em que o projeto está inativo.
- [ ] Lançamento antigo preso só ao quadro de um projeto inativo: a despesa conta como "fora dos projetos" e a receita não (sem ocorrência na LeFil).
- [ ] Resultado por cabeça por performance conta a pessoa exclusiva de outro projeto (sem exclusivos na LeFil hoje).
- [ ] Dados da LeFil: 9 timers ligados, o mais antigo desde 10/07 (uma pessoa soma 496 h em 10/2026); pessoas alocadas sem custo cadastrado de janeiro a novembro; OFB e RDF ativos em 2027 sem faturamento; 3 projetos ativos sem faturamento nem equipe recebendo R$ 1.848,73 de rateio por mês.

## Teste de ponta a ponta do financeiro (17/12/2026)
- [x] Roteiro `e2e/finance_happy_path.py` na equipe LIMA TESTES: performance, pessoas, projeto, quadro, faturamento, custo direto, custos por performance, rateio (dias ativos e pró-bono), custos gerais e meta, tudo pela tela, com recálculo independente (`e2e/finance_oracle.py`) a cada passo e remoção ao final.
- [x] Falhas achadas e corrigidas: meta do projeto não salvava (auditoria do banco); cartão Por projeto e total de despesas em Horas e custos sem os custos por performance; mensagem errada ao excluir performance com custos.
- [x] Excluir performance com projetos: permitido, com aviso de quantos e quais projetos ficam sem performance (decisão de Kelven em 17/12/2026); conferido pela tela no roteiro.
- [x] Virada do mês: das 21h à meia-noite do último dia as telas do financeiro abriam no mês seguinte; agora seguem o mês de São Paulo, com simulação no roteiro.
- [x] Painel por quadro (Sumário filtrado por quadro, exportação e fechamento): meta de margem em vigor em vez de 40% fixo e faturamento de projeto com financeiro desligado fora dos totais (LeFil 2026: R$ 471.660,00 — RDF R$ 303.360 e ENXOVAL R$ 168.300); o roteiro confere quadro×mês a cada passo.
- [x] Excluir projeto remove o aviso "Novo projeto criado" que apontava para ele.
- [x] Erro 500 no Painel Financeiro (17/12/2026): a divisão dos custos por performance era refeita para cada projeto×mês e passava do limite de 8 s no ano inteiro; agora é calculada uma vez por mês (LeFil, 12 meses: Por projeto 7,5 s → 1,5 s; por quadro 8 s+ → 1,6 s), com os mesmos números.
- [ ] Roteiro: cenário de ligar e desligar o controle financeiro do projeto de teste (faturamento sai e volta de todos os totais, inclusive por quadro), restaurando o destino das horas do quadro.
- [ ] Painel por quadro: imposto somado sem arredondar por projeto e mês (na LeFil, R$ 0,08 de diferença em 2026 frente à soma dos projetos); decidir em qual quadro fica o centavo quando o projeto tem vários quadros.

## Faturamento com financeiro desligado (17/12/2026)
- [x] Receita de projeto desligado fora do Sumário, faturamento geral e demais totais; lançamentos preservados e valores somente no aviso próprio, inclusive legado identificado pelo quadro.
- [x] Conferido com Kélven em 2026: R$ 1.592.796,88 e 75 notas elegíveis; RDF (R$ 303.360) e ENXOVAL (R$ 168.300) fora das somas e presentes no aviso; 24 parcelas, R$ 527.760 no contrato inteiro, intactas.
- [x] Ensaio isolado de ativar/desativar e fechar dois meses: receita direta e legada sai e volta sem duplicar; fotografias congeladas; equipe temporária removida. Nenhum projeto real foi ativado ou fechado.

## Vinculação entre quadros e projetos (17/12/2026)
- [x] Mapa Quadros e projetos (Projetos e Painel Financeiro › Por projeto) por projeto e por quadro, com busca por projeto, cliente ou quadro, sugestões confirmadas, selo de nome parecido e de vínculo a conferir, e conferência das horas por destino. Filtro e selo "Sem quadro" em Projetos, na lista do financeiro e na tela do projeto.
- [x] Conferido na tela com Kélven: 42 quadros = 25 sem projeto + 4 compartilhados + 13 em um projeto; 3 projetos sem quadro; sugestões para Porto Digital e OFB, nenhuma para VARZEA; 16.317,4 h = 13.028,9 em projetos + 820 aguardando destino + 2.468,6 em quadros sem projeto. Nenhum vínculo criado.
- [ ] Vínculos reais: confirmar Porto Digital e OFB, definir quadro do VARZEA - COMUNIDADE e destino dos 25 quadros sem projeto — decisão da equipe, pela tela.

## Captação de demandas no RDF (17/12/2026)
- [x] Causa: quadro CLIENTE: COMUNIDADE - RDF em dois projetos; 212 demandas adicionadas em bloco ao Calendário 2027 em 14/12, 3 no RDF, 3 nos dois, 1 em nenhum. Títulos repetidos são demandas distintas.
- [x] Tela Distribuir demandas (janela Quadros e aviso no projeto) com destino único por demanda, subdemandas junto, histórico de auditoria e horas acompanhando. Ensaio no banco desfeito ao final: mover 3, repetir sem efeito, recusa sem permissão; tela conferida no RDF sem mover nada; 406 testes passaram.
- [ ] Distribuir as demandas reais entre RDF e Calendário 2027 (209 hoje só no Calendário, 3 nos dois, 1 sem projeto) — escolha da equipe, pela tela.

## Custos por performance (17/12/2026)
- [x] Switch Custo recorrente: desligado cobra somente no mês inicial da vigência; ligado repete até alteração/encerramento. 363 testes financeiros passaram; conferido salvamento real, edição, meses seguintes, preservação da vigência anterior e celular. Custo temporário removido; nenhum custo real alterado.
- [x] Cadastro mensal versionado, com pelo menos uma performance, alteração, encerramento, permissões e auditoria.
- [x] Rateio igual entre performances e por dias ativos nos projetos, incluindo pró-bono; resíduos e valores não distribuídos reconciliados.
- [x] Nova sub-aba em Custos com lista, formulário e conferência da distribuição; cabeçalho móvel ajustado.
- [x] Parcela somada ao rateio indireto nos painéis, quadros, fechamentos, API e exportações, com origem detalhada; pró-bono separa rateio real de performance do geral hipotético.
- [x] 386 testes financeiros, 594 testes no total e typecheck passaram. E2E com custo temporário: 13 projetos e 9 quadros reconciliados, nova vigência e encerramento conferidos, detalhe no projeto e no Sumário, desktop/celular sem erros; custo e histórico fictícios apagados e distribuição voltou a zero. Não havia mês fechado no banco para exercitar essa proteção em uma tela real.

## Vínculo único em Horas e custos e Projetos
- [x] Vínculo salvo pela janela já usa o registro único do projeto; atualizar também as demandas e contagens armazenadas.
- [x] Cartão lê os nomes dos quadros vinculados mesmo quando o usuário não participa deles, pela consulta autorizada existente.
- [x] Conferido no navegador com vínculo simulado: um único salvamento em Horas e custos atualiza Quadros (1), o nome no cartão e a janela Quadros do projeto; nenhum vínculo real alterado. 30 testes passaram.

## Demandas dos quadros nos projetos (16/12/2026)
- [x] Projeto lista as demandas adicionadas mais todas as dos quadros vinculados só a ele; quadro em vários projetos mostra só as adicionadas (decisão do usuário). Cartões de projeto contam do mesmo jeito. Aviso quando a pessoa não participa de um quadro vinculado.
- [x] Leitura ampliada por autorização do usuário: quem vê o projeto lê suas demandas mesmo sem participar do quadro; quadros compartilhados só trazem demandas adicionadas. Alterações e conversas privadas mantêm as permissões existentes.
- [x] Conferido com Kélven: SHOPPING RECIFE 168 demandas, CGEE 49; abertura individual somente para leitura. Demanda de outra equipe não retornou dados e consulta anônima foi recusada; testes da lista e dos projetos passaram.

## Horas ao vincular quadros (16/12/2026)
- [x] Causa: mês sugerido era o do cadastro do projeto, não o início do contrato; quadro desvinculado não podia ser vinculado de novo. Sugestão corrigida, "Alterar início" e novo vínculo liberados.
- [x] CGEE - MONITOR NEWS: PLATAFORMA: MONITORNEWS revinculado desde 06/2026 pela tela, com a conta de Kélven; horas de jun–dez passaram a entrar (ex.: 07/2026 14,51 h).
- [x] SHOPPING RECIFE: início do quadro alterado para 04/2026 pela tela; horas de abr–nov passaram a entrar (ex.: 04/2026 31,21 h). Custo de pessoal inalterado nos dois.
- [ ] Timer da Lívia Rodrigues ligado desde 31/07 no PLATAFORMA: MONITORNEWS soma ~360–372 h por mês no CGEE (ago–nov) — alguém da equipe precisa parar/corrigir o timer na demanda.

## Painel geral alinhado aos projetos (16/12/2026)
- [x] Regras de imposto, pró-bono, despesas diretas e fechamento alinhadas nos caminhos da equipe e por quadro; faturamento mensal antigo passa a usar a consulta por período e imposto consolidado soma cada projeto×mês.
- [x] Conferido com Kélven: 14 projetos × 12 meses (168 meses), sem divergência nos valores comparados; faturamento e impostos de jan–dez reconciliam com os valores fora dos projetos; 276 testes financeiros e build OK; Sumário, faturamento geral e filtro por quadro sem erros.
- [x] Texto da base de pessoas corrigido: solicitantes internos entram; externos do cliente e prestadores ficam fora. A LeFil não tem mês fechado para exercitar a troca de pró-bono após fechamento.

## Cálculo do pessoal compartilhado evidente (16/12/2026)
- [x] Regra mantida (custo ÷ projetos); custo cheio por projeto rejeitado. Conta "custo mensal ÷ projetos = parte" em Horas e custos, na conferência da equipe e atalho na linha do Resultado; exportação com custo mensal da pessoa. Conferido com a conta de Kélven em dezembro no MORADA PET e no MAGALU (soma das partes = custo de pessoal). Arquivo exportado não foi aberto.

## Demandas de desenvolvimento do financeiro (lista de 16/12/2026)
- [x] 01 — Periodicidade: cálculo já era mensal (conferido jan–dez do MORADA PET e dezembro da equipe contra os lançamentos); formulário de contrato sem duração pré-preenchida, aviso de mês único e valor mensal na lista. Conferido nas telas com a conta de Kélven, sem lançar nada.
- [ ] NETSHOES - MONITOR NEWS: R$ 60.000 inteiros em 12/2026 — aguarda a Ana confirmar se é valor mensal ou total do contrato.
- [x] 04 — Pró-bono: Missão CMO Mulheres 2026 ativada individualmente com auditoria; receita, impostos e rateio real zerados, resultado anual −R$ 176.634,77 e presença confirmada no projeto, Sumário, Por projeto e Pró-bono. Visão Pró-bono inclui R$ 11.340,42 de rateio informativo. Exemplo de R$ 5.000 testado; 44 testes passaram.
- [x] 06 — Equipe explícita no financeiro: Missão CMO com Marcos, Samuel, Sinara e Vinicius; herança de participantes dos quadros removida. Internos sem perfil deixam de ser “Sem vínculo”; horas fora da alocação aparecem separadas, sem custo. Missão anual R$ 176.634,77 → R$ 31.464,99; equipe R$ 548.753,20 → R$ 454.854,65. Doze meses reconciliados, painéis conferidos com Kélven e 300 testes passaram.
- [x] 07 — Rateio indireto: regra conferida e mantida; cada projeto e mês informa a situação (rateado, zerado, não configurado, incompleto, não se aplica); avisos e selos no projeto, Sumário, Por projeto, Por performance, Por cliente (nova coluna) e Custos. Conferidos 12 meses × 15 projetos com Kélven, soma = origem; 310 testes passaram. ENXOVAL SOLLUS e RDF - AÇÕES CASA EM DIA seguem desligados por decisão do usuário, apenas sinalizados.
- [x] Ana: cadastrar custos gerais de jan–nov/2026 — feito em 16/12/2026 por ordem do usuário: fixa R$ 8.800,00, operacional R$ 10.000,00 e administrativa R$ 14.000,00 valendo desde janeiro (R$ 32.800,00 por mês, R$ 393.600,00 no ano); operacional de R$ 90.000,00 de outubro e o de R$ 0,00 de novembro retirados. Conferido na tela: 12 meses com R$ 32.800,00, sem meses sem cadastro, e os 15 projetos com rateio no ano somando a origem.
- [x] 11 — Validação: 3.840 valores (15 projetos × 32 meses × 8 indicadores) recalculados dos lançamentos e alocações, sem divergência; telas conferidas com Kélven. Novo aviso de pessoal sem custo cadastrado; 312 testes passaram.
- [ ] Ana: cadastrar custo das pessoas alocadas sem custo vigente (05/2025 a 10/2026).
- [x] Duas despesas de teste em 10/2026 (R$ 48.000,00): apagadas com autorização do usuário; registros ausentes na consulta de confirmação e duas exclusões preservadas no histórico financeiro.
- [ ] 08 a 10 — uma por vez, na ordem que o usuário pedir.

## Cliente nos cartões de projetos (16/12/2026)
- [x] Cliente como subtítulo compacto, com leitura somente de id/nome sob permissões existentes. Conferido com Kélven na LeFil, desktop e celular; nomes longos e indisponíveis com respostas simuladas; 3 testes de projetos passando. Troca de equipe não exercitada: a sessão não retornou outra equipe disponível.

## Correção do acesso ao quadro (16/12/2026)
- [x] Validar o quadro salvo antes das consultas do painel e ao trocar de equipe; bloqueio de quadros sem permissão preservado. Quatro testes passaram; painel conferido com a conta de Kélven e seleção antiga da LIMA TESTES, consultando somente o quadro acessível da LeFil (HTTP 200, sem erros).

## Ajustes da reunião de 15/12/2026 (entrega 17/12)
- [x] Etapa 1 — Projetos no Painel Financeiro: lista "Projetos da equipe" na aba Por projeto com todos os projetos, filtros e destaques (contrato a vencer/vencido, sem configuração financeira) e botão para ligar o financeiro. Conferido na LIMA TESTES. Decidido: "a vencer" = 60 dias; projetos da LeFil ligados um a um pelo botão.
- [x] Etapa 2 — Simulador oculto; Configurações Gerais só com o imposto (meta, desconto, perfis e tipos de contrato ocultos, valores salvos seguem valendo); custos variáveis na aba Custos. Telas conferidas na LIMA TESTES; salvar não foi exercitado na tela.
- [x] Etapa 3 — Pessoas e encargos: CLT ou PJ; encargos automáticos e editáveis só para CLT conforme a planilha da Ana (13º 1/12, férias 1/36, FGTS 8%, INSS 20%, FGTS/INSS sobre as provisões); benefícios detalhados; editar/apagar vigências (meses fechados travados). Testado na tela na LIMA TESTES com vigência de teste criada, editada e apagada.
- [x] Etapa 4 — Clientes e contratos: tipo de contrato (Sazonal / Fee mensal) no cadastro do cliente; cliente lista cada projeto (produto) com atalho para o faturamento e aceita projetos com financeiro desligado; vigência do projeto com inativação automática diária e aviso no sino. Testado na tela e no banco na LIMA TESTES (dados de teste apagados).
- [x] Etapa 5 — Pessoas no centro de custo: gestor financeiro (ou quem criou o projeto) remove pessoas de projeto inativo com data de saída; custo conta até o mês da saída. Externos do cliente (Denise, Lucilene) saem só das listas do financeiro. Remoção testada na tela na LIMA TESTES com projeto de teste (apagado); a lista sem externos não foi conferida na LeFil.
- [ ] Etapa 6 — Publicar o hub para revisão da Ana. Aguarda confirmar qual projeto é o hub.
- [x] Extra: performance do projeto editável por dono e gestor financeiro, em Adicionar Participantes, com histórico da troca
- [x] Extra: campo Cliente (opcional) na criação do projeto; quem cria vincula o primeiro cliente
- [x] Extra: horas das demandas com uma só regra no Sumário, Previsto × Realizado e financeiro do projeto; cada timer conta no máximo 16 h por dia
- [x] Pró-bono sem exigir faturamento: custo por pessoas + custos diretos; 24 parcelas simbólicas (R$ 2,00) preservadas e fora dos números enquanto o projeto for pró-bono; testado na LeFil e no fluxo E2E com alternância comercial/pró-bono
- [ ] 33 quadros da LeFil sem projeto e 13 projetos com financeiro desligado: as horas deles só entram quando alguém vincular/ligar (decisão do gestor)

## Reorganização da tela de resultado
- [x] Reordenar DRE do projeto e Sumário, com margens em linhas próprias e custos diretos agrupados sem perda de detalhamento.
- [x] Verificar cálculos existentes: 23 testes passaram, incluindo reconciliação em centavos e custos legados.
- [ ] Conferir apresentação com dados reais — a conta atual não tem acesso ao Painel Financeiro na LeFil Company; nenhum acesso foi alterado.

## 1.0-12 — Sumário executivo da operação
- [x] Consolidar DRE por projeto, separando valores não atribuídos e ajustes já incorporados.
- [x] Alinhar evolução mensal, projetos e performances; manter alertas comerciais.
- [x] Testar reconciliação, resíduos e receita zero; conferir a tela autenticada em desktop e celular (LIMA TESTES, 2026). Nenhum fechamento real foi realizado.

## Base financeira — Sprint 04
- [x] Ajustes pós-fechamento somados ao resultado do projeto e listados na aba Resultado; 3 cenários homologados no banco (sem gravar).
- [ ] Ligar controle financeiro nos projetos reais — aguardando decisão do usuário (nenhum projeto ligado hoje).
- [x] Fechamento por projeto (fotografia ao fechar o mês).
- [x] Aba "Por projeto" na tela de finanças.
- [x] Validador do contrato da API externa com paginação (testes).
- [ ] Homologação na tela com conta com acesso financeiro e projeto com dados reais.

## Inteligência Financeira — Fase 4 (fechamento mensal)
- [x] Conferência, simulação, fechamento com fotografia, travamento dos lançamentos, ajustes auditáveis, histórico e CSV.
- [x] Testado no banco (sem gravar): fechar, edição recusada, ajuste somado, refechar/mês atual/sem permissão recusados; 29 testes passando. Tela logada não conferida visualmente.

## Inteligência Financeira — Fase 3
- [x] Definir a próxima fase a partir do escopo original e apresentar o plano.
- [x] Implementar o escopo aprovado, mantendo permissões e cálculos centralizados.
- [x] Verificar cálculos (24 testes), fluxo autenticado de salvar/reabrir/renomear/comparar/exportar/excluir e auditoria; bloqueados usuário sem concessão e exportação de referência não autorizada. Matriz completa com outras contas não verificada.

## Serviços no assistente
- [x] Catálogo verificado em cada mensagem; respostas antigas não prevalecem e falhas não viram catálogo vazio. Confirmados 84 serviços ativos no Testes.
- [x] Oito testes passando; criação aprovada com serviço Nova funcionalidade e demanda encontrada na lista do Testes.

## Documentos no assistente
- [x] Anexar documentos no chat e reutilizar análise/revisão da importação, mantendo o quadro atual.
- [x] Conferir análise real, seleção e confirmação de criação; demanda de teste encontrada na lista do quadro; três testes de arquivos passando.

## Ampliação das ferramentas do assistente
- [x] Consultas de riscos, capacidade, histórico, serviços, tempo, documentos, duplicidades, fluxo e relatórios.
- [x] Criação/edição de demandas, comentários, ações em lote e planejamento de sprint com confirmação explícita.
- [x] Catálogo de todas as ferramentas disponíveis, cinco testes e verificação na conversa real (catálogo, riscos, confirmação e comentário salvo).

## Leitura completa das novidades
- [x] Abrir o texto completo da novidade ao clicar no sino ou no aviso in-app, sem sair da tela atual.
- [x] Conferir leitura e fechamento com uma notificação real; 9 testes passando, incluindo o acesso separado à funcionalidade anunciada.

- [x] Criar tabela de solicitações de demonstração.
- [x] Criar envio público de solicitação com e-mail para o time comercial.
- [x] Criar landing page pública SoMA+ sem preços.
- [x] Criar gestão administrativa das solicitações.
- [x] Verificar funcionamento e corrigir erros pendentes.
- [x] Landing na raiz e sistema em /app, com redirecionamento dos endereços antigos.
- [x] Substituir a landing da rota inicial pela LP-SOMA+ 1:1, com imagens, fontes, animações e rolagem completas.


## Cache compartilhado (Redis/Upstash)
- [x] Funcoes cache-read e cache-invalidate + helper src/lib/cachedFetch.ts
- [x] Servicos, etapas de quadro e perfis lendo via cache com fallback direto ao banco
- [x] Salvar UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN para ativar o Redis (testado: 2ª chamada vem do cache)
- [x] Demandas com cache versionado pelo banco: `board_cache_versions` + triggers (demands, demand_assignees, board_statuses), edge function `demands-read`, chave `demands:<board>:<papel>:v<versão>` (TTL 120s só p/ limpeza). Testado: cached=false → true; após alterar uma demanda, versão sobe e o cache é ignorado

## Assistente do quadro (tool calling)
Decisões: uma conversa por quadro, guardada no navegador (localStorage), com botão "Nova conversa".
Módulo profundo único de métricas no banco (`board_demand_facts` + `get_board_metrics`) — todas as
definições (aberta, entregue no prazo/atrasada, vencida, vence em breve, etapa, responsável) vivem em um lugar só.
- [x] Migração: `board_demand_facts(board_id)` e `get_board_metrics(board_id, from, to, member_id)`
- [x] Edge Function `board-agent` (Lovable AI, tool calling: métricas, listar demandas, membros, solicitações)
- [x] Página `/app/board-agent` com chat, sugestões de perguntas, atividade das ferramentas e markdown
- [x] Item "Assistente do Quadro" no menu lateral (+ redirecionamento do endereço antigo)
- [x] MCP `board_summary_stats` passa a usar `get_board_metrics` (mesmas definições)
- [x] Verificar com perguntas reais no quadro de teste: catálogo e riscos respondidos; comentário interno aprovado e salvo.
- [x] Revisar tom e regras de confirmação do assistente.
- [ ] Opcional: histórico da conversa na nuvem (hoje fica só no navegador)
- [ ] Opcional: usar `get_board_metrics` também no Resumo IA (`board-summary`) para eliminar as fórmulas duplicadas restantes

## Pendências
- [ ] Comparar pg_stat antes/depois do Redis para medir o ganho
- [ ] Confirmar deploy em produção das edge functions que usam `/app/`: process-platform-events, processReleaseEmailDeliveries, detect-production-release, generate-release-notes, ingest-release-event


## Busca semântica
- [x] Índice `search_documents` (pgvector 768d, HNSW) + `match_board_documents` / `search_index_status`
- [x] Edge functions `semantic-index` (indexa demandas, solicitações, membros e serviços via Gemini) e `semantic-search`
- [x] Grupo "Por significado" na busca global do topo, escopo do quadro atual
- [ ] Opcional: reindexação agendada (hoje reindexa sob demanda quando o índice tem mais de 10 minutos)
- [ ] Opcional: incluir notas e comentários no índice


## Latência (banco, permissões e anexos)
- [x] Índices `team_members(user_id)` e `team_members(team_id)`
- [x] Policies de `profiles`, `demands`, `board_members`, `team_members` usando `(select auth.uid())` — perfis: ~503 ms → ~21 ms; demandas: ~0,5 ms
- [x] `REVOKE EXECUTE` de `anon` nas funções internas (gatilhos, manutenção, métricas, busca semântica)
- [x] Links de anexos assinados em lote com cache em memória (`useAttachments.ts`)
- [x] Circuit breaker do cache externo mais rígido (600 ms / 2 falhas / 120 s)
- [ ] Observar crescimento de rollbacks do Postgres (hoje acumulado desde o boot, sem ação)

## Atualização do app sem Ctrl+Shift+R (service worker)
Causa: o worker guardava a página inicial junto com 930 arquivos (32 MB, ~75 s) e a servia do cache;
a hospedagem apaga os arquivos da versão anterior a cada publicação → 404 + tela em branco.
- [x] Worker próprio `src/sw.ts` (injectManifest): página sempre da rede, cópia só como reserva offline
- [x] Precache só com JS/CSS/ícones/fontes; pacotes pesados (shiki/mermaid) em `assets/lazy/` fora do precache
- [x] `/assets/*` com CacheFirst gravando no precache (recupera instalação parcial/cache apagado)
- [x] Modal de atualização não apaga mais os caches; recuperação de chunk ausente ativa o worker novo e recarrega
- [x] `AppErrorBoundary` para nunca ficar em tela branca
- [ ] Publicar e confirmar no endereço oficial que abrir rotas não exige mais Ctrl+Shift+R (testado localmente: instalação 75 s → ~2 s; 930 arquivos/32 MB → 224/8 MB; página nova após publicação; offline abre; prompt de atualização OK)

## Projetos "sumiram" para um usuário (2026-10-09)
Diagnóstico: nenhum projeto apagado (14 na LeFil Company, sem exclusões desde 10/09); donos ainda na equipe/quadros; RLS e grants corretos.
Causa provável no navegador: o worker guardava TODAS as respostas do backend por URL (sem usuário) por 24 h e as usava quando a rede passava de 10 s.
- [x] Worker: só `/rest/v1/` GET, NetworkFirst sem timeout, chave por usuário (`swApiCache.ts`), anônimo nunca guardado; cache antigo apagado no activate
- [x] `useDemandFolders`: user id na chave do React Query
- [x] Tela Projetos e faixa de projetos: estado de erro com "Tentar novamente" (nunca "Nenhum projeto" em falha)
- [x] Faixa de projetos: aviso "Nenhum projeto neste quadro · N em outros quadros" com atalho para ver todos
- [x] Verificado: build local + Playwright (2 contas no mesmo navegador, backend fora do ar: cada conta recebe só a própria cópia; anônimo nunca guardado); tela de erro com retry; aviso na faixa
- [ ] Publicar; o usuário afetado aceita o aviso "Novidades no SoMA!" (ou fecha e reabre o app) — o worker novo apaga a cópia antiga por URL

## Kanban vazio (demandas em etapas que o quadro não mostra)
- [x] Causa: demandas recorrentes e etapas desativadas deixavam demandas fora de qualquer coluna (187 demandas em 16 quadros; 3 pessoas com 100% das suas demandas do Magalu invisíveis)
- [x] Banco: toda gravação de demanda cai numa etapa ativa do quadro; reparo das 187 demandas e dos modelos recorrentes sem disparar notificações
- [x] Desativar etapa com demandas pede o destino e move tudo de uma vez
- [x] Kanban mostra erro com "Tentar novamente" quando a leitura falha e aviso "Limpar filtros" quando os filtros escondem tudo
- [x] Verificado: Hub LeFil mostra as recorrentes no Backlog; bloqueio e troca de etapa testados no banco (sem gravar)
- [ ] AGUARDA DECISÃO DO USUÁRIO — Data de entrega (`delivered_at`) não é gravada em quadros com etapa "Entregue" própria (1.115 de 2.014 entregues sem data) — a regra dos 31 dias não as oculta e métricas de prazo ficam incompletas

## Melhorias de UX/UI do Kanban (2026-10-22)
- [x] Topo enxuto: título menor, subtítulo só em telas largas, menos espaço vertical
- [x] Barra de atalhos por etapa (chips com contagem) que abre e rola até a etapa — scrollLeft, nunca scrollIntoView
- [x] Cards mais densos: padding e tipografia reduzidos
- [x] Ação rápida "Mover para etapa" revelada no hover do card (desktop)
- [x] Atalhos de teclado: `c` nova demanda, `m` minhas tarefas, `Esc` limpa filtros
- [x] Botão "Agendadas" no Kanban no padrão dos demais (outline h-9 cantos 6px); continua pill na lista de demandas
- Verificado com Playwright no viewport 1090x674: chips abrem/rolam, hover revela ação, `m` alterna filtro, todos os botões do topo do Kanban com raio 6px e altura 36

## Base financeira — Sprint 02 (resíduo) e Sprint 03 (2026-11-09)
- [x] Aviso em Lançamentos: pessoas com horas sem vínculo/custo, com atalho para cadastrar
- [x] Admin: resultado + horas e custos ao abrir um projeto
- [x] Configuração por projeto com vigência (impostos, custos variáveis, meta)
- [x] Resultado consolidado por projeto/mês (todos os quadros vinculados)
- [x] API v1 para o painel externo + chave criada pelo dono da equipe
- [x] Aba do projeto: Resultado / Horas e custos / Quadros e pendências / Configuração
- [x] Testes: unidade (centavos, vigência), banco (cálculo, vigência, paginação), API (401/400/200, isolamento)
- [ ] Visão Geral/Rentabilidade com linha por projeto (hoje por quadro dentro do projeto)
- [ ] Conferência visual com conta que tenha acesso financeiro numa equipe

## Perfis de acesso por módulo + interno/externo (2026-11-10)
- [x] Perfis prontos e personalizados, escopo por projeto, servidor checa
- [x] Tipo de membro Interno/Externo/Prestador com etiqueta (equipe, seletor de responsáveis) e filtro na tela de acessos
- [x] Etiqueta também nos cards do Kanban, detalhe da demanda e membros do quadro; filtro interno/externo no Kanban
- [x] Projetos e Relatórios bloqueados por perfil (telas, menu e dados de projetos no servidor)
- [x] Rateio por percentual fixo da receita
- [x] Valores padrão + preço mínimo

## Faturamento por projeto + aviso de novo projeto (2026-11-23)
- [x] Só o faturamento é do projeto (mês, valor bruto, descrição); alíquota, rateio, margem e custos são gerais da equipe e a aba Configuração do projeto é só leitura.
- [x] Faturamento geral da equipe no topo de "Por projeto": total do mês (bruto, NF, líquido) + lista por projeto, com linha "Sem projeto" para lançamentos antigos.
- [x] Ao criar um projeto, dono e gestores financeiros recebem aviso in-app e e-mail para configurar o faturamento; quem criou não recebe.
- [x] Conferido na tela: cartão do total, abas Faturamento e Configuração do projeto, aviso no sino e e-mail enviado (log do envio) — dados de teste apagados.

## Demandas financeiras — 1.0-08 (rateio de despesas indiretas)
- [x] Rateio dos custos gerais proporcional aos dias ativos do mês (pró-bono fora, resíduo na maior parte, mês sem elegível = não distribuído).
- [x] Marcação pró-bono na criação e na tela do projeto, com auditoria; quadro de conferência na aba Custos.
- [x] Testes do rateio (8) e conferência na tela com dados reais (origem = distribuído, diferença R$ 0,00).

## Custo de pessoal faltando nos projetos (2026-12-16)
- [x] Internos com papel "solicitante" na equipe contam no custo de pessoal; Horas e custos mostra o mesmo rateio do quadro de resultado.
- [x] Contratos retroativos recebem pessoal e rateio desde o início do primeiro contrato (não só do cadastro); conferido na LeFil jan–dez/2026 (rateio soma a origem: out R$ 90.000, dez R$ 32.800).
- [ ] Aguardando o usuário: Rafaela Lopes marcada como externa do cliente no financeiro (não conta em nenhum projeto); custos gerais sem valor antes de out/2026 e zerados em nov/2026; pessoas sem custo cadastrado antes de jul/2026.

## Demanda 02 — cálculo dos impostos (2026-12-16)
- [x] Imposto sempre pela alíquota da equipe em vigor no mês (cópia por projeto aposentada); conferido 21% em todos os meses com faturamento da LeFil.
- [x] Resultado do projeto e Sumário com Faturamento bruto, Impostos (%) e Receita após impostos; mês, trimestre e ano somam igual.
- [ ] Troca de alíquota em Configurações Gerais não foi simulada com dados reais (não há equipe com cópia diferente da alíquota da equipe).

## Demanda 03 — custos fixos operacionais (2026-12-16)
- [x] Cadastro confere: Fixa, Operacional e Administrativa mensais, valendo até serem trocados; sem desenvolvimento (basta o total)
- [x] Rateio de out–dez/2026 fecha com a origem em todos os projetos
- [ ] Ana atualizar o valor de Operacional (plataformas, IA, softwares, insumos) e os meses anteriores a dezembro
- [x] Desvincular quadro remove o vínculo por completo (sem histórico) e atualiza cartão, Quadros, demandas e horas; vínculos encerrados de VARZEA e CGEE removidos.
- [x] Exclusão de projeto por criador, dono da equipe, gestor financeiro e gestor de projetos; faturamento sai junto, mês fechado bloqueia.

## P0 da reunião de 16/12/2026 às 11h43
- [x] 02 — Vincular quadro sem escolher mês: histórico completo; vínculos existentes ajustados; conferido na tela (NETSHOES desde 04/2026)
- [x] 03 — Captura de horas e vínculos: destino por demanda, fim no futuro, limite por pessoa, Conferência das horas e Quadros e horas; casos Gávea Angels, Magalu, Monitor News e CGEE conferidos
- [ ] 03 (equipe) — parar/corrigir os timers sinalizados, vincular os 20 quadros sem projeto e escolher o destino das demandas dos quadros compartilhados
- [x] 01 — Faturamento mensal × global: modelo por lançamento, formulários mensal e global com parcelas datadas, referência no Resultado e na lista; conferido na tela (BID WEB R$ 25.000 / impostos R$ 5.250)
- [ ] 01 (Ana) — informar as datas reais das parcelas da GAVEA ANGELS (hoje vêm da divisão por dias)
- [x] 04 — Impostos e consolidados conferidos contra os lançamentos (3.840 valores, 300 projeto×mês de horas, 14 clientes, sem divergência); telas separam dado ausente de valor zero e Por projeto ganhou a conferência das notas com o resultado
- [ ] 04 (Ana) — CALENDÁRIO 2027 - CASA EM DIA sem nenhuma nota; decidir se o faturamento da RDF (hoje no projeto desligado RDF - AÇÕES CASA EM DIA) deve entrar no resultado
- [ ] Por cliente em telas de notebook (1280 px): a tabela ainda rola na horizontal (~320 px) por causa do selo de margem largo; avaliar selo de margem compacto e nome do cliente fixo ao rolar
- [ ] P1 da reunião das 11h43 (05 rótulos de faturamento — em boa parte entregue na 01; 06 meta de 40% só no perfil geral; 07 custos em dólar) — aguardam o pedido do usuário

## Unificar status do projeto e chave do financeiro (18/12/2026)
- [x] Uma chave só: "Inativar projeto" tira o projeto dos dois painéis e troca o status no cartão; meses anteriores à data permanecem (migration 0152)
- [x] Decisão do Kelven: custos diluídos entre todos os projetos ATIVOS — os 9 projetos da LeFil com financeiro desligado foram ligados (rateio de dezembro: 14 → 20 projetos)
- [x] Por projeto: botão Ligar/Desligar financeiro deu lugar a Ativar/Inativar
- [x] Criação de projeto: controle Situação inicial Ativo/Inativo (padrão Ativo), histórico desde a criação e projeto nascido inativo fora dos cálculos; visual conferido, 630 testes passaram e E2E com 197 conferências, zero falhas. Projeto, performance e lançamentos de teste removidos; números da LIMA TESTES restaurados.
- [ ] Retirar da LIMA TESTES as duas contas temporárias E2E Financeiro de 18/12 (agent-test+225f5184@example.com e agent-test+1a709a95@example.com): seguem como participantes porque a sessão delas encerrou; depende de um administrador da equipe remover pela tela Participantes. A conta de 21/12 (agent-test+e1ed18ae@example.com) já saiu da equipe pela própria sessão; restou só o perfil de acesso padrão dela, que não concede nada a quem não participa.
- [ ] Textos antigos "financeiro desligado" e o aviso FinanceOffRevenueNotice ficaram sem uso (nunca aparecem); remover quando mexer nessas telas

## Visibilidade de solicitantes (24/12/2026)
- [x] Solicitantes vendo demandas de outros quadros: demandas com link de compartilhamento ativo eram legíveis por qualquer pessoa sem o link; leitura aberta removida (migration 0160)
- [x] Regra do Kelven: solicitante vê somente o que pediu; proteção no banco para demandas, detalhes, solicitações, busca, indicadores e leitura por projetos. Resumos antigos do quadro inteiro indisponíveis para solicitantes.
- [x] Listas no servidor e no aparelho separadas por conta e revisão das permissões; anexos assinados e resumo gerado respeitam a leitura autorizada.
- [x] Conferido como solicitante no navegador: 11 verificações (lista, consulta direta, cache, indicadores, comentários, anexos, solicitações, busca, projeto e abertura própria/alheia). Agente continua vendo as duas demandas; ao voltar a solicitante o cache operacional não vaza. 13 testes passaram. Projeto, quadro e dados fictícios removidos e ausência confirmada. Geração por IA do resumo não exercitada.

## Refatoração do MCP (revisão de 28/12/2026, 52 issues)

- [x] MCP-01 — referência fixada em 1c864ae2, suíte da revisão guardada (3 controles passam, E01–E10 falham como esperado), trava reversível das oito escritas P0 e ambiente sintético com duas equipes e quatro papéis. Detalhes em docs/mcp/MCP-01-referencia.md.
- [ ] Publicar o app para a trava valer no servidor publicado e conferir uma rota travada por ele — depende de o Kelven publicar.
- [x] MCP-02 — list_my_teams e get_team com projeções operacionais explícitas, respostas remontadas sem código de ingresso ou dados comerciais e ingresso próprio usando p_code. 5 testes novos, 702 testes no total, trava 12/12 e build OK. Evidências em docs/mcp/MCP-02-equipes-sem-codigo.md.
- [ ] MCP-02 no servidor publicado — após publicação autorizada, repetir as duas leituras com OAuth de teste e ensaiar o ingresso real em equipe fictícia; não exercitado nesta issue.
- [x] MCP-03 — list_boards sem archived_at, com os mesmos quadros permitidos nos dois valores de include_archived e aviso explícito; archive_board responde UNSUPPORTED sem banco. 4 testes novos, 706 no total, trava 12/12 e build OK. Evidências em docs/mcp/MCP-03-descoberta-quadros.md.
- [ ] MCP-03 no servidor publicado — após publicação autorizada, repetir os dois filtros com OAuth de teste; não exercitado nesta issue.
- [x] MCP-04 — list_board_statuses lê demand_statuses por status_id, distingue id/board_status_id de status_id, ordena por position e id, aplica is_active e visible_to_roles por papel e avisa quando o quadro não tem etapa válida. 4 testes novos, 710 no total, trava 12/12 e build OK. Evidências em docs/mcp/MCP-04-etapas-quadros.md.
- [ ] MCP-04 no servidor publicado — após publicação autorizada, comparar list_board_statuses com a interface para dois papéis usando OAuth de teste; não exercitado nesta issue.
- [x] MCP-05 — list_board_members usa board_members_user_id_fkey, joined_at e perfil público sem e-mail; quadro vazio, perfil invisível e erro são distinguíveis. 9 testes novos, 719 no total, trava 12/12 e build OK. Evidências em docs/mcp/MCP-05-perfis-membros.md.
- [ ] MCP-05 no servidor publicado — após publicação autorizada, repetir a leitura com OAuth de teste e duas pessoas fictícias; não exercitado nesta issue.
- [x] MCP-06 — overdue_demands e due_soon_demands leem a mesma regra SQL do resumo (board_demand_facts), com fuso, data de referência, janela e total real; histórico indisponível é avisado. Massa de 181 itens reconciliada (93/83/5 com 60 marcas antigas), E05 passa. 15 testes novos, 734 no total, trava 12/12 e build OK. Evidências em docs/mcp/MCP-06-atrasos-entregas-vencimentos.md.
- [ ] MCP-06 no servidor publicado — após publicação autorizada, repetir resumo e listas com OAuth de teste em quadro fictício; não exercitado nesta issue.
- [x] MCP-07 — get_operational_snapshot agregado no banco por get_board_metrics (mesma regra, fuso e data da MCP-06), escopo obrigatório e validado, cobertura, parcial e corte dos 20 responsáveis informados. 25 testes novos; massas de 999, 1.000, 1.001 e 5.000 conferem com a referência; E07 e E10 passam. Sem migração. Evidências em docs/mcp/MCP-07-panorama-agregado-no-banco.md.
- [ ] MCP-07 no servidor publicado — após publicação autorizada, repetir o panorama com OAuth de teste em equipe e quadro fictícios; não exercitado nesta issue.
- [x] MCP-08 — função compartilhada de efeito (_shared/effect.ts) nas exclusões e atualizações unitárias; delete_demand segue a lixeira, exige confirm_title, distingue confirmado, já aplicado e recusado, e saiu da trava. 61 testes novos; E01 passa. Sem migração. Evidências em docs/mcp/MCP-08-efeito-de-gravacoes-e-exclusoes.md.
- [ ] MCP-08 no servidor publicado — após publicação autorizada, repetir excluir, repetir, alvo de outra equipe e exclusão definitiva com OAuth de teste; não exercitado nesta issue.
- [x] MCP-09 (código) — create_demand e assign_demand gravam por duas funções de banco tudo ou nada; etapa por status_id ativo e permitido, aeiou_origin preservado, responsável obrigatório, troca com trava por demanda. 20 testes novos; E08 passa; funções validadas no banco em operação desfeita. Evidências em docs/mcp/MCP-09-criacao-e-atribuicao-em-transacao.md.
- [x] MCP-09 (banco) — instalada em 29/12/2026 a pedido do Kelven (drizzle/migrations/0168_mcp09_create_demand_and_responsible.sql, idêntica a docs/mcp/sql/MCP-09-criar-demanda-e-trocar-responsavel.sql); conferido no catálogo: as duas funções sem SECURITY DEFINER, anon não executa; create_demand e assign_demand saíram da trava (resta archive_board). Duas atribuições simultâneas com contas de teste no banco do app não exercitadas (provadas só no banco local).
- [ ] MCP-09 no servidor publicado — após publicação autorizada, repetir criação, recusas e troca com OAuth de teste; não exercitado nesta issue.
- [x] MCP-13 (código) — delete_attachment em duas etapas conferidas (arquivo, depois registro); o registro é a pendência e a retomada confere o estado real no banco; arquivo usado por outro registro é mantido. 17 testes novos; E09 passa. Evidências em docs/mcp/MCP-13-exclusao-de-anexos-recuperavel.md.
- [x] MCP-13 (banco) — migração 0163 instalada com autorização do Kelven em 28/12/2026; delete_attachment saiu da trava; conferência com anexo fictício desfeita ao final.
- [ ] MCP-13 com armazenamento real — excluir um anexo fictício com conta de teste pela API do armazenamento; não exercitado.
- [ ] MCP-13 no servidor publicado — após publicação autorizada, repetir exclusão, falha e retomada com OAuth de teste; não exercitado nesta issue.
- [x] MCP-14 — homologação por jornada com duas equipes fictícias e seis contas de teste: 144 conferências, 0 falhas; suíte da revisão com 3 controles e 7 casos passando; suspensão por rota (SOMA_MCP_SUSPENDED_TOOLS); MCP passou a recusar resumo de quadro de outra equipe. Evidências em docs/mcp/MCP-14-homologacao-do-primeiro-conjunto.md.
- [x] MCP-14 (banco) — instalada em 29/12/2026 a pedido do Kelven (drizzle/migrations/0167_mcp14_board_summary_isolation.sql, idêntica a docs/mcp/sql/MCP-14-isolamento-do-resumo.sql); conferido no catálogo que a condição current_user saiu da função. Recusa entre equipes com contas reais não exercitada no banco do app (provada só no banco local).
- [ ] MCP-14 no servidor publicado — republicar, repetir as jornadas com OAuth de teste e gravar/retirar o segredo de suspensão em uma rota; não exercitado.
- [ ] Jornada de criação — migração da MCP-09 instalada em 29/12/2026; falta atualizar a J5 de e2e/mcp/jornadas.ts (ainda espera as rotas suspensas) e repeti-la com contas de teste antes de incluir create_demand e assign_demand no piloto.
- [x] MCP-15 — cliente do MCP preso aos tipos gerados do banco (0 diferenças na geração); exemplo controlado acusa 13 erros de contrato; 115 projeções conferidas no banco; corrigidas get_plan_limits, create_recurring_demand e list_services, que falhavam por coluna, campo obrigatório e filtro. 7 testes novos, 933 no total. Sem migração. Evidências em docs/mcp/MCP-15-cliente-vinculado-ao-esquema.md.
- [ ] MCP-15 com sessão real — executar get_plan_limits, create_recurring_demand e list_services com conta de teste; não exercitado.
- [ ] Prioridade em modelos, recorrências (edição) e solicitações pelo MCP — gravam low/medium/high/urgent em vez de baixa/média/alta/urgente; aguarda decisão do Kelven (fora da MCP-15).
- [x] MCP-16 — contrato de saída nas 101 ferramentas (manifesto: 0 → 101), conferido em toda chamada; erro de negócio com domain_code, mensagem, orientação, request_id e retryable; falha persistente sem pedido de repetição; texto do banco, tokens e caminhos fora da mensagem. Causa do INVALID_ARGUMENT reproduzida e corrigida (cliente confere o esquema também em erros). 27 testes novos, 960 no total. Sem migração. Evidências em docs/mcp/MCP-16-respostas-estruturadas-e-falhas.md.
- [ ] MCP-16 com conector real — após publicação autorizada, repetir sucesso, erro de negócio e erro de protocolo por um conector com OAuth de teste e registrar o que ele exibe; não exercitado.
- [x] MCP-17 — paginação por cursor em 21 listas (limit, cursor, next_cursor, has_more, returned_count; total_count só quando confiável), ordem por campo de negócio + ID, projeção resumida em 9 listas (52% a 77% menor) e cliente antigo preservado. Banco local isolado: 103 conferências, 0 falhas, com 1.250 demandas, empates e página final exata. 41 testes novos. Sem migração. Evidências em docs/mcp/MCP-17-paginacao-estavel-e-respostas-compactas.md.
- [ ] MCP-17 com sessão real e no servidor publicado — repetir um percurso com contas de teste (políticas por linha, ordenação de nomes acentuados) e, após publicação autorizada, com OAuth de teste, inclusive tools/list; não exercitado.
- [ ] Projeção padrão das listas — `list_services` passou a `summary` na MCP-24; as outras oito seguem `full` (compatível) e a troca aguarda decisão do Kelven.
- [x] MCP-18 (código) — idempotency_key por equipe, conta e operação em seis comandos (criar demanda, criar com subdemandas, solicitação, comentário, tempo, subtarefa), com efeito e registro na mesma transação, conflito para conteúdo diferente e retenção de 7 dias; origem AEIOU também nas criações compostas. Banco local isolado: 61 conferências, 0 falhas. Evidências em docs/mcp/MCP-18-escritas-sem-duplicidade.md.
- [x] MCP-18 (banco) — instalada em 29/12/2026 (drizzle/migrations/0164_mcp18_idempotent_writes.sql, idêntica a docs/mcp/sql/MCP-18-*.sql). Conferida em operação desfeita: repetição devolve o mesmo ID com uma linha só, conteúdo diferente dá conflito, conta de outra equipe e visitante são recusados; nada ficou gravado.
- [x] MCP-18 sem chave — confirmado pelo Kelven em 29/12/2026: gravar e avisar.
- [ ] MCP-18 no servidor publicado — concorrência real (duas chamadas simultâneas) e repetição pelo Marketing OS com OAuth de teste, após publicação autorizada; no banco do SoMA+ só a repetição em sequência foi conferida. create_demand com chave segue na trava até a MCP-09.
- [ ] MCP-18 próxima leva — create_note, create_template, create_recurring_demand, create_project, create_board e confirm_attachment_upload ainda duplicam se repetidos.
- [ ] Origem AEIOU em solicitações — demand_requests não tem a coluna; a demanda criada pela aprovação fica sem origem.
- [x] MCP-19 (código) — validação do token explícita e mais estrita na camada HTTP, conferência de identidade em todas as ferramentas, cliente de dados só com token verificado. Ambiente isolado: 29 testes (credencial adequada 200, inválida/expirada 401, escopo insuficiente 403 com configuração de teste). Evidências em docs/mcp/MCP-19-identidade-e-limites-do-token.md.
- [x] MCP-19 conferências com token real (29/12/2026) — conta de teste, fluxo de autorização completo, servidor publicado e código atual: 23 conferências, 0 falhas; token traz role authenticated, client_id e escopos de identidade. Roteiros locais repetidos: paginação 103/0, idempotência 61/0. Falta: token real expirado, tela de consentimento no site publicado, lista de clientes na função publicada, homologação por jornada. O servidor publicado já estava na revisão 407f7bdd.
- [ ] MCP-19 configuração externa (responsável técnico a definir) — destinatário próprio do MCP e escopo próprio do MCP dependem do emissor; lista de clientes permitidos (SOMA_MCP_ALLOWED_CLIENTS) desligada, falta alguém informar os IDs.
- [ ] MCP-31 em diante — só quando o Kelven enviar cada issue; não avançar sozinho.

