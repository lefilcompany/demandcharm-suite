# MCP-01 — Referência fixada, testes isolados e trava dos fluxos P0

Executada em 28/12/2026. Origem: revisão técnica do MCP do SoMA de 28/12/2026.

## 1. Referência

| Item | Valor |
|---|---|
| Revisão de referência | `1c864ae2` (28/12/2026 11:12 UTC) |
| Commit do projeto no início da issue | `1c864ae2` — idêntico à referência, sem diferenças |
| SDK | `@lovable.dev/mcp-js` 0.22.2 |
| Servidor | `soma-mcp` 2.0.0, autenticação OAuth |

### Catálogo, manifesto e código gerado

| Comparação | Antes da issue | Depois da issue |
|---|---|---|
| Ferramentas nas fontes (`src/lib/mcp`) | 101 | 101 |
| Ferramentas no manifesto | 101 | 101 |
| Ferramentas no código gerado | 101 | 101 |
| Nomes só em um dos três | nenhum | nenhum |
| Manifesto (`.lovable/mcp/manifest.json`) | — | regenerado pelo processo oficial, **sem nenhuma diferença** |
| Código gerado (`supabase/functions/mcp/index.ts`) | — | regenerado pelo plugin: 40 linhas a mais (a trava) e `.map(withRestriction)` no registro |

Nomes, descrições, esquemas de entrada e anotações não mudaram.

## 2. Suíte da revisão (três controles e E01 a E10)

Arquivo da revisão guardado em `e2e/mcp/testes-mcp-soma.mjs`. Usa dependências simuladas:
não precisa de banco, token nem rede.

```bash
node --test e2e/mcp/testes-mcp-soma.mjs
```

**Adaptação da montagem (única):** a montagem define `SOMA_MCP_RELEASED_TOOLS='all'`.
Sem isso, a trava responderia "indisponível" e E01, E02 e E09 passariam pelo motivo errado
(comprovado: o arquivo original, sem adaptação, passa a marcar 6 aprovados e 7 falhas).
As asserções são as originais.

| Caso | Referência `1c864ae2` | Depois da MCP-01 | Issue que corrige |
|---|---|---|---|
| Controle — manifesto e registro com os mesmos nomes | passou | passou | — |
| Controle — lista de demandas propaga falha | passou | passou | — |
| Controle — prazo renegociado usa a função de negócio | passou | passou | — |
| E01 — exclusão sem linha afetada | falhou | falhou | MCP-08 |
| E02 — atualização sem linha | falhou | falhou | MCP-10 |
| E03 — falha ao encerrar timer | falhou | falhou | MCP-32 |
| E04 — produtividade zerada com consultas indisponíveis | falhou | falhou | MCP-41 |
| E05 — histórico indisponível | falhou | falhou | MCP-06 |
| E06 — falha ao buscar responsáveis | falhou | falhou | MCP-26 |
| E07 — falha no cálculo de capacidade | falhou | falhou | MCP-07 |
| E08 — etapa padrão usa o ID errado | falhou | falhou | MCP-09 |
| E09 — falha no armazenamento ao excluir anexo | falhou | falhou | MCP-13 |
| E10 — escopo ausente sem erro estruturado | falhou | falhou | MCP-07 |

As dez falhas são as esperadas: esta issue não corrige nenhuma, só fixa a linha de base.
O comando termina com erro enquanto elas existirem. Logs: `MCP-01-log-suite-referencia.txt`
(arquivo original na referência) e `MCP-01-log-testes.txt`.

## 3. Trava reversível dos fluxos P0

Fonte: `src/lib/mcp/_shared/restrictions.ts`. A ferramenta continua no catálogo, mas responde
`UNSUPPORTED` ("Usar a interface do SoMA+") **sem tocar no banco**.

| Ferramenta travada | Issue que valida e libera |
|---|---|
| `archive_board` | MCP-03 |
| `create_demand`, `assign_demand` | MCP-09 |
| `update_demand` | MCP-10 |
| `delete_demand` | MCP-08 |
| `respond_to_request` | MCP-11 |
| `create_demand_share_token` | MCP-12 |
| `delete_attachment` | MCP-13 |

