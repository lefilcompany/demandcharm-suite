// Starts the per-user GitHub authorization. Returns only the consent URL.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { authorizeAppUserOAuth } from "../_shared/appUserConnector.ts";
import { GITHUB_SCOPES } from "../_shared/appUserScopes.ts";
import { errorResponse, GATEWAY_BASE_URL, GITHUB_CONNECTOR_ID, HttpError, json, requireUser } from "../_shared/github/common.ts";

const Body = z.object({ origin: z.string().url().max(200) });

// The provider may only send people back to the app's own addresses.
function allowedOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    const h = u.hostname;
    if (h === "localhost" || h === "127.0.0.1") return true;
    if (u.protocol !== "https:") return false;
    return h === "pla.soma.lefil.com.br" || h.endsWith(".lovable.app") || h.endsWith(".lovableproject.com");
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const userId = await requireUser(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    if (!allowedOrigin(parsed.data.origin)) throw new HttpError(400, "invalid_origin");

    const clientAPIKey = Deno.env.get("GITHUB_APP_USER_CONNECTOR_CLIENT_API_KEY");
    if (!clientAPIKey) throw new HttpError(500, "github_not_configured");

    const { authorizationUrl } = await authorizeAppUserOAuth({
      gatewayBaseUrl: GATEWAY_BASE_URL,
      connectorId: GITHUB_CONNECTOR_ID,
      appUserId: userId,
      clientAPIKey,
      returnUrl: new URL("/oauth/github/return", parsed.data.origin).toString(),
      credentialsConfiguration: { scopes: GITHUB_SCOPES },
    });
    return json({ authorizationUrl });
  } catch (err) {
    return errorResponse(err);
  }
});
