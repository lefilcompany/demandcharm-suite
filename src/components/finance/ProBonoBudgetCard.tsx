import { HeartHandshake } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBRL, formatPct } from "@/lib/finance/engine";
import { budgetUsage } from "@/lib/finance/proBono";
import type { ProBonoInfo } from "@/hooks/useProBonoProjects";

/** Custo × verba de marketing de um projeto pró-bono. A verba não entra como receita. */
export function ProBonoBudgetCard({ info, cost }: { info: ProBonoInfo; cost: number }) {
  const u = budgetUsage(cost, info.marketing_budget == null ? null : Number(info.marketing_budget));
  const fill = u.used == null ? 0 : Math.min(1, u.used);
  return (
    <section aria-label="Custo × verba de marketing" className="rounded-xl border bg-card p-4 space-y-3">
      <header className="flex flex-wrap items-start gap-2">
        <HeartHandshake className="h-4 w-4 mt-0.5 text-primary" />
        <div className="flex-1 min-w-0">
          <h4 className="text-sm font-semibold">Custo × verba de marketing</h4>
          <p className="text-xs text-muted-foreground">
            Projeto pró-bono{info.marketing_budget_source ? ` · verba ${info.marketing_budget_source}` : ""}{info.pro_bono_reason ? ` · ${info.pro_bono_reason}` : ""}. A verba não conta como receita.
          </p>
        </div>
      </header>
      {u.budget == null || u.used == null ? (
        <p className="text-sm text-muted-foreground">Custo no período <span className="font-semibold text-foreground tabular-nums">{formatBRL(u.cost)}</span>. Nenhuma verba de marketing informada.</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-3 text-sm">
            <div><dt className="text-xs text-muted-foreground">Custo no período</dt><dd className="font-semibold tabular-nums">{formatBRL(u.cost)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Verba</dt><dd className="font-semibold tabular-nums">{formatBRL(u.budget)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{u.over ? "Estouro" : "Saldo"}</dt>
              <dd className={cn("font-semibold tabular-nums", u.over && "text-destructive")}>{formatBRL(Math.abs(u.balance!))}</dd></div>
          </dl>
          <div>
            <div className="h-2 rounded-full bg-muted overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(u.used * 100)} aria-label="Verba consumida">
              <div className={cn("h-full rounded-full", u.over ? "bg-destructive" : "bg-primary")} style={{ width: `${fill * 100}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{formatPct(u.used)} da verba consumida</p>
          </div>
        </>
      )}
    </section>
  );
}
