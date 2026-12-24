import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import type { ClientAddress } from "@/lib/finance/clientAddress";

export type FinanceClient = ClientAddress & { id: string; team_id: string; name: string; document: string | null; note: string | null; segment: string | null; is_active: boolean; created_at: string; contract_kind: ContractKind | null };

export type ContractKind = "sazonal" | "fee_mensal";
export const CONTRACT_KIND_LABEL: Record<ContractKind, string> = { sazonal: "Sazonal", fee_mensal: "Fee mensal" };

/** Clientes da equipe (vazio para quem não tem acesso financeiro). */
export function useFinanceClients(teamId: string | null | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["finance-clients", teamId, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_clients").select("id, team_id, name, document, note, is_active, created_at, contract_kind, segment, postal_code, address_street, address_number, address_complement, address_neighborhood, address_city, address_state").eq("team_id", teamId!).order("name");
      if (error) throw error;
      return (data ?? []) as FinanceClient[];
    },
  });
}
