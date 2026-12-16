import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { FinanceNotice } from "@/components/ops/FinanceUI";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/lib/finance/engine";
import { allocGapBadge, allocGapText, allocSummary, type AllocMonthInput } from "@/lib/finance/allocStatus";
import type { ProjectSetupRow } from "@/lib/finance/projectSetup";
import { staffGapBadge, staffGapText, type StaffGapInput } from "@/lib/finance/staffGap";

type GapMonth = AllocMonthInput & StaffGapInput;

/** Small flag beside a result or margin whose period has months without (complete) indirect cost. */
export function AllocGapBadge({ months, className }: { months: GapMonth[]; className?: string }) {
  const text = [allocGapBadge(allocSummary(months)), staffGapBadge(months)].filter(Boolean).join(" · ");
  if (!text) return null;
  return <span className={cn("block text-[11px] font-normal leading-tight text-primary whitespace-normal", className)}>{text}</span>;
}

/** Warning for a period whose results do not carry the full indirect cost. Values are never estimated. */
export function AllocGapNotice({ months, scope = "team", className }: { months: GapMonth[]; scope?: "team" | "project"; className?: string }) {
  const text = allocGapText(allocSummary(months));
  const staff = staffGapText(months);
  if (!text && !staff) return null;
  return (<>
    {staff && (
      <FinanceNotice tone="warn" className={className}
        action={<Button asChild size="sm" variant="outline" className="h-8 shrink-0"><Link to="/app/finance/pessoas">Abrir Pessoas</Link></Button>}>
        <strong>Custo de pessoal incompleto em {staff}.</strong> Há pessoas alocadas {scope === "project" ? "neste projeto" : "nos projetos"} sem custo cadastrado nesses meses: o custo delas entra como zero e o resultado parece melhor do que é. Nenhum valor foi estimado.
      </FinanceNotice>
    )}
    {text && <FinanceNotice tone="warn" className={className}
      action={<Button asChild size="sm" variant="outline" className="h-8 shrink-0"><Link to="/app/finance?aba=manage">Abrir Custos</Link></Button>}>
      <strong>Rateio indireto {text}.</strong> O resultado e a margem {scope === "project" ? "deste projeto" : "dos projetos"} nesses meses não incluem todos os custos gerais, então parecem melhores do que são. Nenhum valor foi estimado: basta cadastrar os custos desses meses.
    </FinanceNotice>}
  </>);
}

const nextMonth = (m: string) => { const y = Number(m.substring(0, 4)), mo = Number(m.substring(5, 7)); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };

/** Commercial projects that have billing but financial control switched off: they get no indirect share and stay out of the panels. */
export function FinanceOffRevenueNotice({ teamId, from, to, className }: { teamId: string | null; from: string; to: string; className?: string }) {
  const { user } = useAuth();
  const setup = useQuery({
    queryKey: ["team-projects-setup", teamId, user?.id],
    enabled: !!user && !!teamId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_team_projects_setup", { _team_id: teamId! });
      if (error) throw error;
      return (data ?? []) as unknown as ProjectSetupRow[];
    },
  });
  const off = (setup.data ?? []).filter((p) => !p.finance_enabled && p.has_revenue && !p.is_pro_bono);
  const ids = off.map((p) => p.project_id).sort();
  const revenue = useQuery({
    queryKey: ["finance-off-revenue", teamId, from, to, ids.join(","), user?.id],
    enabled: !!user && ids.length > 0 && from <= to,
    queryFn: async () => {
      const { data, error } = await supabase.from("finance_revenues").select("project_id, gross_amount")
        .in("project_id", ids).gte("competence", `${from}-01`).lt("competence", `${nextMonth(to)}-01`);
      if (error) throw error;
      const by = new Map<string, number>();
      (data ?? []).forEach((r) => by.set(r.project_id as string, (by.get(r.project_id as string) ?? 0) + Math.round(Number(r.gross_amount) * 100)));
      return by;
    },
  });
  if (!off.length) return null;
  return (
    <FinanceNotice tone="warn" className={className}
      action={<Button asChild size="sm" variant="outline" className="h-8 shrink-0"><Link to="/app/finance?aba=byProject">Ver projetos</Link></Button>}>
      <strong>{off.length} {off.length === 1 ? "projeto com faturamento está" : "projetos com faturamento estão"} com o controle financeiro desligado.</strong>{" "}
      {off.length === 1 ? "Ele não recebe" : "Eles não recebem"} rateio nem {off.length === 1 ? "entra" : "entram"} nestes números:
      <ul className="mt-1 space-y-0.5">
        {off.map((p) => {
          const cents = revenue.data?.get(p.project_id);
          return <li key={p.project_id} className="flex flex-wrap gap-x-2"><span className="font-medium">{p.name}</span>
            <span className="text-muted-foreground">{p.client_name ? `${p.client_name} · ` : ""}{revenue.isError ? "faturamento indisponível" : cents == null ? (revenue.isLoading ? "…" : "sem faturamento no período") : `${formatBRL(cents / 100)} faturados no período`}</span></li>;
        })}
      </ul>
    </FinanceNotice>
  );
}
