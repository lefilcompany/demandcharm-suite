// Exchanges the one-time code for the user's connection key and stores it encrypted.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { exchangeAppUserOAuthCode } from "../_shared/appUserConnector.ts";
import { saveConnectionKeyForUser } from "../_shared/appUserConnections.ts";
import { errorResponse, GATEWAY_BASE_URL, GITHUB_CONNECTOR_ID, HttpError, json, requireUser } from "../_shared/github/common.ts";

const Body = z.object({ code: z.string().min(1).max(2000) });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const userId = await requireUser(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);

    const { connectionAPIKey, connectorId } = await exchangeAppUserOAuthCode(GATEWAY_BASE_URL, parsed.data.code);
    if (connectorId !== GITHUB_CONNECTOR_ID) throw new HttpError(400, "wrong_connector");
    await saveConnectionKeyForUser(userId, connectorId, connectionAPIKey);
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
});
