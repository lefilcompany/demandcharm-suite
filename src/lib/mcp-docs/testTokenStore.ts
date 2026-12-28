// Remove credentials saved by the retired password-login documentation panel.
// MCP connections must use delegated OAuth, never copied app-session tokens.
export function clearMcpTestSession() {
  if (typeof window === "undefined") return;
  try {
    for (const key of ["mcp-docs.test-token", "mcp-docs.test-email", "mcp-docs.test-expires-at"]) {
      window.sessionStorage.removeItem(key);
    }
  } catch { /* Storage can be unavailable in restricted browsers. */ }
}
