import { Fragment, useState } from "react";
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
import { reconcileClients, rollupByClient, type ClientGroup, type ClientProjectInput } from "@/lib/finance/clientRollup";
import { rollupBySegment } from "@/lib/finance/segmentRollup";
import { useFinanceClients } from "@/hooks/useFinanceClients";
import { MarginIndicator } from "@/components/finance/MarginIndicator";
import { AllocGapBadge, AllocGapNotice, FinanceOffRevenueNotice, RevenueValue } from "@/components/finance/AllocNotices";
import { allocSummary, allocValueText, type AllocMonthInput } from "@/lib/finance/allocStatus";

const tip = { background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 12, padding: "8px 10px" };
const compact = (v: number) => new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(v);
const tone = (v: number) => (v > 0 ? "text-success" : v < 0 ? "text-destructive" : "text-muted-foreground");
const num = "px-3 py-2.5 text-right tabular-nums whitespace-nowrap";
const cost = (r: ClientGroup["r"]) => r.totalCost + r.tax;
const indirect = (r: ClientGroup["r"]) => (Math.round(r.totals.fixed * 100) + Math.round(r.totals.operational * 100) + Math.round(r.totals.admin * 100) + Math.round(r.totals.performance * 100)) / 100;
/** Rateio: valor ou a situação quando não há valor (não configurado / não se aplica). */
function AllocCell({ r, months }: { r: ClientGroup["r"]; months: AllocMonthInput[] }) {
  const text = allocValueText(allocSummary(months));
  return text ? <span className={text === "Não configurado" ? "text-primary" : "text-muted-foreground"}>{text}</span> : <>{formatBRL(indirect(r))}</>;
}