Decisões:

- Só as **escritas** P0 foram travadas. As leituras P0 (`list_my_teams`, `get_team`, `list_boards`,
  `list_board_statuses`, `list_board_members`, indicadores e `list_demand_share_tokens`) ficaram
  abertas: travá-las interromperia a descoberta inteira, e a revisão recomenda continuar usando
  `board_summary_stats`. O código de ingresso exposto em `list_my_teams` segue pendente na MCP-02.
- A trava só vale no site publicado **depois de publicar o app**. Até lá o servidor publicado
  continua na revisão `1c864ae2`.

### Como restaurar uma rota

1. **Definitivo:** apagar a linha da ferramenta em `RESTRICTED_TOOLS`, na issue que a corrige, e publicar.
2. **Sem alterar código:** criar o segredo `SOMA_MCP_RELEASED_TOOLS` com os nomes separados por vírgula
   (ex.: `create_demand,update_demand`) ou `all`. Para voltar a travar, apagar o segredo.
   Um nome digitado errado é ignorado e não libera nada.
3. **Desfazer a issue inteira:** reverter o commit da MCP-01. Não há migração de banco.

Verificação da trava:

```bash
bunx vitest run src/lib/mcp            # regra nas fontes (5 testes)
node --test e2e/mcp/restricoes-p0.test.mjs   # código gerado (12 testes)
```

## 4. Ambiente sintético: duas equipes, quadros separados e quatro papéis

O SoMA tem um único banco. Por decisão do responsável, o ambiente foi criado nele com
equipes fictícias e contas de teste temporárias, e removido ao final.

| Equipe fictícia | Quadro | Contas de teste |
|---|---|---|
| MCP TESTE A | MCP TESTE A - Quadro | administrador, moderador, executor, solicitante |
| MCP TESTE B | MCP TESTE B - Quadro | administrador |

Três demandas sintéticas (duas em A, uma em B). Nenhuma pessoa, equipe ou quadro real participou.

Como recriar (cada issue seguinte que precisar):

1. Criar cinco contas de teste temporárias (nunca contas reais).
2. Executar `e2e/mcp/fixtures/seed.sql` com os IDs dessas contas.
3. Criar um quadro em cada equipe pela conta administradora, com `create_board_with_services`
   (na equipe A, informando moderador, executor e solicitante).
4. Inserir as demandas sintéticas necessárias ao teste.
5. Montar o `ambiente.json` fora do repositório e rodar `bun e2e/mcp/papeis.ts <ambiente.json>`.
6. Ao final, executar `e2e/mcp/fixtures/teardown.sql`.

Resultado em 28/12/2026 (`MCP-01-log-testes.txt`): 35 conferências, 0 falhas.

- Cada um dos quatro papéis vê só a equipe A; nenhum lê equipe, quadro ou demanda de B, e vice-versa.
- O solicitante vê só a demanda que ele mesmo abriu; os outros três veem as duas.
- As oito rotas travadas recusam a chamada também para o administrador.
- Linha de base da descoberta, igual à revisão, nos quatro papéis: `list_boards`,
  `list_board_statuses` e `list_board_members` falham; `get_board` e `board_summary_stats` respondem.

Avisos externos: nenhum gatilho das tabelas usadas faz chamada externa; no período não houve
nenhuma chamada de rede originada dos dados de teste. Foram gerados apenas dois avisos internos
para a conta de teste administradora, removidos com o ambiente.

## 5. Pendências (não atendidas nesta issue)

- **Trava no servidor publicado:** depende de publicar o app. Teste ainda necessário: chamar uma
  rota travada pelo servidor publicado e confirmar `UNSUPPORTED`.
- **Papéis da equipe B:** só o administrador foi criado em B; os quatro papéis foram exercitados em A.
- **Testes de escrita reais:** nenhuma escrita foi enviada pelo MCP nesta issue (as rotas P0 estão
  travadas). Ficam para as issues que corrigem cada rota, sempre no ambiente sintético.
