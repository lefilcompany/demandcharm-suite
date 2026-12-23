import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

const CONNECTOR_ID = "github";

/** Landing page of the GitHub consent popup: finishes the connection, then closes itself. */
export default function GithubReturn() {
  const [message, setMessage] = useState("Concluindo a conexão com o GitHub…");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const notifyOpenerAndClose = (type: "appUserConnectorOAuthComplete" | "appUserConnectorOAuthFailed") => {
      window.opener?.postMessage({ type, connectorId: CONNECTOR_ID }, window.location.origin);
      window.close();
    };
    if (params.get("success") !== "true") {
      setBusy(false);
      setMessage(params.get("error") ?? "A autorização no GitHub não foi concluída.");
      notifyOpenerAndClose("appUserConnectorOAuthFailed");
      return;
    }
    const code = params.get("code");
    if (!code) {
      setBusy(false);
      if (params.get("offline_access_allowed") === "false") {
        const reason =
          "Esta conexão ainda não pode ser usada: um administrador do workspace precisa habilitar o acesso offline no aplicativo do GitHub.";
        setMessage(reason);
        window.opener?.postMessage(
          { type: "appUserConnectorOAuthFailed", connectorId: CONNECTOR_ID, reason },
          window.location.origin,
        );
        return;
      }
      setMessage("O GitHub não devolveu o código de conclusão.");
      notifyOpenerAndClose("appUserConnectorOAuthFailed");
      return;
    }
    // The window that opened this popup is the signed-in one: it finishes the connection.
    // (Inside the Lovable preview this popup has no session of its own.)
    if (window.opener) {
      window.opener.postMessage(
        { type: "appUserConnectorOAuthCode", connectorId: CONNECTOR_ID, code },
        window.location.origin,
      );
      return;
    }
    void supabase.functions
      .invoke("github-oauth-complete", { body: { code } })
      .then(({ error }) => {
        if (error) throw error;
        setBusy(false);
        setMessage("Conta do GitHub conectada. Você já pode fechar esta janela.");
      })
      .catch(() => {
        setBusy(false);
        setMessage("Não foi possível concluir a conexão com o GitHub. Feche esta janela e tente de novo.");
      });
  }, []);

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-background p-6">
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {message}
      </p>
    </main>
  );
}
