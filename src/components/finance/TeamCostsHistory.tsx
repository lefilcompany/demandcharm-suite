import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, History } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBRL } from "@/lib/finance/engine";
import { buildCostHistory, CostRow } from "@/lib/finance/costHistory";
import { TEAM_COST_LABEL, TEAM_COST_TYPES } from "@/lib/finance/projectShare";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const fmtMonth = (iso: string) => `${MONTHS[Number(iso.substring(5, 7)) - 1]}/${iso.substring(0, 4)}`;

/** Month-by-month view of team costs across the year. */
export function TeamCostsHistory({ teamId, onEditMonth }: { teamId: string; onEditMonth?: (month: string) => void }) {
  const { user } = useAuth();
  const [year, setYear] = useState(new Date().getFullYear());
  const q = useQuery({
    queryKey: ["finance-table", "team-costs-history", teamId, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_team_costs" as any)
        .select("cost_type, monthly_amount, valid_from, updated_at").eq("team_id", teamId).order("valid_from");
      if (error) throw error;
      return (data ?? []) as unknown as CostRow[];
    },
  });
  const h = useMemo(() => buildCostHistory(q.data ?? [], year), [q.data, year]);

  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (q.isError) return <div className="rounded-xl border p-4 text-sm">Não foi possível carregar o histórico. <Button size="sm" variant="outline" onClick={() => q.refetch()}>Tentar de novo</Button></div>;
  const max = Math.max(1, ...h.months.map((m) => m.total));

  return (
    <section className="rounded-xl border bg-card p-4 sm:p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary"><History className="h-4 w-4" /></span>
          <div><h3 className="text-sm font-semibold">Histórico dos custos</h3><p className="text-xs text-muted-foreground">Quanto a equipe gastou por mês ao longo do ano.</p></div></div>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Ano anterior" onClick={() => setYear(year - 1)}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="w-12 text-center text-sm font-semibold tabular-nums">{year}</span>
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Próximo ano" onClick={() => setYear(year + 1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </div>

      <div><p className="text-xs text-muted-foreground">Total no ano</p><p className="font-ops-display text-2xl font-semibold tabular-nums">{formatBRL(h.yearTotal)}</p></div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-xs tabular-nums">
          <thead><tr className="text-left text-muted-foreground"><th className="py-1.5 font-medium">Mês</th>
            {TEAM_COST_TYPES.map((t) => <th key={t} className="py-1.5 text-right font-medium">{TEAM_COST_LABEL[t]}</th>)}
            <th className="py-1.5 text-right font-medium">Total</th><th className="w-32 py-1.5" />{onEditMonth && <th className="py-1.5 text-right font-medium">Editar</th>}</tr></thead>
          <tbody>{h.months.map((m) => (
            <tr key={m.month} className="border-t">
              <td className="py-1.5 font-medium">{fmtMonth(m.month)}</td>
              {TEAM_COST_TYPES.map((t) => <td key={t} className={`py-1.5 text-right ${m.changed.includes(t) ? "font-semibold text-primary" : ""}`}>{formatBRL(m.values[t])}</td>)}
              <td className="py-1.5 text-right font-semibold">{formatBRL(m.total)}</td>
              <td className="py-1.5 pl-3"><div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${(m.total / max) * 100}%` }} /></div></td>
              {onEditMonth && <td className="py-1.5 pl-3 text-right"><Button size="sm" variant="ghost" aria-label={`Editar custos de ${fmtMonth(m.month)}`} onClick={() => onEditMonth(m.month.substring(0, 7))}>Editar</Button></td>}
            </tr>))}</tbody>
        </table>
        <p className="mt-1 text-[11px] text-muted-foreground">Valores em laranja mudaram naquele mês.</p>
      </div>
    </section>
  );
}
