import { currentYearSP } from "@/lib/finance/currentMonth";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, History, Pencil } from "lucide-react";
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
  const [year, setYear] = useState(() => currentYearSP());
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
  return (
    <section aria-label="Histórico dos custos" className="rounded-xl border bg-card p-4 sm:p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary"><History className="h-4 w-4" /></span>
          <div><h3 className="text-sm font-semibold">Histórico dos custos</h3><p className="text-xs text-muted-foreground">Quanto a equipe gastou por mês ao longo do ano.</p></div></div>
        <div className="flex items-center gap-1 rounded-full border bg-muted/40 px-1 py-0.5">
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Ano anterior" onClick={() => setYear(year - 1)}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="w-12 text-center text-sm font-semibold tabular-nums">{year}</span>
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Próximo ano" onClick={() => setYear(year + 1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
        <div><p className="text-xs font-medium text-muted-foreground">Total no ano · {year}</p><p className="font-ops-display text-2xl font-semibold tabular-nums">{formatBRL(h.yearTotal)}</p></div>
        <p className="flex items-center gap-2 text-xs text-muted-foreground"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-primary" />Laranja indica nova vigência do custo.</p>
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[760px] text-sm tabular-nums">
          <caption className="sr-only">Custos mensais da equipe em {year}</caption>
          <thead><tr className="border-b bg-muted text-left text-xs text-muted-foreground"><th scope="col" className="sticky left-0 z-10 bg-muted px-4 py-3 font-semibold">Mês</th>
            {TEAM_COST_TYPES.map((t) => <th scope="col" key={t} className="px-4 py-3 text-right font-semibold">{TEAM_COST_LABEL[t]}</th>)}
            <th scope="col" className="border-l px-4 py-3 text-right font-semibold text-foreground">Total do mês</th>{onEditMonth && <th scope="col" className="px-4 py-3 text-right font-semibold">Ações</th>}</tr></thead>
          <tbody>{h.months.map((m) => (
            <tr key={m.month} className="group border-t transition-colors duration-150 motion-reduce:transition-none even:bg-muted/40 hover:bg-row-hover focus-within:bg-row-hover">
              <th scope="row" className="sticky left-0 z-10 bg-card px-4 py-3 text-left font-semibold transition-[background-color,box-shadow] duration-150 motion-reduce:transition-none group-even:bg-muted group-hover:bg-row-hover group-hover:shadow-[inset_3px_0_0_0_hsl(var(--primary))] group-focus-within:bg-row-hover group-focus-within:shadow-[inset_3px_0_0_0_hsl(var(--primary))]"><span className="whitespace-nowrap">{fmtMonth(m.month)}</span></th>
              {TEAM_COST_TYPES.map((t) => <td key={t} className={`whitespace-nowrap px-4 py-3 text-right transition-colors duration-150 motion-reduce:transition-none ${m.changed.includes(t) ? "font-semibold text-primary" : "text-foreground"}`}>{formatBRL(m.values[t])}</td>)}
              <td className="whitespace-nowrap border-l bg-primary/5 px-4 py-3 text-right font-bold transition-colors duration-150 motion-reduce:transition-none group-hover:bg-primary/10 group-focus-within:bg-primary/10">{formatBRL(m.total)}</td>
              {onEditMonth && <td className="px-4 py-2 text-right"><Button size="sm" variant="outline" className="h-8 gap-1.5 rounded-full bg-card text-xs transition-colors duration-150 motion-reduce:transition-none group-hover:border-primary/50 group-hover:text-primary" aria-label={`Editar custos de ${fmtMonth(m.month)}`} onClick={() => onEditMonth(m.month.substring(0, 7))}><Pencil className="h-3 w-3" />Editar</Button></td>}
            </tr>))}</tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Os valores seguem a vigência cadastrada. {onEditMonth ? "Use Editar para configurar os custos a partir do mês escolhido." : "Selecione o ano para consultar outros períodos."}</p>
    </section>
  );
}
