import { Fragment, useState } from "react";
import { MarginIndicator } from "@/components/finance/MarginIndicator";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, RotateCw } from "lucide-react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatBRL, formatPct } from "@/lib/finance/engine";
import type { ProjectMonth } from "@/lib/finance/projectRollup";
import { reconcile, rollupByPerformance, type PerfGroup, type PerfProjectInput } from "@/lib/finance/performanceRollup";
import { useTeamPerformances } from "@/hooks/useTeamPositions";
import { useModuleAccess } from "@/hooks/useModuleAccess";
import { canUseModule } from "@/lib/access/profiles";
import { AssignLegacyPerformanceDialog } from "./AssignLegacyPerformanceDialog";
import { AllocGapBadge, AllocGapNotice, RevenueValue } from "./AllocNotices";

const tip = { background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 12, padding: "8px 10px" };
const compact = (v: number) => new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const tone = (v: number) => (v > 0 ? "text-success" : v < 0 ? "text-destructive" : "text-muted-foreground");
const marginText = (r: { margin: number | null }, proBono?: boolean) => (proBono ? "Não se aplica · pró-bono" : r.margin === null ? "Indisponível" : formatPct(r.margin));
const num = "px-3 py-2.5 text-right tabular-nums whitespace-nowrap";

export function PerformanceFinance({ teamId, from, to }: { teamId: string | null; from: string; to: string }) {
  const { user } = useAuth();
  const perfs = useTeamPerformances(teamId);
  const access = useModuleAccess();
  const canFix = canUseModule(access.data, "projects.edit" as any);
  const q = useQuery({
    queryKey: ["performance-finance", teamId, from, to, user?.id],
    enabled: !!user && !!teamId && from <= to,
    queryFn: async (): Promise<PerfProjectInput[]> => {
      const { data, error } = await supabase.rpc("get_team_projects_finance", { _team_id: teamId!, _from: `${from}-01`, _to: `${to}-01` });
      if (error) throw error;
      const list = (data ?? []) as unknown as { project_id: string; name: string; months: ProjectMonth[] }[];
      const ids = list.map((p) => p.project_id);
      const meta = ids.length ? await supabase.from("projects").select("id, performance_id, status, is_pro_bono").in("id", ids) : { data: [], error: null };
      if (meta.error) throw meta.error;
      const m = new Map((meta.data ?? []).map((r: any) => [r.id, r]));
      return list.map((p) => {
        const r = m.get(p.project_id) as any;
        return { ...p, performance_id: r?.performance_id ?? null, active: (r?.status ?? "active") === "active", proBono: !!r?.is_pro_bono };
      });
    },
  });
  const [open, setOpen] = useState<string | null>(null);
  const [fixing, setFixing] = useState<{ project_id: string; name: string } | null>(null);

  if (q.isError || perfs.isError)
    return (
      <div className="rounded-xl border p-6 text-center space-y-2">
        <p className="text-sm">Não foi possível carregar os números por performance.</p>
        <Button size="sm" variant="outline" onClick={() => { q.refetch(); perfs.refetch(); }}><RotateCw className="h-4 w-4 mr-1" />Tentar de novo</Button>
      </div>
    );
  if (q.isLoading || perfs.isLoading) return <div className="space-y-3"><Skeleton className="h-64" /><Skeleton className="h-40" /></div>;

  const perfInfo = (perfs.data ?? []).map((p) => ({ id: p.id, name: p.name, color: p.color }));
  const projects = q.data ?? [];
  const groups = rollupByPerformance(projects, perfInfo);
  if (!groups.length) return <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Nenhuma performance cadastrada e nenhum projeto com controle financeiro nesta equipe.</p>;

  const rec = reconcile(groups, projects);
  const legacy = groups.find((g) => g.legacy);
  const chart = groups.filter((g) => g.projectCount > 0).map((g) => ({ name: g.name, Resultado: g.r.result }));

  return (
    <div className="space-y-4">
      <AllocGapNotice months={projects.flatMap((p) => p.months)} teamId={teamId} />
      {legacy && (
        <section className="rounded-xl border border-primary/40 bg-primary/5 p-4" aria-label="Projetos sem performance">
          <div className="flex flex-wrap items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-semibold">{legacy.projectCount} projeto{legacy.projectCount === 1 ? "" : "s"} sem performance</h3>
              <p className="text-xs text-muted-foreground">Criados antes da escolha obrigatória ou com a performance excluída. Somam {formatBRL(legacy.r.gross)} de receita bruta e {formatBRL(legacy.r.result)} de resultado no período. Defina a performance para que entrem no motor certo.</p>
            </div>
          </div>
          <ul className="mt-3 divide-y divide-primary/15 rounded-lg border border-primary/20 bg-card">
            {legacy.projects.map((p) => (
              <li key={p.project_id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <Link to={`/app/projects/${p.project_id}/finance`} className="flex-1 truncate hover:underline">{p.name}</Link>
                <span className="hidden sm:inline text-xs text-muted-foreground tabular-nums">{formatBRL(p.r.gross)}</span>
                {canFix && <Button size="sm" variant="outline" className="h-7" onClick={() => setFixing(p)}>Definir performance</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-xl border bg-card overflow-hidden">
        <header className="flex flex-wrap items-end justify-between gap-2 px-4 pt-4 pb-3">
          <div>
            <h3 className="text-sm font-semibold">Placar por performance</h3>
            <p className="text-xs text-muted-foreground">Margem sobre a receita líquida. Clique numa linha para ver os projetos.</p>
          </div>
          {!rec.ok && <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive"><AlertTriangle className="h-3.5 w-3.5" />Diferença de {formatBRL(rec.diff.result)} no resultado</span>}
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y bg-muted/40 text-xs text-muted-foreground">
                <th className="px-4 py-2 text-left font-medium">Performance</th>
                <th className="px-3 py-2 text-right font-medium">Receita bruta</th>
                <th className="px-3 py-2 text-right font-medium">Receita líquida</th>
                <th className="px-3 py-2 text-right font-medium">Resultado gerencial</th>
                <th className="px-3 py-2 text-right font-medium">Margem</th>
                <th className="px-4 py-2 text-right font-medium">Projetos</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => <PerfRow key={g.id} g={g} open={open === g.id} onToggle={() => setOpen(open === g.id ? null : g.id)} />)}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/30 font-semibold">
                <td className="px-4 py-2.5">Total da equipe</td>
                <td className={num}>{formatBRL(rec.total.gross)}</td>
                <td className={num}>{formatBRL(rec.total.netRevenue)}</td>
                <td className={cn(num, tone(rec.total.result))}>{formatBRL(rec.total.result)}</td>
                <td className={num}>{marginText(rec.team)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{projects.length}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {chart.length > 0 && (
        <section className="rounded-xl border bg-card p-4">
          <h3 className="text-sm font-semibold">Resultado gerencial por performance</h3>
          <p className="text-xs text-muted-foreground mb-3">Verde quando positivo, vermelho quando negativo.</p>
          <div style={{ height: Math.max(140, chart.length * 40 + 30) }}><ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart} layout="vertical" margin={{ left: 8, right: 16 }}>
              <CartesianGrid horizontal={false} strokeDasharray="3 3" className="stroke-border" />
              <XAxis type="number" tickFormatter={compact} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
              <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 12, fill: "hsl(var(--foreground))" }} />
              <RTooltip formatter={(v: number) => formatBRL(v)} contentStyle={tip} cursor={{ fill: "hsl(var(--muted) / 0.4)" }} />
              <Bar dataKey="Resultado" barSize={18} radius={[0, 3, 3, 0]}>{chart.map((c, i) => <Cell key={i} fill={c.Resultado < 0 ? "hsl(var(--destructive))" : "hsl(var(--success))"} />)}</Bar>
            </BarChart>
          </ResponsiveContainer></div>
        </section>
      )}

      <AssignLegacyPerformanceDialog project={fixing} perfs={perfInfo} onOpenChange={(o) => { if (!o) setFixing(null); }} />
    </div>
  );
}

function PerfRow({ g, open, onToggle }: { g: PerfGroup; open: boolean; onToggle: () => void }) {
  const empty = g.projectCount === 0;
  const allProBono = !empty && g.projects.every((p) => p.proBono);
  return (
    <Fragment>
      <tr
        className={cn("border-b last:border-b-0", empty ? "text-muted-foreground" : "cursor-pointer hover:bg-muted/40", g.legacy && "bg-primary/5")}
        onClick={empty ? undefined : onToggle}
        aria-expanded={empty ? undefined : open}
      >
        <td className="px-4 py-2.5">
          <span className="flex items-center gap-2 min-w-0">
            <span className="h-6 w-1 rounded-full shrink-0" style={{ background: g.legacy ? "hsl(var(--primary))" : g.color }} />
            <span className={cn("truncate font-medium", g.legacy && "text-primary")}>{g.name}</span>
            {!empty && <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform shrink-0", open && "rotate-180")} />}
          </span>
        </td>
        {empty ? (
          <td colSpan={4} className="px-3 py-2.5 text-right text-xs">Sem projetos no período</td>
        ) : (
          <>
            <td className={num}><RevenueValue months={g.projects.flatMap((p) => p.months)} value={g.r.gross} /></td>
            <td className={num}><RevenueValue dependent months={g.projects.flatMap((p) => p.months)} value={g.r.netRevenue} /></td>
            <td className={cn(num, "font-semibold", tone(g.r.result))}>{formatBRL(g.r.result)}<AllocGapBadge compact months={g.projects.flatMap((p) => p.months)} /></td>
            <td className={num}><MarginIndicator result={g.r.result} margin={g.r.margin} target={g.r.totals.marginTarget} proBono={allProBono} /></td>
          </>
        )}
        <td className="px-4 py-2.5 text-right tabular-nums text-xs text-muted-foreground whitespace-nowrap">{g.activeCount}/{g.projectCount}</td>
      </tr>
      {open && g.projects.map((p) => (
        <tr key={p.project_id} className="border-b bg-muted/20 text-xs">
          <td className="max-w-[16rem] py-2 pl-9 pr-4" title={p.name}><span className="flex min-w-0 items-center"><Link to={`/app/projects/${p.project_id}/finance`} className="truncate hover:underline">{p.name}</Link>{!p.active && <span className="ml-1.5 shrink-0 text-muted-foreground">(inativo)</span>}</span></td>
          <td className={num}><RevenueValue months={p.months} value={p.r.gross} /></td>
          <td className={num}><RevenueValue dependent months={p.months} value={p.r.netRevenue} /></td>
          <td className={cn(num, "font-medium", tone(p.r.result))}>{formatBRL(p.r.result)}<AllocGapBadge compact months={p.months} /></td>
          <td className={num}><MarginIndicator result={p.r.result} margin={p.r.margin} target={p.r.totals.marginTarget} proBono={p.proBono} /></td>
          <td className="px-4 py-2 text-right text-muted-foreground whitespace-nowrap">Custo {formatBRL(p.r.totalCost + p.r.tax)}</td>
        </tr>
      ))}
    </Fragment>
  );
}
