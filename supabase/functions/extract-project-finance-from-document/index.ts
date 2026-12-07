import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.25.76";
import { GatewayError, streamResponse } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const BodySchema = z.object({
  team_id: z.string().uuid(),
  file_name: z.string().max(400),
  text: z.string().max(400_000).nullish(),
  pdf_base64: z.string().max(15_000_000).nullish(),
});

const num = { type: ["number", "null"] };
const str = { type: ["string", "null"] };
const SCHEMA = {
  type: "object", additionalProperties: false, required: ["contract", "costs", "people", "params"],
  properties: {
    contract: {
      type: ["object", "null"], additionalProperties: false,
      required: ["total", "start", "duration", "unit", "description", "installments"],
      properties: {
        total: num, start: str, duration: num, unit: { type: ["string", "null"], enum: ["days", "months", "years", null] }, description: str,
        installments: { type: "array", items: { type: "object", additionalProperties: false, required: ["competence", "amount"], properties: { competence: str, amount: num } } },
      },
    },
    costs: { type: "array", items: { type: "object", additionalProperties: false, required: ["description", "amount", "competence", "category", "supplier"],
      properties: { description: str, amount: num, competence: str, supplier: str,
        category: { type: "string", enum: ["tecnologia", "terceiros", "viagens", "eventos", "materiais", "outros"] } } } },
    people: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "email", "salary", "charges", "benefits", "productive_hours", "valid_from"],
      properties: { name: str, email: str, salary: num, charges: num, benefits: num, productive_hours: num, valid_from: str } } },
    params: { type: ["object", "null"], additionalProperties: false, required: ["tax_rate", "variable_rate", "margin_target"],
      properties: { tax_rate: num, variable_rate: num, margin_target: num } },
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Não autenticado" }, 401);
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const { data: claims, error: ce } = await sb.auth.getClaims(authHeader.replace("Bearer ", ""));
    if (ce || !claims?.claims) return json({ error: "Não autenticado" }, 401);
    const uid = claims.claims.sub as string;

    const parsed = BodySchema.safeParse(await req.json());
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const { team_id, file_name, text, pdf_base64 } = parsed.data;
    if (!text && !pdf_base64) return json({ error: "Arquivo vazio" }, 400);

    const { data: allowed } = await sb.rpc("has_finance_permission", { _user_id: uid, _permission: "finance.manage_settings", _team_id: team_id, _board_id: null });
    if (!allowed) return json({ error: "Sem permissão para importar dados financeiros" }, 403);

    const today = new Date().toISOString().substring(0, 10);
    const prompt = `Você extrai dados financeiros de um projeto de agência a partir de documentos (planilhas, propostas, contratos). Hoje é ${today}.
Arquivo: "${file_name}". Extraia SOMENTE o que estiver escrito; use null quando não houver.
- contract: faturamento do projeto (valor total, data de início AAAA-MM-DD, duração e unidade days/months/years) e as parcelas mensais (competence AAAA-MM-01, amount) se listadas.
- costs: custos diretos do projeto (ferramentas, terceiros, viagens, eventos, materiais...), com competência AAAA-MM-01.
- people: custo de pessoas (nome, e-mail, salário, encargos e benefícios em R$ por mês, horas produtivas mensais, data de início AAAA-MM-DD).
- params: alíquota de imposto, custos variáveis e meta de margem em PERCENTUAL (ex.: 14.5 para 14,5%).
Valores monetários em número decimal (1.234,56 → 1234.56).`;

    const content: any[] = [{ type: "input_text", text: prompt }];
    if (pdf_base64) content.push({ type: "input_file", filename: file_name, file_data: `data:application/pdf;base64,${pdf_base64}` });
    if (text) content.push({ type: "input_text", text: `DOCUMENTO:\n${text}` });

    let raw = "";
    try {
      const stream = await streamResponse({
        model: "openai/gpt-6-astra",
        input: [{ role: "user", content }],
        text: { format: { type: "json_schema", name: "project_finance", schema: SCHEMA, strict: true } },
      } as any);
      for await (const ev of stream as any) {
        if (ev.type === "response.output_text.delta") raw += ev.delta ?? "";
      }
    } catch (e) {
      if (e instanceof GatewayError) {
        console.error("gateway", e.code, e.httpStatus, e.ids);
        const status = e.httpStatus === 429 ? 429 : e.httpStatus === 402 ? 402 : 502;
        return json({ error: status === 429 ? "Muitas solicitações à IA, tente em instantes" : status === 402 ? "Créditos de IA esgotados" : "Falha ao analisar o documento" }, status);
      }
      throw e;
    }
    let out: any = {};
    try { out = JSON.parse(raw); } catch { return json({ error: "Não foi possível ler o documento" }, 502); }

    const { data: members } = await sb.from("team_members").select("user_id").eq("team_id", team_id);
    const ids = (members ?? []).map((m: any) => m.user_id);
    const { data: profiles } = ids.length ? await sb.from("profiles").select("id, full_name").in("id", ids) : { data: [] as any[] };

    return json({ extracted: out, members: profiles ?? [] });
  } catch (e) {
    console.error(e);
    return json({ error: "Erro inesperado" }, 500);
  }
});