/** Visão por cliente: soma os números projeto×mês (mesma fonte do Sumário); cada projeto conta uma vez. */
export function ClientFinance({ teamId, from, to, onManage, bySegment = false }: { teamId: string | null; from: string; to: string; onManage?: () => void; bySegment?: boolean }) {
  const { user } = useAuth();
  const clients = useFinanceClients(teamId);
  const q = useQuery({
    queryKey: ["client-finance", teamId, from, to, user?.id],
    enabled: !!user && !!teamId && from <= to,
    queryFn: async (): Promise<ClientProjectInput[]> => {
      const { data, error } = await supabase.rpc("get_team_projects_finance", { _team_id: teamId!, _from: `${from}-01`, _to: `${to}-01` });
      if (error) throw error;
      const list = (data ?? []) as unknown as { project_id: string; name: string; months: ProjectMonth[] }[];
      const ids = list.map((p) => p.project_id);
      const meta = ids.length ? await supabase.from("projects").select("id, client_id, status, is_pro_bono").in("id", ids) : { data: [], error: null };
      if (meta.error) throw meta.error;
      const m = new Map((meta.data ?? []).map((r: any) => [r.id, r]));
      return list.map((p) => {
        const r = m.get(p.project_id) as any;
        return { ...p, client_id: r?.client_id ?? null, active: (r?.status ?? "active") === "active", proBono: !!r?.is_pro_bono };
      });
    },
  });
  const [open, setOpen] = useState<string | null>(null);

  if (q.isError || clients.isError)
    return (
      <div className="rounded-xl border p-6 text-center space-y-2">
        <p className="text-sm">Não foi possível carregar os números desta visão financeira.</p>
        <Button size="sm" variant="outline" onClick={() => { q.refetch(); clients.refetch(); }}><RotateCw className="h-4 w-4 mr-1" />Tentar de novo</Button>
      </div>
    );
  if (q.isLoading || clients.isLoading) return <div className="space-y-3"><Skeleton className="h-28" /><Skeleton className="h-64" /></div>;

  const projects = q.data ?? [];
  const groups = bySegment ? rollupBySegment(projects, clients.data ?? []) : rollupByClient(projects, clients.data ?? []);
  if (!groups.length) return <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Nenhum projeto com controle financeiro nesta equipe.</p>;
  const rec = reconcileClients(groups, projects);
  const none = groups.find((g) => g.none);
  const named = groups.filter((g) => !g.none);
  const chart = groups.map((g) => ({ name: g.name, Resultado: g.r.result }));
  const teamCost = groups.reduce((a, g) => a + cost(g.r), 0);

  return (
    <div className="space-y-4">
      <AllocGapNotice months={projects.flatMap((p) => p.months)} teamId={teamId} />
      <FinanceOffRevenueNotice teamId={teamId} from={from} to={to} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { l: bySegment ? "Segmentos com projetos" : "Clientes com projetos", v: String(named.length), s: `${projects.length} projeto${projects.length === 1 ? "" : "s"} no período` },
          { l: "Receita bruta", v: formatBRL(rec.total.gross), s: `Líquida ${formatBRL(rec.total.netRevenue)}` },
          { l: "Custos", v: formatBRL(teamCost), s: `Impostos, pessoal, diretos e rateio (${formatBRL(indirect(rec.team))})` },
          { l: "Resultado gerencial", v: formatBRL(rec.total.result), s: rec.team.margin === null ? "Margem indisponível" : `Margem ${formatPct(rec.team.margin)}`, t: tone(rec.total.result) },
        ].map((c) => (
          <div key={c.l} className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">{c.l}</p>
            <p className={cn("mt-1 text-xl font-semibold tabular-nums", c.t)}>{c.v}</p>
            <p className="text-xs text-muted-foreground">{c.s}</p>
          </div>
        ))}
      </div>

      {none && (
        <section className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4" aria-label={bySegment ? "Projetos sem segmento" : "Projetos sem cliente"}>
          <AlertTriangle className="h-5 w-5 text-primary shrink-0" />
          <p className="flex-1 min-w-0 text-sm"><strong>{none.projectCount} projeto{none.projectCount === 1 ? "" : "s"} {bySegment ? "sem segmento" : "sem cliente"}</strong> · {formatBRL(none.r.gross)} de receita bruta no período.</p>
          {onManage && <Button size="sm" variant="outline" className="h-8" onClick={onManage}>{bySegment ? "Definir segmentos" : "Definir clientes"}</Button>}
        </section>
      )}

      <section className="rounded-xl border bg-card overflow-hidden">
        <header className="flex flex-wrap items-end justify-between gap-2 px-4 pt-4 pb-3">
          <div>
            <h3 className="text-sm font-semibold">{bySegment ? "Rentabilidade por segmento" : "Placar por cliente"}</h3>
            <p className="text-xs text-muted-foreground">{bySegment ? "Agrupamento pelo segmento atual do cliente; a margem é o resultado gerencial dividido pela receita líquida total do segmento, não a média das margens. Projetos sem cliente ou classificação ficam em Sem segmento." : "Soma dos projetos de cada cliente; cada projeto conta uma vez."} “Sem lançamento” é dado ausente, não valor zero. Clique numa linha para ver os projetos.</p>
          </div>
          {!rec.ok && <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive"><AlertTriangle className="h-3.5 w-3.5" />Diferença de {formatBRL(rec.diff.result)} no resultado</span>}
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y bg-muted/40 text-xs text-muted-foreground">
                <th className="px-4 py-2 text-left font-medium">{bySegment ? "Segmento" : "Cliente"}</th>
                <th className="px-3 py-2 text-right font-medium">Receita bruta</th>
                <th className="px-3 py-2 text-right font-medium">Receita líquida</th>
                <th className="px-3 py-2 text-right font-medium">Rateio indireto</th>
                <th className="px-3 py-2 text-right font-medium">Custos</th>
                <th className="px-3 py-2 text-right font-medium">Resultado gerencial</th>
                <th className="px-3 py-2 text-right font-medium">Margem</th>
                <th className="px-4 py-2 text-right font-medium">Projetos</th>
              </tr>
            </thead>
            <tbody>{groups.map((g) => <Row key={g.id} g={g} open={open === g.id} onToggle={() => setOpen(open === g.id ? null : g.id)} />)}</tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/30 font-semibold">
                <td className="px-4 py-2.5">Total da equipe</td>
                <td className={num}>{formatBRL(rec.total.gross)}</td>
                <td className={num}>{formatBRL(rec.total.netRevenue)}</td>
                <td className={num}><AllocCell r={rec.team} months={projects.flatMap((p) => p.months)} /></td>
                <td className={num}>{formatBRL(teamCost)}</td>
                <td className={cn(num, tone(rec.total.result))}>{formatBRL(rec.total.result)}</td>
                <td className={num}>{rec.team.margin === null ? "Indisponível" : formatPct(rec.team.margin)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{projects.length}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="rounded-xl border bg-card p-4">
        <h3 className="text-sm font-semibold">{bySegment ? "Resultado gerencial por segmento" : "Resultado gerencial por cliente"}</h3>
        <p className="text-xs text-muted-foreground mb-3">Verde quando positivo, vermelho quando negativo.</p>
        <div style={{ height: Math.max(140, chart.length * 40 + 30) }}><ResponsiveContainer width="100%" height="100%">
          <BarChart data={chart} layout="vertical" margin={{ left: 8, right: 16 }}>
            <CartesianGrid horizontal={false} strokeDasharray="3 3" className="stroke-border" />
            <XAxis type="number" tickFormatter={compact} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
            <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 12, fill: "hsl(var(--foreground))" }} />
            <RTooltip formatter={(v: number) => formatBRL(v)} contentStyle={tip} cursor={{ fill: "hsl(var(--muted) / 0.4)" }} />
            <Bar dataKey="Resultado" barSize={18} radius={[0, 3, 3, 0]}>{chart.map((c, i) => <Cell key={i} fill={c.Resultado < 0 ? "hsl(var(--destructive))" : "hsl(var(--success))"} />)}</Bar>
          </BarChart>
        </ResponsiveContainer></div>
      </section>
    </div>
  );
}

