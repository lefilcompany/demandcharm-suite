import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";

// Retired: password-login sessions are not delegated MCP OAuth grants.
// Do not parse credentials, authenticate users, or return session tokens here.
export function handleMcpTestLogin(req: Request): Response {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  return new Response(JSON.stringify({
    error: "oauth_required",
    message: "O login de teste foi descontinuado. Conecte pelo assistente usando OAuth e autorize o acesso no SoMA+.",
  }), { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

if (import.meta.main) Deno.serve(handleMcpTestLogin);
