import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { OpsLabel } from "@/components/ops/OpsParts";
import { formatBRL } from "@/lib/finance/engine";
import { TEAM_COST_LABEL, TeamCostType } from "@/lib/finance/projectShare";

type Row = { id: string; description: string | null; expense_type: TeamCostType; amount: number; competence: string };
const monthLabel = (iso: string) => new Date(`${iso.substring(0, 10)}T12:00:00`).toLocaleDateString("pt-BR", { month: "short", year: "numeric" });

/** Read-only history of legacy shared expenses converted into team costs (1.0-17). */
export function ConvertedSharedExpenses({ teamId }: { teamId: string }) {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["finance-table", "converted-shared-expenses", teamId, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_converted_shared_expenses")
        .select("id, description, expense_type, amount, competence").eq("team_id", teamId).order("competence", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });
  if (!q.data?.length) return null;
  return (
    <section className="rounded-xl border bg-card p-4 space-y-2">
      <OpsLabel>Despesas antigas convertidas</OpsLabel>
      <ul className="divide-y text-sm">
        {q.data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="font-medium">{r.description || "Despesa"}</span>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              {TEAM_COST_LABEL[r.expense_type] ?? r.expense_type} · {monthLabel(r.competence)}
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">Convertida em custo geral</span>
              <span className="tabular-nums text-foreground">{formatBRL(Number(r.amount))}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Somadas ao custo geral só no mês delas e divididas pela mesma regra.</p>
    </section>
  );
}
