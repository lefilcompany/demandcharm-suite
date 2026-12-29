# MCP-19 — Identidade e limites do token

Data: 29/12/2026. Escopo: só esta issue. Nenhuma mudança no banco nem em produção; nada foi publicado.

## 1. Revisão de referência × código atual

| Ponto da revisão | Situação encontrada | O que foi feito |
|---|---|---|
| O registro aceita o destinatário `authenticated` | Confirmado. É o único destinatário que o emissor do projeto grava: vale para o projeto inteiro, não para este servidor | Mantido (não há alternativa no emissor); limites compensatórios abaixo e pendência registrada |
| O cliente encaminha o token ao serviço de dados | Confirmado. Sem token, o cliente de dados era criado mesmo assim e consultava como visitante | `sb` passou a exigir token verificado; o token só vai para a API de dados do próprio projeto |
| Topologia implantada a confirmar | Confirmada pelos endereços públicos (seção 2). O fluxo com credencial real não foi exercitado | Mapa e diagrama abaixo; fluxo **não declarado verificado** |
| Já resolvido antes desta issue | Assinatura, emissor, validade e cliente OAuth já eram conferidos pelo SDK na camada HTTP (401) | Demonstrado em teste (seção 5); configuração tornada explícita e mais estrita |

## 2. Mapa: emissor, recurso e serviço de dados

Conferido em 29/12/2026 pelos documentos públicos do projeto (sem credencial):

| Papel | Quem é | O que foi conferido |
|---|---|---|
| Emissor | Autenticação do projeto (`…/auth/v1`) | Servidor OAuth 2.1 ativo, com registro dinâmico de clientes; chave pública assimétrica ES256; escopos anunciados: `openid`, `profile`, `email`, `phone`, `offline_access` (só identidade) |
| Recurso protegido | Função do MCP (`…/functions/v1/mcp`) | Metadados do recurso apontam o emissor acima; sem credencial responde 401 com o desafio padrão |
| Serviço de dados | API de dados do mesmo projeto (`…/rest/v1`) | Mesmo emissor e mesmo destinatário; aplica as políticas por linha com a conta do token |
| Medição de uso | Plataforma Lovable (feita pelo SDK) | Recebe nome da ferramenta, resultado, duração e o ID da conta; **não** recebe o token nem o e-mail (conferido em teste) |

