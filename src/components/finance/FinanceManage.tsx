import { useSearchParams } from "react-router-dom";
import { TeamCostsPanel } from "@/components/finance/TeamCostsPanel";
import { PerformanceCostsPanel } from "@/components/finance/PerformanceCostsPanel";
import { cn } from "@/lib/utils";
import type { FinancePermission } from "@/hooks/useFinance";
import type { OverviewRow } from "@/hooks/useFinance";

interface Props {
  teamId: string;
  boards: { id: string; name: string }[];
  members: { user_id: string; name: string }[];
  can: (p: FinancePermission, boardId?: string) => boolean;
  canAny: (p: FinancePermission) => boolean;
  isOwnerOrAdmin: boolean;
  overview?: OverviewRow[];
}

// Gestão financeira > Custos: custos da equipe (fixo, operacional e administrativo).
// O percentual de custos variáveis está oculto por enquanto; os valores já salvos continuam no banco.
export function FinanceManage({ teamId, can }: Props) {
  const canEdit = can("finance.manage_settings");
  const [params, setParams] = useSearchParams();
  const shown = params.get("custos") === "performance" ? "performance" : "general";
  const select = (tab: "general" | "performance") => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (tab === "general") next.delete("custos"); else next.set("custos", tab);
      return next;
    }, { replace: true });
  };
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Tipos de custo" className="flex gap-1 rounded-xl border bg-muted/40 p-1 w-fit">
        {([{ id: "general", label: "Custos gerais" }, { id: "performance", label: "Por performance" }] as const).map((tab) => (
          <button key={tab.id} type="button" role="tab" aria-selected={shown === tab.id} onClick={() => select(tab.id)}
            className={cn("rounded-lg px-4 py-2 text-sm font-medium transition-colors", shown === tab.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={shown === "general" ? "Custos gerais" : "Custos por performance"}>
        {shown === "general" ? <TeamCostsPanel teamId={teamId} canEdit={canEdit} /> : <PerformanceCostsPanel teamId={teamId} canEdit={canEdit} />}
      </div>
    </div>
  );
}
