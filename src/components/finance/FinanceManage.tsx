import { TeamCostsPanel } from "@/components/finance/TeamCostsPanel";
import { TeamDefaultsPanel } from "@/components/finance/TeamDefaultsPanel";
import type { FinancePermission } from "@/hooks/useFinance";
import type { OverviewRow } from "@/hooks/useFinance";
import { useAuth } from "@/lib/auth";
import { useQueryClient } from "@tanstack/react-query";
import { syncTeamDefaultPreset } from "@/hooks/useFinancePresets";

interface Props {
  teamId: string;
  boards: { id: string; name: string }[];
  members: { user_id: string; name: string }[];
  can: (p: FinancePermission, boardId?: string) => boolean;
  canAny: (p: FinancePermission) => boolean;
  isOwnerOrAdmin: boolean;
  overview?: OverviewRow[];
}

// Gestão financeira > Custos: custos da equipe (fixo, operacional e administrativo) e o percentual de custos variáveis.
export function FinanceManage({ teamId, can }: Props) {
  const canEdit = can("finance.manage_settings");
  const { user } = useAuth();
  const qc = useQueryClient();
  return (
    <div className="space-y-4">
      <TeamCostsPanel teamId={teamId} canEdit={canEdit} />
      <fieldset disabled={!canEdit} className="min-w-0">
        <TeamDefaultsPanel teamId={teamId} only={["variable"]}
          onSaved={async (v) => { if (user) await syncTeamDefaultPreset(teamId, user.id, v); qc.invalidateQueries({ queryKey: ["finance-presets", teamId] }); }}
          heading={{ label: "Percentual sobre o faturamento", title: "Custos variáveis", description: "Parte do faturamento de cada projeto que vira custo variável (comissões, taxas e semelhantes). Cada alteração vale a partir do mês escolhido." }} />
      </fieldset>
    </div>
  );
}
