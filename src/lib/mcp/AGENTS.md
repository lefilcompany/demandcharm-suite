# src/lib/mcp

- Rotas do MCP ainda não validadas ficam em `RESTRICTED_TOOLS` (`_shared/restrictions.ts`) e respondem `UNSUPPORTED` sem tocar no banco; a entrada sai na issue que corrige a rota — assim o catálogo e os contratos não mudam enquanto um fluxo crítico está suspenso.
- A suíte da revisão (`e2e/mcp/testes-mcp-soma.mjs`) roda contra o código gerado com a trava liberada na montagem; nunca enfraquecer as asserções para um caso passar.
