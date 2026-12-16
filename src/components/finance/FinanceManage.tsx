import { TeamCostsPanel } from "@/components/finance/TeamCostsPanel";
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
  return (
    <div className="space-y-4">
      <TeamCostsPanel teamId={teamId} canEdit={canEdit} />
    </div>
  );
}
