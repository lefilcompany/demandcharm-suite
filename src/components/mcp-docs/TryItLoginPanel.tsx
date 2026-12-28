import { useEffect } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ShieldCheck } from "lucide-react";
import { clearMcpTestSession } from "@/lib/mcp-docs/testTokenStore";

export function TryItLoginPanel() {
  useEffect(() => { clearMcpTestSession(); }, []);

  return (
    <section className="rounded-xl border bg-card p-5 space-y-3" aria-labelledby="mcp-connection-title">
      <div className="flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-primary shrink-0 mt-0.5" />
        <div>
          <h2 id="mcp-connection-title" className="font-semibold text-sm">Conexão segura com o MCP</h2>
          <p className="text-xs text-muted-foreground mt-1">
            O MCP usa OAuth 2.1. O antigo login de teste por email e senha foi retirado:
            ele não autoriza um assistente a usar sua conta, e contas que entram pelo Google podem não ter senha no SoMA+.
          </p>
        </div>
      </div>
      <ol className="list-decimal pl-5 space-y-2 text-sm">
        <li>Inicie a conexão com o SoMA+ em um assistente compatível com MCP e OAuth.</li>
        <li>Entre na tela de autenticação do SoMA+ pelo método habitual e revise a autorização solicitada.</li>
        <li>Após autorizar, volte ao assistente e peça para executar <code>whoami</code> para conferir sua identidade.</li>
      </ol>
      <Alert>
        <ShieldCheck className="h-4 w-4" />
        <AlertDescription className="text-xs">
          Esta página permite consultar ferramentas e preparar parâmetros, não conectar o assistente.
          Não informe senhas nem copie tokens de sessão aqui. A conexão não amplia suas permissões no SoMA+.
        </AlertDescription>
      </Alert>
    </section>
  );
}
