import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { OpsLabel } from "@/components/ops/OpsParts";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { reconcileShared, type ReconRow } from "@/lib/finance/sharedStaff";
import { cn } from "@/lib/utils";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const hrs = (h: number) => `${h.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
const mmyy = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;

/** 1.0-05 — Per person and month: total cost, equal part per project, sum check and hours per project. */
export function SharedStaffReconciliation({ teamId, from, to }: { teamId: string | null; from: string; to: string }) {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["shared-staff-reconciliation", teamId, from, to, user?.id],
    enabled: !!teamId && !!user && from <= to,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_shared_staff_reconciliation" as any, { _team_id: teamId, _from: `${from.substring(0, 7)}-01`, _to: `${to.substring(0, 7)}-01` });
      if (error) throw error;
      return (data ?? []) as unknown as ReconRow[];
    },
  });

  return (
    <section aria-label="Reconciliação do pessoal compartilhado" className="rounded-xl border bg-card overflow-hidden">
      <header className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 border-b">
        <OpsLabel className="text-muted-foreground">Reconciliação · pessoal compartilhado</OpsLabel>
        <span className="text-xs text-muted-foreground">Custo dividido igualmente entre os projetos; horas para conferência</span>
      </header>
      {q.isLoading ? <div className="p-4 space-y-2"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
      : q.isError ? (
        <div className="flex items-center justify-between gap-2 p-4 text-sm text-destructive">
          Não foi possível carregar a reconciliação.<Button size="sm" variant="outline" onClick={() => q.refetch()}>Tentar de novo</Button>
        </div>)
      : !q.data?.length ? <p className="p-4 text-sm text-muted-foreground">Ninguém atua em mais de um projeto no período, e todas as pessoas têm custo cadastrado.</p>
      : (
        <ul className="divide-y text-sm">
          {q.data.map((row) => {
            const r = reconcileShared(row);
            return (
              <li key={`${row.user_id}-${row.competence}`} className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{row.name} <span className="text-xs font-normal text-muted-foreground">· {mmyy(row.competence)}</span></p>
                  {r.missingCost ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                      <AlertTriangle className="h-3 w-3" />Sem custo cadastrado · {hrs(r.unpricedHours)} sem custo</span>
                  ) : (
                    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", r.reconciles ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-destructive/10 text-destructive")}>
                      {r.reconciles ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                      {brl(r.allocated)} de {brl(r.total)} {r.reconciles ? "· fecha" : "· não fecha"}</span>
                  )}
                </div>
                <div className="mt-2 grid gap-1">
                  {r.parts.map((p, i) => (
                    <div key={p.project_id} className="grid grid-cols-[minmax(0,1fr)_6rem_9rem_7rem] gap-3 text-xs tabular-nums">
                      <span className="truncate">{p.name}{row.projects[i].dedicated && <span className="ml-1 text-primary">(exclusivo)</span>}</span>
                      <span className="text-right font-semibold">{r.missingCost ? "—" : brl(p.cost)}</span>
                      <span className="text-right text-muted-foreground">{hrs(p.actual_hours)} reais / {hrs(p.planned_hours)}</span>
                      <span className="text-right text-muted-foreground">{p.cost_per_actual_hour == null ? "sem horas" : `${brl(p.cost_per_actual_hour)}/h`}</span>
                    </div>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