function Row({ g, open, onToggle }: { g: ClientGroup; open: boolean; onToggle: () => void }) {
  const allProBono = g.projects.length > 0 && g.projects.every((p) => p.proBono);
  return (
    <Fragment>
      <tr className={cn("border-b last:border-b-0 cursor-pointer hover:bg-muted/40", g.none && "bg-primary/5")} onClick={onToggle} aria-expanded={open}>
        <td className="max-w-[16rem] px-4 py-2.5" title={g.name}>
          <span className="flex items-center gap-2 min-w-0">
            <span className={cn("truncate font-medium", g.none && "text-primary")}>{g.name}</span>
            <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform shrink-0", open && "rotate-180")} />
          </span>
        </td>
        <td className={num}><RevenueValue months={g.projects.flatMap((p) => p.months)} value={g.r.gross} /></td>
        <td className={num}><RevenueValue dependent months={g.projects.flatMap((p) => p.months)} value={g.r.netRevenue} /></td>
        <td className={num}><AllocCell r={g.r} months={g.projects.flatMap((p) => p.months)} /></td>
        <td className={num}>{formatBRL(cost(g.r))}</td>
        <td className={cn(num, "font-semibold", tone(g.r.result))}>{formatBRL(g.r.result)}<AllocGapBadge compact months={g.projects.flatMap((p) => p.months)} /></td>
        <td className={num}><MarginIndicator result={g.r.result} margin={g.r.margin} target={g.r.totals.marginTarget} proBono={allProBono} /></td>
        <td className="px-4 py-2.5 text-right tabular-nums text-xs text-muted-foreground whitespace-nowrap">{g.activeCount}/{g.projectCount}</td>
      </tr>
      {open && g.projects.map((p) => (
        <tr key={p.project_id} className="border-b bg-muted/20 text-xs">
          <td className="max-w-[16rem] py-2 pl-9 pr-4" title={p.name}><span className="flex min-w-0 items-center"><Link to={`/app/projects/${p.project_id}/finance`} className="truncate hover:underline">{p.name}</Link>{!p.active && <span className="ml-1.5 shrink-0 text-muted-foreground">(inativo)</span>}</span></td>
          <td className={num}><RevenueValue months={p.months} value={p.r.gross} /></td>
          <td className={num}><RevenueValue dependent months={p.months} value={p.r.netRevenue} /></td>
          <td className={num}><AllocCell r={p.r} months={p.months} /></td>
          <td className={num}>{formatBRL(cost(p.r))}</td>
          <td className={cn(num, "font-medium", tone(p.r.result))}>{formatBRL(p.r.result)}<AllocGapBadge compact months={p.months} /></td>
          <td className={num}><MarginIndicator result={p.r.result} margin={p.r.margin} target={p.r.totals.marginTarget} proBono={p.proBono} /></td>
          <td className="px-4 py-2 text-right text-muted-foreground">—</td>
        </tr>
      ))}
    </Fragment>
  );
}