Segundo a documentação do emissor, o token de acesso OAuth traz `sub`, `role: authenticated`, `aud: authenticated`, `client_id`, `iss`, `exp`, e os escopos controlam só dados de identidade, não o acesso a dados (https://supabase.com/docs/guides/auth/oauth-server/token-security). Isso não foi conferido com um token real deste projeto.

```text
 Marketing OS / cliente MCP
        │ 1. descobre o emissor (401 + metadados do recurso)
        │ 2. autorização com PKCE + tela de consentimento do SoMA+
        ▼
 ┌───────────────────────────┐
 │ Emissor: autenticação do  │  token: iss = emissor, aud = authenticated,
 │ projeto (OAuth 2.1)       │  sub = conta, client_id = aplicativo, exp
 └───────────────────────────┘
        │ 3. Authorization: Bearer <token>
        ▼
 ┌─────────────────────────────────────────────────────────────┐
 │ Recurso: função do MCP                                      │
 │  Camada HTTP (SDK) ─ assinatura (ES256/RS256), emissor,     │──► 401 invalid_token
 │    destinatário, validade, tipo, cliente OAuth, escopos     │──► 403 insufficient_scope
 │  Camada da ferramenta (withIdentity) ─ papel = conta comum, │──► erro de negócio
 │    não anônima, conta em formato válido, cliente permitido  │    PERMISSION_DENIED
 │  Trava / suspensão por rota, contrato de saída              │
 └─────────────────────────────────────────────────────────────┘
        │ 4. o MESMO token, só para a API de dados do projeto
        ▼
 ┌───────────────────────────┐
 │ Serviço de dados          │  confere o token de novo e aplica as
 │ (políticas por linha)     │  políticas por linha da conta
 └───────────────────────────┘
```

Não há troca de token nem credencial de serviço em nenhum ponto: o MCP nunca age com mais privilégio que a pessoa.

## 3. O que cada camada valida

| Item | Camada | Como | Resposta |
|---|---|---|---|
| Assinatura | HTTP | chave pública do emissor; só ES256/RS256 (segredo compartilhado recusado) | 401 |
| Emissor | HTTP | igual ao emissor do projeto | 401 |
| Destinatário | HTTP | `aud` preenchido e igual a `authenticated`; a alternativa pelo campo `resource` foi desligada | 401 |
| Validade | HTTP | `exp` e `nbf`, tolerância de 30 s | 401 |
| Cliente | HTTP | exige `client_id`: sessão copiada do navegador não passa | 401 |
| Escopos | HTTP | `REQUIRED_SCOPES` (hoje vazio — ver seção 6) | 403 |
| Papel no banco | Ferramenta | `role` precisa ser `authenticated`; serviço, visitante ou ausente são recusados | PERMISSION_DENIED |
| Conta anônima | Ferramenta | recusada | PERMISSION_DENIED |
| Cliente permitido | Ferramenta | lista opcional no segredo `SOMA_MCP_ALLOWED_CLIENTS` (desligada) | PERMISSION_DENIED |
| Dono do dado | Dados | políticas por linha, com a conta do token | linha invisível |

## 4. Arquivos

Novos: `src/lib/mcp/_shared/auth.ts` (configuração única da validação, `withIdentity`, lista de clientes), `src/lib/mcp/_shared/env.ts` (leitura do ambiente em Deno e Node), `src/lib/mcp/auth.test.ts`, este documento e `MCP-19-log-autorizacao.txt`.

Alterados: `src/lib/mcp/index.ts` (usa `mcpAuth`; todas as ferramentas passam por `withIdentity`), `_shared/supabase.ts` (`sb` exige token; endereço e chave pública lidos com as alternativas que a função publicada recebe), `_shared/restrictions.ts` (mesma leitura de ambiente), `test-support/fake-backend.ts`, `src/test/setup.ts` (aceita teste sem navegador simulado), seis roteiros em `e2e/mcp/` (sessão simulada com papel e cliente; ambiente simulado com endereço de dados — nenhuma asserção alterada), `src/lib/mcp/AGENTS.md`, `roadmap.md`. Gerados pelo build: a função do MCP e o manifesto.

Diferença do manifesto: só o bloco `auth` (ganhou `require_oauth_client_claim`, `accept_resource_claim: false` e `algorithms`); as 101 ferramentas ficaram idênticas.

## 5. Testes

Ambiente isolado: o servidor é montado como na função publicada (as 101 ferramentas), com um emissor fictício — par de chaves gerado no teste e publicado por uma rede falsa — e uma API de dados falsa. Nenhuma chamada sai para a rede; nenhuma credencial real.

| Verificação | Resultado |
|---|---|
| `bunx vitest run src/lib/mcp/auth.test.ts` | 29 testes, 0 falhas — matriz em `MCP-19-log-autorizacao.txt` |
| Credencial adequada | 200: lista 101 ferramentas; `whoami` age como a conta e repassa o mesmo token só à API de dados |
| 14 credenciais inválidas ou expiradas (+2 nas rotas auxiliares) | 401 em todas, com desafio; nenhuma chamada à API de dados |
| Escopo exigido (configuração de teste) | sem o escopo: 403 `insufficient_scope`; com o escopo: 200; expirado com o escopo: 401 |
| Camada da ferramenta | papel de serviço, visitante, sem papel, anônima, conta sem formato e cliente fora da lista: recusados sem tocar nos dados; as 101 ferramentas passam pela conferência |
| `bunx vitest run` (projeto) | 130 arquivos, 1.070 testes, 0 falhas |
| Suíte da revisão sobre a função gerada | 10 de 13 (E03, E04 e E06 seguem rastreados, como antes) |
| Trava (`restricoes-p0.test.mjs`) | 14 de 14 |
| Typecheck, build, extração do manifesto | OK; 101 ferramentas |
| Servidor publicado, sem credencial | 401 nos 4 casos sondados (revisão anterior a esta issue) |

Não repetidos nesta issue: os roteiros com banco local (`paginacao.ts`, `idempotencia.ts`) e a homologação por jornada.

## 6. Critérios de aceite

| Critério | Resultado |
|---|---|
| Credencial adequada funciona (ambiente isolado) | Atendido |
| Inválida ou expirada recebe 401 na camada HTTP | Atendido no ambiente isolado; no servidor publicado, só os casos sem credencial real |
| Escopo insuficiente recebe 403 na camada HTTP | Atendido **só com a configuração de teste**. Na configuração publicada **não atendido**: o emissor do projeto não concede escopo do MCP, então nenhum escopo é exigido |
| Acesso legítimo pela aplicação permanece funcional | O aplicativo não passa pelo MCP e não foi alterado; testes do projeto e build OK. O acesso legítimo **pelo MCP** com token real não foi exercitado |
| Configuração externa pendente tem responsável técnico a definir e impede declarar o fluxo verificado | Registrado abaixo; **o fluxo não está declarado verificado** |

## 7. Pendências de configuração externa (responsável técnico: a definir)

1. **Destinatário específico.** O emissor grava `aud: authenticated` para o projeto inteiro. Qualquer token OAuth de qualquer aplicativo registrado no projeto é aceito por este servidor, e o mesmo token vale direto na API de dados. Um destinatário próprio do MCP depende do emissor. Enquanto isso, o limite disponível é a lista de clientes (item 3).
2. **Escopos.** O emissor só anuncia escopos de identidade. Para exigir um escopo do MCP (403 real), o emissor precisa concedê-lo; então basta preencher `REQUIRED_SCOPES` e publicar. Teste ainda necessário: token real com e sem o escopo.
3. **Lista de clientes permitidos.** Desligada. Para ligar: definir o segredo `SOMA_MCP_ALLOWED_CLIENTS` com os IDs dos aplicativos (Marketing OS e outros). Teste ainda necessário: cliente registrado fora da lista é recusado no servidor publicado.
4. **Fluxo real.** Feito em 29/12/2026 com conta de teste (seção 9): o token traz `role: authenticated` e `client_id`, e o código atual o aceita. Falta: token real expirado.
5. **Publicação.** Feita em 29/12/2026 às 11:19 UTC, na revisão desta issue.

## 8. Reversão

Código: desfazer o commit e publicar. Parcial: retirar `.map(withIdentity)` de `index.ts` (volta a valer só a camada HTTP) ou voltar `mcpAuth` aos dois campos originais. Sem publicar: a lista de clientes sai apagando o segredo; qualquer rota pode ser suspensa pela MCP-14. Não há migração.

## 9. Conferências feitas depois, a pedido (29/12/2026)

Fluxo real com uma conta de teste temporária, sem equipe nem dados, removida pela plataforma ao fim da rodada: registro dinâmico de um aplicativo de teste, pedido de autorização com PKCE, consentimento, troca do código e uso do token — só leituras. Roteiro: `e2e/mcp/token-real.ts`; resultado em `MCP-19-log-token-real.txt` (**23 conferências, 0 falhas**).

| Conferência | Resultado |
|---|---|
| Configuração do emissor (leitura) | Servidor OAuth ligado, registro dinâmico ligado, tela de consentimento no endereço do site; nenhum problema apontado |
| Conteúdo do token real | `role: authenticated`, `aud: authenticated`, `client_id` igual ao aplicativo registrado, não anônima, ES256, validade de 3.600 s. **O token traz o campo de escopos**: `openid email profile` |
| Servidor publicado com o token real | 200: 101 ferramentas, `whoami` devolve a conta, `list_my_teams` vazio; adulterado 401; sem credencial 401; sessão comum da mesma conta (sem cliente OAuth) 401 |
| Código atual, montado como a função publicada, com emissor e dados reais | Os mesmos seis resultados. A nova conferência de identidade **não** recusa o token real |
| Escopo, com o token real | exigindo `soma:mcp`: 403 `insufficient_scope`; exigindo `openid`: 200 |
| Lista de clientes, com o token real | fora da lista: recusado; na lista: aceito |
| API de dados direta com o mesmo token | aceito (lê o próprio perfil) e as políticas por linha valem (nenhuma equipe visível) — confirma que o destinatário é do projeto inteiro |
| Roteiros com banco local | paginação 103 conferências, 0 falhas; idempotência 61 conferências, 0 falhas |

Ressalvas:

- A tela de consentimento não pôde ser clicada a partir do ambiente de teste: o emissor recusa pedidos de origem não autorizada (proteção correta). O consentimento foi dado pela mesma chamada que a tela faz, com a sessão da conta de teste. A tela em si, no site publicado, não foi exercitada.
- O aplicativo foi publicado em 29/12/2026 às 11:19 UTC na revisão desta issue (`407f7bdd`), antes destas conferências: o "servidor publicado" acima já é o código da MCP-19, inclusive a leitura do ambiente e o cliente de dados na função publicada.
- Ficaram registrados no emissor dois aplicativos de teste chamados "MCP-19 teste de autorizacao (pode remover)". Não tenho como removê-los; não dão acesso a nada sem o consentimento de uma conta.

Ainda não exercitado: token real **expirado** (vale uma hora; só o adulterado e o expirado sintético foram testados), a lista de clientes **na função publicada** (exige definir o segredo), a tela de consentimento no site publicado e a homologação por jornada com as seis contas.

Atualização dos critérios: "credencial adequada funciona" e "inválida recebe 401" passam também com token real, no servidor publicado e no código atual. "Escopo insuficiente recebe 403" passa com token real quando um escopo é exigido; a configuração publicada continua sem exigir escopo (decisão pendente: exigir `openid`, que todo cliente pode pedir, não limita nada; um escopo próprio do MCP depende do emissor).
