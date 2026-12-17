import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, HeartHandshake, Info, RotateCw } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatBRL, formatPct } from "@/lib/finance/engine";
import type { ProjectMonth } from "@/lib/finance/projectRollup";
import { cumulative, rollupProBono, type ProBonoProjectInput, type ProBonoTotals } from "@/lib/finance/proBonoRollup";
import { useTeamPerformances } from "@/hooks/useTeamPositions";

const tip = { background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 12, padding: "8px 10px" };
const compact = (v: number) => new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const num = "px-3 py-2.5 text-right tabular-nums whitespace-nowrap";
const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit" });

function monthsBetween(from: string, to: string) {
  const out: string[] = []; let [y, m] = from.split("-").map(Number); const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

function Cells({ t }: { t: ProBonoTotals }) {
  return (<>
    <td className={num}>{formatBRL(t.dedicated)}</td><td className={num}>{formatBRL(t.shared)}</td>
    <td className={num}>{formatBRL(t.otherDirect)}</td><td className={num}>{formatBRL(t.performance)}</td><td className={num}>{formatBRL(t.applicable)}</td>
    <td className={cn(num, "font-semibold")}>{formatBRL(t.investment)}</td>
  </>);
}

export function ProBonoInvestment({ teamId, from, to }: { teamId: string | null; from: string; to: string }) {
  const { user } = useAuth();
  const perfs = useTeamPerformances(teamId);
  const q = useQuery({
    queryKey: ["pro-bono-investment", teamId, from, to, user?.id],
    enabled: !!user && !!teamId && from <= to,
    queryFn: async (): Promise<ProBonoProjectInput[]> => {
      const meta = await supabase.from("projects").select("id, performance_id, pro_bono_reason, marketing_budget, marketing_budget_source").eq("team_id", teamId!).eq("is_pro_bono", true);
      if (meta.error) throw meta.error;
      if (!meta.data?.length) return [];
      const [fin, app] = await Promise.all([
        supabase.rpc("get_team_projects_finance", { _team_id: teamId!, _from: `${from}-01`, _to: `${to}-01` }),
        supabase.rpc("get_pro_bono_applicable_allocation" as any, { _team_id: teamId!, _from: `${from}-01`, _to: `${to}-01` }),
      ]);
      if (fin.error) throw fin.error;
      if (app.error) throw app.error;
      const list = (fin.data ?? []) as unknown as { project_id: string; name: string; months: ProjectMonth[] }[];
      const applicable = new Map<string, Record<string, number>>();
      for (const a of (app.data ?? []) as { project_id: string; competence: string; amount: number }[]) {
        const rec = applicable.get(a.project_id) ?? {}; rec[a.competence.substring(0, 7)] = Number(a.amount); applicable.set(a.project_id, rec);
      }
      const byId = new Map(list.map((p) => [p.project_id, p]));
      return (meta.data as any[]).filter((r) => byId.has(r.id)).map((r) => ({
        project_id: r.id, name: byId.get(r.id)!.name, performance_id: r.performance_id, months: byId.get(r.id)!.months as any,
        applicable: applicable.get(r.id) ?? {}, budget: r.marketing_budget != null ? Number(r.marketing_budget) : null,
        reason: r.pro_bono_reason, source: r.marketing_budget_source,
      }));
    },
  });
  const [open, setOpen] = useState<string | null>(null);
  const months = useMemo(() => monthsBetween(from, to), [from, to]);

  if (q.isError || perfs.isError)
    return (
      <div className="rounded-xl border p-6 text-center space-y-2">
        <p className="text-sm">Não foi possível carregar o investimento pró-bono.</p>
        <Button size="sm" variant="outline" onClick={() => { q.refetch(); perfs.refetch(); }}><RotateCw className="h-4 w-4 mr-1" />Tentar de novo</Button>
      </div>
    );
  if (q.isLoading || perfs.isLoading) return <div className="space-y-3"><Skeleton className="h-32" /><Skeleton className="h-64" /></div>;

  const projects = q.data ?? [];
  if (!projects.length)
    return (
      <div className="rounded-xl border border-dashed p-8 text-center space-y-1">
        <HeartHandshake className="mx-auto h-6 w-6 text-muted-foreground" />
        <p className="text-sm font-medium">Nenhum projeto pró-bono na equipe</p>
        <p className="text-xs text-muted-foreground">Marque um projeto como pró-bono na tela do projeto para acompanhar o investimento aqui.</p>
      </div>
    );

  const r = rollupProBono(projects, (perfs.data ?? []).map((p) => ({ id: p.id, name: p.name, color: p.color })));
  const series = cumulative(projects, months);
  const cards = [
    { label: "Investimento no período", value: formatBRL(r.total.investment), strong: true },
    { label: "Pessoal", value: formatBRL(r.total.dedicated + r.total.shared), hint: `Dedicado ${formatBRL(r.total.dedicated)} · compartilhado ${formatBRL(r.total.shared)}` },
    { label: "Outros custos diretos", value: formatBRL(r.total.otherDirect) },
    { label: "Custos da performance", value: formatBRL(r.total.performance), hint: "Rateio real recebido" },
    { label: "Rateio geral aplicável", value: formatBRL(r.total.applicable) },
    { label: "Verba de marketing", value: r.budget > 0 ? formatBRL(r.budget) : "Não informada", hint: r.budget > 0 ? `Saldo ${formatBRL(r.balance)}` : undefined, tone: r.budget > 0 ? (r.balance < 0 ? "text-destructive" : "text-success") : "" },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        {cards.map((c) => (
          <div key={c.label} className={cn("rounded-xl border p-3", c.strong && "border-primary/30 bg-primary/5")}>
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{c.label}</p>
            <p className={cn("mt-1 text-lg font-semibold tabular-nums", c.strong && "text-primary")}>{c.value}</p>
            {c.hint && <p className={cn("text-xs text-muted-foreground tabular-nums", c.tone)}>{c.hint}</p>}
          </div>
        ))}
      </div>

      <p className="flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Custos da performance são o rateio real recebido por estes projetos. Rateio geral aplicável é a parte hipotética dos custos gerais que receberiam se participassem dessa divisão; já está nos projetos comerciais e só é somada aqui para mostrar o investimento completo. Nada entra como receita.
      </p>

      <div className="rounded-xl border p-3">
        <p className="mb-2 text-sm font-medium">Investimento acumulado</p>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ left: 4, right: 8, top: 8 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11 }} />
              <YAxis tickFormatter={compact} tick={{ fontSize: 11 }} width={48} />
              <RTooltip contentStyle={tip} labelFormatter={(m) => monthLabel(String(m))} formatter={(v: number, n) => [formatBRL(v), n === "cumulative" ? "Acumulado" : "No mês"]} />
              <Area type="monotone" dataKey="cumulative" stroke="hsl(var(--primary))" fill="hsl(var(--primary) / 0.15)" strokeWidth={2} />
              <Area type="monotone" dataKey="value" stroke="hsl(var(--muted-foreground))" fill="transparent" strokeDasharray="4 3" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Performance / projeto</th>
              <th className="px-3 py-2 text-right font-medium">Pessoal dedicado</th>
              <th className="px-3 py-2 text-right font-medium">Pessoal compartilhado</th>
              <th className="px-3 py-2 text-right font-medium">Outros custos diretos</th>
              <th className="px-3 py-2 text-right font-medium">Custos da performance</th>
              <th className="px-3 py-2 text-right font-medium">Rateio geral aplicável</th>
              <th className="px-3 py-2 text-right font-medium">Investimento</th>
            </tr>
          </thead>
          <tbody>
            {r.groups.map((g) => (
              <Fragment key={g.id}>
                <tr className="border-t cursor-pointer hover:bg-muted/40" onClick={() => setOpen(open === g.id ? null : g.id)}>
                  <td className="px-3 py-2.5 font-medium">
                    <span className="inline-flex items-center gap-2">
                      <ChevronDown className={cn("h-4 w-4 transition-transform", open !== g.id && "-rotate-90")} />
                      {g.color && <span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />}
                      {g.name} <span className="text-xs text-muted-foreground">· {g.projects.length}</span>
                    </span>
                  </td>
                  <Cells t={g.totals} />
                </tr>
                {open === g.id && g.projects.map((p) => (
                  <tr key={p.project_id} className="border-t bg-muted/20 text-[13px]">
                    <td className="px-3 py-2 pl-10">
                      <p className="font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.usage.budget ? `Verba ${formatBRL(p.usage.budget)}${p.source ? ` (${p.source})` : ""} · usado ${p.usage.used != null ? formatPct(p.usage.used) : "—"}` : "Sem verba informada"}
                        {p.reason ? ` · ${p.reason}` : ""}
                      </p>
                    </td>
                    <Cells t={p.totals} />
                  </tr>
                ))}
              </Fragment>
            ))}
            <tr className="border-t bg-muted/50 font-semibold">
              <td className="px-3 py-2.5">Total pró-bono</td>
              <Cells t={r.total} />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
