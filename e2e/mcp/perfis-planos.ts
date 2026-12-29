/**
 * MCP-21 — perfis, ingresso e limites do plano, contra um banco local e isolado.
 *
 * O banco local tem a estrutura das tabelas, as funções do aplicativo copiadas sem alteração e as mesmas
 * regras de acesso por linha. Os handlers das fontes rodam como no servidor (trava, identidade, permissão
 * e contrato), com a sessão de contas fictícias. Nada aqui toca o banco do SoMA+.
 *
 *   nix shell nixpkgs#postgresql_16 nixpkgs#postgrest -c bash e2e/mcp/paginacao-ambiente.sh start \
 *     e2e/mcp/fixtures/perfis-esquema.sql e2e/mcp/fixtures/perfis-apoio.sql
 *   MCP17_URL=http://127.0.0.1:55480 MCP17_PG=postgresql://postgres@127.0.0.1:55432/mcp17 bun e2e/mcp/perfis-planos.ts [saida.txt]
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const API = process.env.MCP17_URL!, PG = process.env.MCP17_PG!;
if (!/^http:\/\/127\.0\.0\.1:/.test(API ?? "") || !/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Este teste só roda contra o ambiente local (127.0.0.1).");
process.env.SUPABASE_URL = "http://mcp21.local";
process.env.SUPABASE_PUBLISHABLE_KEY = "chave-local";
const realFetch = globalThis.fetch;
const requested: string[] = [];
globalThis.fetch = ((input: any, init?: any) => {
  const url = String(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!url.startsWith("http://mcp21.local/rest/v1")) throw new Error(`chamada fora do ambiente local: ${url.slice(0, 60)}`);
  requested.push(url);
  return realFetch(url.replace("http://mcp21.local/rest/v1", API), init);
}) as typeof fetch;
const logged: string[] = [];
for (const m of ["log", "info", "warn", "error"] as const) { const o = console[m].bind(console); console[m] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); if (m === "log") o(...a); }; }

const { default: mcp } = await import("../../src/lib/mcp/index");
const tools = new Map((mcp as any).tools.map((t: any) => [t.name, t]));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A_ADMIN = U(1), A_MOD = U(2), A_EXEC = U(3), A_REQ = U(4), B_ADMIN = U(5), OUTSIDER = U(6), JOINER = U(7), JOINER2 = U(8), F_OTHER = U(9);
const TEAM = { A: U(101), B: U(102), C: U(103), D: U(104), E: U(105), F: U(106) };
const PLAN = { starter: U(201), pro: U(202), mini: U(203) };
const CODE = { A: "CODIGO-FICTICIO-A-01", F: "CODIGO-FICTICIO-F-06" };
const FILLER = 450;
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const jwt = (sub: string) => {
  const body = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify({ role: "authenticated", sub, exp: Math.floor(Date.now() / 1000) + 3600 }))}`;
  return `${body}.${createHmac("sha256", "segredo-local-de-teste-com-mais-de-32-caracteres").update(body).digest("base64url")}`;
};
const ctxOf = (id: string) => ({ isAuthenticated: () => true, getUserId: () => id, getToken: () => jwt(id), getClientId: () => "cliente-de-teste", getClaims: () => ({ role: "authenticated", sub: id }) });
const call = async (user: string, name: string, input: Record<string, unknown>) => {
  try { return await (tools.get(name) as any).handler(input, ctxOf(user)); }
  catch (e: any) { return { isError: true, structuredContent: { domain_code: "EXCECAO", detail: String(e?.message ?? e) } }; }
};
const direct = (user: string) => createClient("http://mcp21.local", "chave-local", { global: { headers: { Authorization: `Bearer ${jwt(user)}` } }, auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", ["-q", "-At", "-v", "ON_ERROR_STOP=1", PG, "-c", q], { encoding: "utf8", maxBuffer: 64e6, env: { PATH: process.env.PATH!, PGSSLMODE: "disable" } }).trim();
const n = (q: string) => Number(sql(`select count(*) from ${q}`));

let failed = 0;
const out: string[] = [];
const section = (t: string) => out.push("", `## ${t}`);
const check = (label: string, pass: boolean, detail = "") => { if (!pass) failed++; out.push(`${pass ? "ok  " : "FAIL"} | ${label}${detail ? " | " + detail : ""}`); };
const sc = (r: any) => r?.structuredContent ?? {};
const code = (r: any) => (r?.isError ? sc(r).domain_code : "OK");
const text = (r: any) => JSON.stringify(r);

sql(`
set session_replication_role = replica;
truncate subscriptions, team_members, teams, plans, profiles, user_roles cascade;
insert into profiles (id, full_name, email, phone, whatsapp_phone, job_title)
  select u, 'Pessoa fictícia ' || row_number() over (), 'pessoa' || row_number() over () || '@exemplo.invalid', '+00 00 90000-0000', '+00 00 90000-0001', 'Cargo fictício'
  from unnest(array['${A_ADMIN}','${A_MOD}','${A_EXEC}','${A_REQ}','${B_ADMIN}','${OUTSIDER}','${JOINER}','${JOINER2}','${F_OTHER}']::uuid[]) u;
insert into profiles (id, full_name, email, phone)
  select ('00000000-0000-4000-8000-' || lpad((1000 + g)::text, 12, '0'))::uuid, 'Integrante fictício ' || g, 'integrante' || g || '@exemplo.invalid', '+00 00 90000-0000' from generate_series(1, ${FILLER}) g;
insert into plans (id, name, slug, max_boards, max_members, max_demands_per_month, max_services, max_notes, price_cents_monthly, is_active) values
  ('${PLAN.starter}', 'Starter fictício', 'starter', 1, 3, 30, 5, 0, 0, true),
  ('${PLAN.pro}', 'Pro fictício', 'pro', 20, -1, 500, 50, 100, 19900, true),
  ('${PLAN.mini}', 'Mini fictício', 'mini', 1, 2, 10, 1, 0, 990, true);
insert into teams (id, name, access_code, created_by) values
  ('${TEAM.A}', 'MCP TESTE A', '${CODE.A}', '${A_ADMIN}'), ('${TEAM.B}', 'MCP TESTE B', 'CODIGO-FICTICIO-B-02', '${B_ADMIN}'),
  ('${TEAM.C}', 'MCP TESTE C', 'CODIGO-FICTICIO-C-03', '${B_ADMIN}'), ('${TEAM.D}', 'MCP TESTE D', 'CODIGO-FICTICIO-D-04', '${B_ADMIN}'),
  ('${TEAM.E}', 'MCP TESTE E', 'CODIGO-FICTICIO-E-05', '${B_ADMIN}'), ('${TEAM.F}', 'MCP TESTE F', '${CODE.F}', '${B_ADMIN}');
insert into team_members (team_id, user_id, role, joined_at) values
  ('${TEAM.A}','${A_ADMIN}','admin','2026-01-01T10:00:00Z'), ('${TEAM.A}','${A_MOD}','moderator','2026-01-02T10:00:00Z'),
  ('${TEAM.A}','${A_EXEC}','executor','2026-01-03T10:00:00Z'), ('${TEAM.A}','${A_REQ}','requester','2026-01-03T10:00:00Z'),
  ('${TEAM.B}','${B_ADMIN}','admin','2026-01-01T10:00:00Z'), ('${TEAM.C}','${B_ADMIN}','admin','2026-01-01T10:00:00Z'),
  ('${TEAM.D}','${B_ADMIN}','admin','2026-01-01T10:00:00Z'), ('${TEAM.E}','${B_ADMIN}','admin','2026-01-01T10:00:00Z'),
  ('${TEAM.F}','${B_ADMIN}','admin','2026-01-01T10:00:00Z'), ('${TEAM.F}','${F_OTHER}','executor','2026-01-02T10:00:00Z');
-- integrantes em blocos com a mesma data de entrada (empates): só o ID desempata
insert into team_members (team_id, user_id, role, joined_at)
  select '${TEAM.A}', ('00000000-0000-4000-8000-' || lpad((1000 + g)::text, 12, '0'))::uuid, (array['executor','requester'])[1 + g % 2]::team_role, timestamptz '2026-02-01T10:00:00Z' + (g / 60) * interval '1 day' from generate_series(1, ${FILLER}) g;
insert into subscriptions (team_id, plan_id, status, trial_ends_at, stripe_subscription_id, stripe_customer_id, current_period_end) values
  ('${TEAM.A}', '${PLAN.pro}', 'active', null, 'sub_ficticio_a', 'cus_ficticio_a', now() + interval '20 days'),
  ('${TEAM.B}', '${PLAN.pro}', 'trialing', now() - interval '5 days', null, 'cus_ficticio_b', now() - interval '5 days'),
  ('${TEAM.D}', '${PLAN.pro}', 'canceled', null, 'sub_ficticio_d', 'cus_ficticio_d', now() - interval '40 days'),
  ('${TEAM.E}', '${PLAN.mini}', 'trialing', now() + interval '2 days', null, null, now() + interval '2 days'),
  ('${TEAM.F}', '${PLAN.mini}', 'active', null, 'sub_ficticio_f', 'cus_ficticio_f', now() + interval '20 days');
`);

// ───────────────────────────────────────────────────────────────── 1. plano
section("1. Plano: assinatura em vigor, histórico e equipe sem assinatura");
{
  const enforced = (team: string) => sql(`select coalesce((get_team_active_plan('${team}')).slug, '-') || '|' || coalesce((get_team_active_plan('${team}')).max_members::text, '-')`);
  const cases: Array<[string, string, string, string, boolean, string, boolean]> = [
    // equipe, conta, rótulo, state, in_force, limits_source, tem registro de assinatura
    [TEAM.A, A_ADMIN, "assinatura ativa", "active", true, "subscription", true],
    [TEAM.E, B_ADMIN, "período de teste em vigor", "trial", true, "subscription", true],
    [TEAM.B, B_ADMIN, "histórico: teste vencido", "trial_expired", false, "default_plan", true],
    [TEAM.D, B_ADMIN, "histórico: assinatura cancelada", "inactive", false, "default_plan", true],
    [TEAM.C, B_ADMIN, "equipe sem assinatura", "no_subscription", false, "default_plan", false],
  ];
  const shapes = new Set<string>();
  for (const [team, user, label, state, inForce, source, hasSub] of cases) {
    const r = await call(user, "get_plan_limits", { team_id: team }); const s = sc(r);
    const db = enforced(team);
    shapes.add(`${s.state}|${s.in_force}|${s.subscription === null}`);
    check(`${label}: state ${state}, em vigor ${inForce}, origem dos limites ${source}`,
      code(r) === "OK" && s.state === state && s.in_force === inForce && s.limits_source === source && (s.subscription !== null) === hasSub,
      `${code(r)} · state ${s.state} · in_force ${s.in_force} · origem ${s.limits_source} · assinatura ${s.subscription ? s.subscription.status : "nenhuma"}`);
    check(`${label}: os limites devolvidos são os que o banco aplica (get_team_active_plan)`,
      `${s.limits?.plan_slug}|${s.limits?.max_members}` === db && s.limits?.max_team_members === s.limits?.max_members, `MCP ${s.limits?.plan_slug}|${s.limits?.max_members} · banco ${db}`);
    check(`${label}: nenhum identificador de cobrança nem preço na resposta`, !/sub_ficticio|cus_ficticio|stripe|price_cents/.test(text(r)));
  }
  check("os cinco retornos são distintos entre si (situação, vigência, presença do registro)", shapes.size === 5, [...shapes].join("  "));
  const hist = sc(await call(B_ADMIN, "get_plan_limits", { team_id: TEAM.D }));
  check("histórico traz o plano anterior no registro e os limites do plano padrão em vigor", hist.subscription?.plans?.plan_slug === "pro" && hist.limits?.plan_slug === "starter", `anterior ${hist.subscription?.plans?.plan_slug} · em vigor ${hist.limits?.plan_slug}`);
  const act = sc(await call(A_REQ, "get_plan_limits", { team_id: TEAM.A }));
  check("solicitante da equipe lê o mesmo plano que o administrador; ilimitado sai como -1", act.state === "active" && act.limits?.max_members === -1 && act.subscription?.plans?.max_team_members === -1);
  const other = await call(B_ADMIN, "get_plan_limits", { team_id: TEAM.A });
  const none = await call(B_ADMIN, "get_plan_limits", { team_id: U(999) });
  const outsider = await call(OUTSIDER, "get_plan_limits", { team_id: TEAM.A });
  check("conta de outra equipe, conta sem equipe e equipe inexistente recebem a mesma recusa",
    code(other) === "NOT_FOUND" && code(none) === "NOT_FOUND" && code(outsider) === "NOT_FOUND" && sc(other).detail === sc(none).detail && sc(other).detail === sc(outsider).detail, `${code(other)}/${code(outsider)}/${code(none)}`);
  sql(`update plans set is_active = false where slug = 'starter'`);
  const noDefault = sc(await call(B_ADMIN, "get_plan_limits", { team_id: TEAM.C }));
  check("sem plano padrão ativo e sem assinatura: limites nulos, origem \"none\" (o banco não aplica limite)", noDefault.state === "no_subscription" && noDefault.limits === null && noDefault.limits_source === "none", `limits ${JSON.stringify(noDefault.limits)} · ${noDefault.limits_source}`);
  sql(`update plans set is_active = true where slug = 'starter'`);
}

// ───────────────────────────────────────────────────────────────── 2. ingresso
section("2. Ingresso por código: vínculo único e papel efetivo");
{
  const rows = (team: string, user: string) => n(`team_members where team_id='${team}' and user_id='${user}'`);
  const roleOf = (team: string, user: string) => sql(`select role from team_members where team_id='${team}' and user_id='${user}'`);
  const first = await call(JOINER, "join_team_with_code", { access_code: `  ${CODE.A.toLowerCase()} ` });
  check("primeiro ingresso (código em minúsculas e com espaços): vínculo criado, papel informado é o do banco",
    code(first) === "OK" && sc(first).effect === "confirmed" && sc(first).already_member === false && sc(first).team_id === TEAM.A && sc(first).result === TEAM.A && sc(first).role === roleOf(TEAM.A, JOINER) && rows(TEAM.A, JOINER) === 1,
    `${code(first)} · effect ${sc(first).effect} · papel ${sc(first).role} · linhas ${rows(TEAM.A, JOINER)}`);
  const again = await call(JOINER, "join_team_with_code", { access_code: CODE.A });
  check("ingressar de novo: nenhum vínculo a mais, resposta de sucesso dizendo que já participava",
    code(again) === "OK" && sc(again).effect === "already_applied" && sc(again).already_member === true && sc(again).team_id === TEAM.A && sc(again).role === "requester" && rows(TEAM.A, JOINER) === 1 && sc(again).joined_at === sc(first).joined_at,
    `${code(again)} · effect ${sc(again).effect} · papel ${sc(again).role} · linhas ${rows(TEAM.A, JOINER)}`);
  sql(`update team_members set role = 'executor' where team_id='${TEAM.A}' and user_id='${JOINER}'`);
  const promoted = await call(JOINER, "join_team_with_code", { access_code: CODE.A });
  check("depois de promovida, a repetição informa o papel efetivo (executor) e não rebaixa", sc(promoted).effect === "already_applied" && sc(promoted).role === "executor" && roleOf(TEAM.A, JOINER) === "executor", `papel ${sc(promoted).role}`);
  const owner = await call(A_ADMIN, "join_team_with_code", { access_code: CODE.A });
  check("dono da equipe usando o próprio código: nada muda, papel efetivo admin", sc(owner).effect === "already_applied" && sc(owner).role === "admin" && roleOf(TEAM.A, A_ADMIN) === "admin" && rows(TEAM.A, A_ADMIN) === 1);
  const burst = await Promise.all(Array.from({ length: 8 }, () => call(JOINER2, "join_team_with_code", { access_code: CODE.A })));
  const fresh = burst.filter((r) => sc(r).effect === "confirmed").length;
  check("8 ingressos simultâneos da mesma conta: um vínculo, uma só resposta \"criado agora\", as demais \"já participava\"",
    burst.every((r) => code(r) === "OK" && sc(r).team_id === TEAM.A && sc(r).role === "requester") && fresh === 1 && rows(TEAM.A, JOINER2) === 1, `OK ${burst.filter((r) => code(r) === "OK").length}/8 · criado agora ${fresh} · linhas ${rows(TEAM.A, JOINER2)}`);
  const before = n("team_members");
  const bad = await call(OUTSIDER, "join_team_with_code", { access_code: "CODIGO-QUE-NAO-EXISTE" });
  check("código inválido: recusa sem vínculo e sem repetir o código", code(bad) === "NOT_FOUND" && sc(bad).retryable === false && n("team_members") === before && !text(bad).includes("CODIGO-QUE-NAO-EXISTE"), `${code(bad)} · ${sc(bad).detail}`);
  const full = await call(OUTSIDER, "join_team_with_code", { access_code: CODE.F });
  check("equipe no limite de integrantes do plano: PLAN_LIMIT, nenhum vínculo", code(full) === "PLAN_LIMIT" && n("team_members") === before && rows(TEAM.F, OUTSIDER) === 0, `${code(full)} · ${sc(full).detail}`);
  const appAgain = await direct(JOINER).rpc("join_team_with_code", { p_code: CODE.A });
  check("pelo caminho do aplicativo a repetição é recusada pelo banco (vínculo único) — o MCP traduz essa recusa", appAgain.error?.code === "23505" && rows(TEAM.A, JOINER) === 1, `banco: ${appAgain.error?.code}`);
  const all = [first, again, promoted, owner, ...burst, bad, full].map(text).join("\n");
  check("nenhuma resposta traz código de ingresso", !all.includes(CODE.A) && !all.includes(CODE.F) && !all.includes(CODE.A.toLowerCase()) && !/access_code/.test(all));
  check("nenhum registro do servidor traz código de ingresso", !logged.some((l) => l.toUpperCase().includes(CODE.A) || l.toUpperCase().includes(CODE.F) || l.includes("CODIGO-QUE-NAO-EXISTE")), `${logged.length} linha(s) registradas`);
  const withCode = requested.filter((u) => decodeURIComponent(u).toUpperCase().includes("CODIGO-FICTICIO"));
  check("o código só aparece em endereço de consulta na repetição (leitura da própria equipe, só o ID)", withCode.every((u) => /\/teams\?select=id&access_code=eq\./.test(u)), `${withCode.length} consulta(s)`);
}

// ───────────────────────────────────────────────────────────────── 3. perfil
section("3. Edição de perfil: só a conta conectada, retorno limitado");
{
  const others = () => sql(`select md5(string_agg(p::text, '|' order by id)) from profiles p where id <> '${A_EXEC}'`);
  const mine = () => sql(`select full_name || '|' || coalesce(job_title,'') || '|' || coalesce(avatar_url,'') || '|' || coalesce(email,'') || '|' || updated_at from profiles where id = '${A_EXEC}'`);
  const snapshot = others(); const m0 = mine();
  const upd = await call(A_EXEC, "update_profile", { full_name: "Nome fictício editado", job_title: "Função fictícia" });
  const keys = Object.keys(sc(upd).profile ?? {}).sort().join(",");
  check("edição grava na própria conta e confirma o efeito", code(upd) === "OK" && sc(upd).effect === "confirmed" && sc(upd).profile?.id === A_EXEC && mine().startsWith("Nome fictício editado|Função fictícia|") && mine() !== m0, `${code(upd)} · effect ${sc(upd).effect}`);
  check("nenhum outro perfil mudou", others() === snapshot);
  check("retorno limitado aos campos editáveis", keys === "avatar_url,full_name,id,job_title,updated_at" && !/@exemplo\.invalid|90000-000|whatsapp|needs_password_reset|trial_ends_at/.test(text(upd)), keys);
  const m1 = mine();
  const same = await call(A_EXEC, "update_profile", { full_name: "Nome fictício editado" });
  check("repetir a mesma edição não grava de novo", sc(same).effect === "already_applied" && mine() === m1, `effect ${sc(same).effect}`);
  const forged = await call(A_EXEC, "update_profile", { full_name: "Tentativa em outra conta", id: A_ADMIN, user_id: A_ADMIN } as any);
  const strict = z.object((tools.get("update_profile") as any).inputSchema).strict();
  check("argumento com ID de outra pessoa não é aceito pelo esquema; chamado direto, o handler ignora e altera só a própria conta",
    !strict.safeParse({ full_name: "x", user_id: A_ADMIN }).success && !strict.safeParse({ full_name: "x", id: A_ADMIN }).success && sc(forged).profile?.id === A_EXEC && others() === snapshot);
  check("endereço de avatar que não é https e edição vazia são recusados", !strict.safeParse({ avatar_url: "http://exemplo.invalid/a.png" }).success && !strict.safeParse({ avatar_url: "javascript:alert(1)" }).success && strict.safeParse({ avatar_url: "https://exemplo.invalid/a.png" }).success && code(await call(A_EXEC, "update_profile", {})) === "VALIDATION");
  const app = await direct(A_EXEC).from("profiles").update({ full_name: "Pelo aplicativo" }).eq("id", A_ADMIN).select("id");
  check("efeito permitido pelo banco: a mesma conta, pelo caminho do aplicativo, não altera o perfil de outra pessoa", !app.error && (app.data ?? []).length === 0 && others() === snapshot, `linhas afetadas ${(app.data ?? []).length}`);
  const who = await call(A_EXEC, "whoami", {});
  check("a edição aparece na leitura da própria conta", sc(who).profile?.full_name === "Tentativa em outra conta");
}

// ───────────────────────────────────────────────────────────────── 4. membros
section("4. Integrantes: projeção por papel e percurso completo");
{
  const truth = sql(`select id from team_members where team_id='${TEAM.A}' order by joined_at asc, id asc`).split("\n");
  const walk = async (user: string, args: Record<string, unknown>, limit?: number) => {
    const ids: string[] = []; const rows: any[] = []; let cursor: string | undefined; let pages = 0; let last: any = null;
    for (;;) {
      const r = await call(user, "list_team_members", { team_id: TEAM.A, ...args, ...(limit ? { limit } : {}), ...(cursor ? { cursor } : {}) });
      if (code(r) !== "OK") return { ids, rows, pages, error: code(r), last: sc(r) };
      last = sc(r); pages++; rows.push(...last.members); ids.push(...last.members.map((m: any) => m.id));
      if (!last.has_more) break; cursor = last.next_cursor; if (pages > 100) break;
    }
    return { ids, rows, pages, error: null as string | null, last };
  };
  const same = (ids: string[]) => ids.length === truth.length && ids.every((id, i) => id === truth[i]);
  const ROLES: Array<[string, string, string, boolean]> = [["administrador", A_ADMIN, "admin", true], ["moderador", A_MOD, "moderator", true], ["executor", A_EXEC, "executor", false], ["solicitante", A_REQ, "requester", false]];
  for (const [label, user, role, allowed] of ROLES) {
    const plain = await walk(user, {}, 100);
    check(`${label} | sem pedir e-mail: percorre os ${truth.length} integrantes na ordem do banco, sem perda nem repetição, sem e-mail`,
      !plain.error && same(plain.ids) && new Set(plain.ids).size === truth.length && plain.last.emails === "hidden" && plain.last.viewer_role === role && !/@exemplo\.invalid/.test(JSON.stringify(plain.rows)),
      `${plain.ids.length}/${truth.length} em ${plain.pages} página(s) · emails ${plain.last?.emails}`);
    const asked = await walk(user, { include_email: true }, 100);
    const withMail = asked.rows.filter((m) => typeof m.profiles?.email === "string").length;
    check(`${label} | pedindo e-mail: ${allowed ? "todos os integrantes vêm com e-mail" : "nenhum e-mail sai, com aviso do motivo"}; percurso completo`,
      !asked.error && same(asked.ids) && asked.last.emails === (allowed ? "included" : "not_allowed_for_role") && withMail === (allowed ? truth.length : 0)
        && (allowed || (!/@exemplo\.invalid/.test(JSON.stringify(asked.rows)) && !asked.rows.some((m) => "email" in (m.profiles ?? {})) && asked.last.warnings.length === 1)),
      `${asked.ids.length}/${truth.length} · emails ${asked.last?.emails} · linhas com e-mail ${withMail}`);
    check(`${label} | nenhuma linha traz telefone, WhatsApp ou outro dado da conta`, !/90000-000|whatsapp|phone|trial_ends_at|needs_password_reset/.test(JSON.stringify([...plain.rows, ...asked.rows])));
  }
  const def = await walk(A_ADMIN, {});
  check("tamanho de página padrão (200) também percorre tudo", same(def.ids) && def.pages === Math.ceil(truth.length / 200), `${def.pages} página(s)`);
  const one = await walk(A_REQ, {}, 37);
  check("página de 37 (não divide o total nem os blocos de empate) percorre tudo", same(one.ids), `${one.pages} página(s)`);
  const total = sc(await call(A_REQ, "list_team_members", { team_id: TEAM.A, limit: 10, include_total: true }));
  check("total só quando pedido e igual ao do banco", total.total_count === truth.length && sc(await call(A_REQ, "list_team_members", { team_id: TEAM.A, limit: 10 })).total_count === undefined);
  const pageAdmin = sc(await call(A_ADMIN, "list_team_members", { team_id: TEAM.A, limit: 10, include_email: true }));
  const reuse1 = await call(A_ADMIN, "list_team_members", { team_id: TEAM.A, limit: 10, cursor: pageAdmin.next_cursor });
  const reuse2 = await call(A_REQ, "list_team_members", { team_id: TEAM.A, limit: 10, include_email: true, cursor: pageAdmin.next_cursor });
  check("cursor de uma página com e-mail não continua sem o pedido nem serve para outra conta", code(reuse1) === "VALIDATION" && code(reuse2) === "VALIDATION", `${code(reuse1)}/${code(reuse2)}`);
  const otherTeam = await call(B_ADMIN, "list_team_members", { team_id: TEAM.A, include_email: true });
  const outsider = await call(OUTSIDER, "list_team_members", { team_id: TEAM.A });
  const missing = await call(A_ADMIN, "list_team_members", { team_id: U(999) });
  check("administrador de outra equipe, conta sem equipe e equipe inexistente: mesma recusa, nenhuma linha",
    [otherTeam, outsider, missing].every((r) => code(r) === "NOT_FOUND" && sc(r).members === undefined) && sc(otherTeam).detail === sc(missing).detail, `${code(otherTeam)}/${code(outsider)}/${code(missing)}`);
  const app = await direct(A_REQ).from("team_members").select("id, profiles(email)").eq("team_id", TEAM.A).limit(5);
  check("efeito permitido pelo banco: pelo caminho do aplicativo o solicitante lê e-mail de colegas — a restrição por papel é do MCP",
    !app.error && (app.data ?? []).some((m: any) => typeof m.profiles?.email === "string"), "registrado como diferença entre MCP e banco");
  const appOther = await direct(B_ADMIN).from("team_members").select("id").eq("team_id", TEAM.A);
  check("efeito permitido pelo banco: outra equipe não lê integrante nenhum", !appOther.error && (appOther.data ?? []).length === 0);
}

out.unshift(`MCP-21 — perfis, ingresso e plano no banco local isolado · ${new Date().toISOString()}`, `conferências: ${out.filter((l) => /^(ok  |FAIL) /.test(l)).length} · falhas: ${failed}`);
const report = out.join("\n") + "\n";
if (process.argv[2]) writeFileSync(process.argv[2], report);
console.log(report);
process.exit(failed ? 1 : 0);
