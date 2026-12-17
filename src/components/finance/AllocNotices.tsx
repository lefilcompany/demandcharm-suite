import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { AttentionProjectsDialog } from "./AttentionProjectsDialog";
import { AttentionPeopleDialog } from "./AttentionPeopleDialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { FinanceNotice } from "@/components/ops/FinanceUI";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/lib/finance/engine";
import { allocGapBadge, allocGapText, allocSummary, type AllocMonthInput } from "@/lib/finance/allocStatus";
import type { ProjectSetupRow } from "@/lib/finance/projectSetup";
import { staffGapBadge, staffGapText, type StaffGapInput } from "@/lib/finance/staffGap";
import { NOT_APPLICABLE, groupRevenueText, presenceBadge, presenceSummary, projectNames, type PresenceMonth } from "@/lib/finance/dataPresence";

type GapMonth = AllocMonthInput & StaffGapInput & PresenceMonth;

/** Revenue amount of a project or group; says "Sem lançamento" / "Não se aplica" instead of an unexplained R$ 0,00. */
export function RevenueValue({ months, value, dependent }: { months: PresenceMonth[]; value: number; /** a figure derived from the revenue (e.g. net revenue): shows a dash when there is no billing */ dependent?: boolean }) {
  const text = groupRevenueText(months);
  if (!text) return <>{formatBRL(value)}</>;
  if (dependent) return <span className="text-muted-foreground" aria-label={text}>—</span>;
  return <span className={cn("font-normal", text === NOT_APPLICABLE ? "text-muted-foreground" : "text-primary")}>{text}</span>;
}

/** Small flag beside a result or margin whose period has months without (complete) indirect cost. */
export function AllocGapBadge({ months, className, compact }: { months: GapMonth[]; className?: string; /** table cells: one small pill with the count; the list opens on hover or focus */ compact?: boolean }) {
  const text = [presenceBadge(presenceSummary(months)), allocGapBadge(allocSummary(months)), staffGapBadge(months)].filter(Boolean).join(" · ");
  if (!text) return null;
  if (compact) {
    const items = text.split(" · ");
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} aria-label={`Avisos: ${text}`} onClick={(e) => e.stopPropagation()}
            className={cn("ml-auto mt-1 flex w-fit cursor-help items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-primary whitespace-nowrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring", className)}>
            <AlertTriangle className="h-2.5 w-2.5" aria-hidden />{items.length} {items.length === 1 ? "aviso" : "avisos"}
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs"><ul className="space-y-0.5">{items.map((t) => <li key={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</li>)}</ul></TooltipContent>
      </Tooltip>
    );
  }
  return <span className={cn("block text-[11px] font-normal leading-tight text-primary whitespace-normal", className)}>{text}</span>;
}

/** Warning for a period whose results do not carry the full indirect cost. Values are never estimated. */
export function AllocGapNotice({ months, teamId = null, scope = "team", className, onRevenue, onPeople }: { months: GapMonth[]; teamId?: string | null; scope?: "team" | "project"; className?: string; /** project scope: opens the billing tab */ onRevenue?: () => void; /** project scope: opens the people of the project */ onPeople?: () => void }) {
  const text = allocGapText(allocSummary(months));
  const staff = staffGapText(months);
  const presence = presenceSummary(months);
  const noRevenue = presence.noRevenue, noStaff = presence.noStaff;
  if (!text && !staff && !noRevenue.length && !noStaff.length) return null;
  const n = (list: unknown[], one: string, many: string) => `${list.length} ${list.length === 1 ? one : many}`;
  return (<>
    {noRevenue.length > 0 && (scope === "project" ? (
      <FinanceNotice tone="warn" className={className}
        action={onRevenue ? <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={onRevenue}>Abrir Faturamento</Button> : undefined}>
        <strong>Nenhum faturamento lançado neste período.</strong> O resultado mostra só os custos. É um dado ausente, não um faturamento de R$ 0,00: lance o contrato ou escolha um período com notas.
      </FinanceNotice>
    ) : (
      <FinanceNotice tone="warn" className={className}
        action={<AttentionProjectsDialog projects={noRevenue} teamId={teamId} />}>
        <strong>{n(noRevenue, "projeto sem faturamento lançado", "projetos sem faturamento lançado")} no período.</strong> O resultado {noRevenue.length === 1 ? "dele" : "deles"} mostra só os custos. É dado ausente, não faturamento de R$ 0,00: {projectNames(noRevenue)}.
      </FinanceNotice>
    ))}
    {noStaff.length > 0 && (scope === "project" ? (
      <FinanceNotice tone="warn" className={className}
        action={onPeople ? <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={onPeople}>Ver Horas e custos</Button> : undefined}>
        <strong>Nenhuma pessoa alocada neste projeto no período.</strong> O custo de pessoal aparece zerado por falta de alocação, não por custo zero. Adicione os integrantes em Adicionar Participantes.
      </FinanceNotice>
    ) : (
      <FinanceNotice tone="warn" className={className}
        action={<Button asChild size="sm" variant="outline" className="h-8 shrink-0"><Link to="/app/projects">Abrir Projetos</Link></Button>}>
        <strong>{n(noStaff, "projeto sem equipe alocada", "projetos sem equipe alocada")} no período.</strong> O custo de pessoal {noStaff.length === 1 ? "dele" : "deles"} aparece zerado por falta de alocação, não por custo zero: {projectNames(noStaff)}.
      </FinanceNotice>
    ))}
    {staff && (
      <FinanceNotice tone="warn" className={className}
        action={teamId ? <AttentionPeopleDialog months={months} teamId={teamId} /> : <Button asChild size="sm" variant="outline" className="h-8 shrink-0"><Link to="/app/finance/pessoas">Abrir Pessoas</Link></Button>}>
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
      action={<AttentionProjectsDialog projects={off.map((p) => ({ id: p.project_id, name: p.name, financeOff: true, clientName: p.client_name }))} teamId={teamId} />}>
      <strong>{off.length} {off.length === 1 ? "projeto com faturamento está" : "projetos com faturamento estão"} com o controle financeiro desligado.</strong>{" "}
      {off.length === 1 ? "Ele não recebe" : "Eles não recebem"} rateio, e {off.length === 1 ? "seu faturamento fica" : "seus faturamentos ficam"} fora de todos os totais e indicadores:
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
