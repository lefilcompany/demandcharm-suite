import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { sb } from "../../_shared/supabase";
import { fakeBackend, fakeCtx, ID, USER } from "../../test-support/fake-backend";
import { updateProfileTool } from "../session";
import { EMAIL_ROLES, getPlanLimitsTool, joinTeamWithCodeTool, listTeamMembersTool, subscriptionState } from "./index";

vi.mock("../../_shared/supabase", () => ({ sb: vi.fn() }));

/** MCP-21 — perfis, ingresso e limites do plano. Dados fictícios; nenhum banco real. */
const TEAM = "a0c00021-0000-4000-8000-0000000000a1";
const OTHER = "10000000-0000-4000-8000-000000000099";
const CODE = "MCP-TESTE-NAO-REAL-21";
type Res = { data: unknown; error: unknown; count?: number };
const use = (override: (target: string, single: boolean) => Res | undefined) => {
  const b = fakeBackend(override); vi.mocked(sb).mockReturnValue(b.client); return b.calls;
};
const run = (tool: any, input: Record<string, unknown>) => tool.handler(input, fakeCtx);
const sc = (r: any) => r.structuredContent;
const selects = (calls: Array<[string, ...unknown[]]>, table: string) => calls.filter(([n]) => n === `${table}.select`).map(([, p]) => String(p));
const plan = (slug: string, max_members: number) => ({ id: ID, name: `Plano ${slug}`, slug, max_boards: 1, max_demands_per_month: 30, max_members, max_services: 5, max_notes: 0, price_cents_monthly: 9900 });
const subRow = (status: string, trial_ends_at: string | null = null) => ({
  plan_id: ID, status, current_period_start: "2026-01-01T00:00:00Z", current_period_end: null, trial_ends_at, cancel_at_period_end: false,
  stripe_customer_id: "cus_ficticio", plans: { id: ID, name: "Plano pro", slug: "pro", max_boards: 20, max_demands_per_month: 500, max_team_members: -1, max_services: 50, max_notes: 100 },
});

beforeEach(() => vi.clearAllMocks());

describe("MCP-21 — get_plan_limits", () => {
  it("a situação segue a regra do banco: ativa ou teste não vencido valem; o resto é histórico", () => {
    const now = new Date("2026-12-29T12:00:00Z");
    expect(subscriptionState(null, now)).toBe("no_subscription");
    expect(subscriptionState({ status: "active", trial_ends_at: null }, now)).toBe("active");
    expect(subscriptionState({ status: "trialing", trial_ends_at: null }, now)).toBe("trial");
    expect(subscriptionState({ status: "trialing", trial_ends_at: "2026-12-30T00:00:00Z" }, now)).toBe("trial");
    expect(subscriptionState({ status: "trialing", trial_ends_at: "2026-12-29T12:00:00Z" }, now)).toBe("trial_expired");
    for (const status of ["canceled", "past_due", "inactive"]) expect(subscriptionState({ status, trial_ends_at: null }, now)).toBe("inactive");
  });

  const answer = async (sub: unknown, enforced: unknown) => {
    const calls = use((t, single) => t === "teams" ? { data: { id: TEAM }, error: null } : t === "subscriptions" && single ? { data: sub, error: null }
      : t === "rpc/get_team_active_plan" ? { data: enforced, error: null } : undefined);
    return { r: await run(getPlanLimitsTool, { team_id: TEAM }), calls };
  };

  it("plano ativo, histórico e equipe sem assinatura têm retornos distintos", async () => {
    const active = sc((await answer(subRow("active"), plan("pro", -1))).r);
    const history = sc((await answer(subRow("canceled"), plan("starter", 3))).r);
    const none = sc((await answer(null, plan("starter", 3))).r);
    expect(active).toMatchObject({ state: "active", in_force: true, limits_source: "subscription", limits: { plan_slug: "pro", max_members: -1, max_team_members: -1 } });
    expect(history).toMatchObject({ state: "inactive", in_force: false, limits_source: "default_plan", subscription: { status: "canceled", plans: { plan_slug: "pro" } }, limits: { plan_slug: "starter", max_members: 3 } });
    expect(none).toMatchObject({ state: "no_subscription", in_force: false, limits_source: "default_plan", subscription: null, limits: { plan_slug: "starter" } });
    expect(new Set([active, history, none].map((s) => `${s.state}|${s.subscription === null}`)).size).toBe(3);
  });

  it("lê max_members, mantém o nome antigo e não devolve cobrança nem preço", async () => {
    const { r, calls } = await answer(subRow("active"), plan("pro", -1));
    const projection = selects(calls, "subscriptions")[0];
    expect(projection).toContain("max_team_members:max_members");
    expect(projection).not.toMatch(/stripe|price/);
    expect(sc(r).subscription.plans.max_team_members).toBe(-1);
    expect(sc(r).subscription.plans.max_members).toBe(-1);
    expect(JSON.stringify(r)).not.toMatch(/cus_ficticio|stripe|price_cents/);
  });

  it("função do banco sem plano (nulo ou registro vazio): limites nulos, origem none", async () => {
    for (const empty of [null, { id: null, name: null }]) {
      expect(sc((await answer(null, empty)).r)).toMatchObject({ limits: null, limits_source: "none" });
    }
  });

  it("equipe invisível: recusa antes de qualquer função do banco", async () => {
    const calls = use((t, single) => t === "teams" && single ? { data: null, error: null } : undefined);
    const r = await run(getPlanLimitsTool, { team_id: TEAM });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "NOT_FOUND" });
    expect(calls.some(([n]) => n.startsWith("rpc:") || n === "from:subscriptions")).toBe(false);
  });
});

