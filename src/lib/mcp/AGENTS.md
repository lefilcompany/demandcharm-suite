# src/lib/mcp

- Rotas do MCP ainda não validadas ficam em `RESTRICTED_TOOLS` (`_shared/restrictions.ts`) e respondem `UNSUPPORTED` sem tocar no banco; a entrada sai na issue que corrige a rota — assim o catálogo e os contratos não mudam enquanto um fluxo crítico está suspenso.
- A suíte da revisão (`e2e/mcp/testes-mcp-soma.mjs`) roda contra o código gerado com a trava liberada na montagem; nunca enfraquecer as asserções para um caso passar.
- Toda exclusão ou atualização de alvo único pede a linha de volta e passa por `_shared/effect.ts` (`affectedRow`/`applyState`/`noEffect`) antes de `okUpdated`/`okDeleted` — com as políticas por linha, gravar em alvo proibido não dá erro, só não afeta linha, e a recusa precisa ser igual para inexistente e invisível.
- `delete_demand` segue a lixeira do produto (marca `archived`; definitiva só com `permanent` e a partir da lixeira) e exige `confirm_title` — a política do banco só permite apagar o que já está na lixeira.
- Gravação que envolve mais de uma tabela (criar demanda com responsáveis, trocar responsável) vai por uma função de banco `SECURITY INVOKER` chamada uma única vez pelo handler — duas chamadas pela API são duas transações e deixam estado parcial quando a segunda falha.