describe("MCP-21 — join_team_with_code", () => {
  const backend = (join: Res, member: unknown = { role: "requester", joined_at: "2026-12-29T10:00:00Z" }, team: unknown = { id: TEAM }) =>
    use((t, single) => t === "rpc/join_team_with_code" ? join : t === "team_members" && single ? { data: member, error: null } : t === "teams" && single ? { data: team, error: null } : undefined);

  it("usa a assinatura p_code, com o código como o banco compara", async () => {
    const calls = backend({ data: TEAM, error: null });
    const r = await run(joinTeamWithCodeTool, { access_code: `  ${CODE.toLowerCase()} ` });
    expect(calls).toContainEqual(["rpc:join_team_with_code", { p_code: CODE }]);
    expect(sc(r)).toMatchObject({ success: true, effect: "confirmed", already_member: false, team_id: TEAM, result: TEAM, role: "requester" });
  });

  it("ingressar de novo: sucesso sem gravação, com o papel efetivo lido do vínculo", async () => {
    const calls = backend({ data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "team_members_team_id_user_id_key"' } }, { role: "executor", joined_at: "2026-01-01T10:00:00Z" });
    const r = await run(joinTeamWithCodeTool, { access_code: CODE });
    expect(r.isError).not.toBe(true);
    expect(sc(r)).toMatchObject({ success: true, effect: "already_applied", already_member: true, team_id: TEAM, role: "executor" });
    expect(selects(calls, "teams")).toEqual(["id"]); // só o ID; o código nunca é pedido de volta
    expect(calls.filter(([n]) => n === "rpc:join_team_with_code")).toHaveLength(1);
  });

  it("recusa repetida sem vínculo visível não vira sucesso", async () => {
    backend({ data: null, error: { code: "23505", message: "duplicate key" } }, null, null);
    const r = await run(joinTeamWithCodeTool, { access_code: CODE });
    expect(sc(r)).toMatchObject({ success: false });
  });

  it("código inválido e limite do plano são erros de negócio; o código não sai na resposta nem no registro", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    backend({ data: null, error: { code: "P0001", message: "Invalid access code" } });
    const invalid = await run(joinTeamWithCodeTool, { access_code: CODE });
    backend({ data: null, error: { code: "P0001", message: "PLAN_LIMIT_MEMBERS: O plano Mini permite até 2 membro(s) por equipe." } });
    const full = await run(joinTeamWithCodeTool, { access_code: CODE });
    backend({ data: null, error: { code: "XX000", message: `falha inesperada ao tratar ${CODE}` } });
    const odd = await run(joinTeamWithCodeTool, { access_code: CODE });
    expect(sc(invalid)).toMatchObject({ domain_code: "NOT_FOUND", retryable: false });
    expect(sc(full)).toMatchObject({ domain_code: "PLAN_LIMIT" });
    expect(sc(odd).success).toBe(false);
    const everything = JSON.stringify([invalid, full, odd]) + spies.flatMap((s) => s.mock.calls).map((a) => a.map(String).join(" ")).join("\n");
    expect(everything).not.toContain(CODE);
    spies.forEach((s) => s.mockRestore());
  });
});

describe("MCP-21 — update_profile", () => {
  const schema = z.object((updateProfileTool as any).inputSchema).strict();
  const stored = { id: USER, full_name: "Nome antigo", job_title: null, avatar_url: null, updated_at: "2026-12-29T10:00:00Z", email: "pessoa@exemplo.invalid", phone: "+00 00 90000-0000", needs_password_reset: false };

  it("o alvo é sempre a conta conectada e o retorno é limitado", async () => {
    const calls = use((t, single) => t === "profiles" && single ? { data: stored, error: null } : undefined);
    const r = await run(updateProfileTool, { full_name: "Nome novo", user_id: OTHER, id: OTHER });
    const ids = calls.filter(([n, col]) => n === "profiles.eq" && col === "id").map(([, , v]) => v);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids)).toEqual(new Set([USER]));
    expect(calls.find(([n]) => n === "profiles.update")?.[1]).toEqual({ full_name: "Nome novo" });
    for (const p of selects(calls, "profiles")) expect(p).toBe("id, full_name, job_title, avatar_url, updated_at");
    expect(Object.keys(sc(r).profile).sort()).toEqual(["avatar_url", "full_name", "id", "job_title", "updated_at"]);
    expect(JSON.stringify(r)).not.toMatch(/exemplo\.invalid|90000|needs_password_reset/);
  });

  it("o esquema não aceita identificador de pessoa nem avatar fora de https", () => {
    expect(schema.safeParse({ full_name: "Nome", user_id: OTHER }).success).toBe(false);
    expect(schema.safeParse({ full_name: "Nome", id: OTHER }).success).toBe(false);
    expect(schema.safeParse({ avatar_url: "javascript:alert(1)" }).success).toBe(false);
    expect(schema.safeParse({ avatar_url: "http://exemplo.invalid/a.png" }).success).toBe(false);
    expect(schema.safeParse({ avatar_url: "https://exemplo.invalid/a.png" }).success).toBe(true);
  });

  it("mesmo valor não grava de novo; sem linha de volta é recusa", async () => {
    let calls = use((t, single) => t === "profiles" && single ? { data: stored, error: null } : undefined);
    expect(sc(await run(updateProfileTool, { full_name: "Nome antigo" }))).toMatchObject({ success: true, effect: "already_applied" });
    expect(calls.some(([n]) => n === "profiles.update")).toBe(false);
    calls = use((t, single) => t === "profiles" && single ? { data: null, error: null } : undefined);
    expect(sc(await run(updateProfileTool, { full_name: "Nome novo" }))).toMatchObject({ success: false, effect: "none" });
  });
});

describe("MCP-21 — list_team_members", () => {
  const rows = [1, 2, 3].map((i) => ({
    id: `a0c00021-0000-4000-8000-00000000000${i}`, user_id: `10000000-0000-4000-8000-00000000000${i}`, role: "executor", joined_at: `2026-01-0${i}T10:00:00Z`, team_id: TEAM,
    // o banco fictício devolve mais do que foi pedido: nada disso pode sair
    profiles: { id: `10000000-0000-4000-8000-00000000000${i}`, full_name: `Pessoa ${i}`, avatar_url: null, job_title: "Cargo", email: `pessoa${i}@exemplo.invalid`, phone: "+00 00 90000-0000", whatsapp_phone: "+00 00 90000-0001" },
  }));
  const as = (role: string | null) => use((t, single) => t === "team_members" ? (single ? { data: role ? { role } : null, error: null } : { data: rows, error: null, count: 3 }) : undefined);
  const listProjection = (calls: Array<[string, ...unknown[]]>) => selects(calls, "team_members").find((p) => p.includes("profiles("))!;

  it("só dono e moderador podem pedir e-mail", () => expect([...EMAIL_ROLES].sort()).toEqual(["admin", "moderator"]));

  it.each([["admin"], ["moderator"], ["executor"], ["requester"]])("%s: sem pedir, nenhum e-mail é lido nem devolvido", async (role) => {
    const calls = as(role);
    const r = await run(listTeamMembersTool, { team_id: TEAM });
    expect(listProjection(calls)).not.toContain("email");
    expect(sc(r)).toMatchObject({ emails: "hidden", viewer_role: role, returned_count: 3, has_more: false });
    expect(JSON.stringify(r)).not.toMatch(/exemplo\.invalid|90000|whatsapp|phone/);
  });

  it.each([["admin"], ["moderator"]])("%s pedindo e-mail: projeção com e-mail, e só ele a mais", async (role) => {
    const calls = as(role);
    const r = await run(listTeamMembersTool, { team_id: TEAM, include_email: true });
    expect(listProjection(calls)).toContain("email");
    expect(sc(r).emails).toBe("included");
    expect(sc(r).members.map((m: any) => m.profiles.email)).toEqual(rows.map((m) => m.profiles.email));
    expect(Object.keys(sc(r).members[0].profiles).sort()).toEqual(["avatar_url", "email", "full_name", "id", "job_title"]);
    expect(JSON.stringify(r)).not.toMatch(/90000|whatsapp|phone/);
  });

  it.each([["executor"], ["requester"]])("%s pedindo e-mail: o banco nem é consultado por e-mail e a resposta avisa", async (role) => {
    const calls = as(role);
    const r = await run(listTeamMembersTool, { team_id: TEAM, include_email: true });
    expect(listProjection(calls)).not.toContain("email");
    expect(sc(r).emails).toBe("not_allowed_for_role");
    expect(sc(r).warnings).toHaveLength(1);
    expect(sc(r).members.every((m: any) => !("email" in m.profiles))).toBe(true);
    expect(JSON.stringify(r)).not.toContain("exemplo.invalid");
  });

  it("quem não participa da equipe não lista ninguém", async () => {
    const calls = as(null);
    const r = await run(listTeamMembersTool, { team_id: TEAM, include_email: true });
    expect(sc(r)).toMatchObject({ success: false, domain_code: "NOT_FOUND" });
    expect(sc(r).members).toBeUndefined();
    expect(selects(calls, "team_members")).toEqual(["role"]);
  });

  it("cursor de uma leitura com e-mail não continua uma leitura sem e-mail", async () => {
    use((t, single) => t === "team_members" ? (single ? { data: { role: "admin" }, error: null } : { data: rows, error: null }) : undefined);
    const first = await run(listTeamMembersTool, { team_id: TEAM, include_email: true, limit: 2 });
    expect(sc(first)).toMatchObject({ has_more: true, returned_count: 2 });
    const mixed = await run(listTeamMembersTool, { team_id: TEAM, limit: 2, cursor: sc(first).next_cursor });
    expect(sc(mixed)).toMatchObject({ success: false, domain_code: "VALIDATION" });
    const next = await run(listTeamMembersTool, { team_id: TEAM, include_email: true, limit: 2, cursor: sc(first).next_cursor });
    expect(next.isError).not.toBe(true);
  });
});
