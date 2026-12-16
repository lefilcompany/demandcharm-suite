import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { ArrowLeft, Users } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { useFinanceAccess } from "@/hooks/useFinance";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatMonthList } from "@/lib/finance/allocStatus";
import type { HoursCostsReport } from "@/lib/finance/timeSlices";
import type { StaffGapInput } from "@/lib/finance/staffGap";
import type { PresenceMonth } from "@/lib/finance/dataPresence";
import { PersonCostEditor } from "./PersonCostEditor";

type GapMonth = StaffGapInput & PresenceMonth;
type PendingPerson = { id: string; name: string; months: string[]; projects: string[] };

/** Uses authorized project reports, not timer-only gaps: allocated people may have no timer hours at all. */
export function AttentionPeopleDialog({ months, teamId }: { months: GapMonth[]; teamId: string | null }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<PendingPerson | null>(null);
  const { user } = useAuth();
  const access = useFinanceAccess(open ? teamId : null);
  const pairs = [...new Map(months.filter((m) => m.project_id && Number(m.people_without_cost) > 0)
    .map((m) => [`${m.project_id}:${m.competence.substring(0, 7)}`, m])).values()];
  const queries = useQueries({ queries: pairs.map((m) => ({
    queryKey: ["project-hours-costs", m.project_id, `${m.competence.substring(0, 7)}-01`, user?.id],
    enabled: open && !!user && !access.isLoading && access.can("finance.view_employee_costs"),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_project_hours_costs", { _project_id: m.project_id!, _competence: `${m.competence.substring(0, 7)}-01` });
      if (error) throw error;
      return data as unknown as HoursCostsReport;
    },
  })) });
  const people = new Map<string, PendingPerson>();
  queries.forEach((q, i) => {
    (q.data?.people ?? []).filter((p) => p.kind === "internal" && p.hourly_cost == null && p.share != null).forEach((p) => {
      const person = people.get(p.user_id) ?? { id: p.user_id, name: p.name, months: [], projects: [] };
      person.months.push(pairs[i].competence.substring(0, 7));
      person.projects.push(pairs[i].project_name || "Projeto deste aviso");
      people.set(p.user_id, person);
    });
  });
  const pending = [...people.values()].map((p) => ({ ...p, months: [...new Set(p.months)].sort(), projects: [...new Set(p.projects)].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const failed = access.isError || queries.some((q) => q.isError);
  const loading = access.isLoading || queries.some((q) => q.isLoading);
  const restricted = !access.can("finance.view_employee_costs") || queries.some((q) => q.data && !q.data.can_see_people);
  return <>
    <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => { setSelected(null); setOpen(true); }}>Abrir Pessoas</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-4xl max-h-[90dvh] overflow-y-auto rounded-xl shadow-xl">
        <DialogHeader>
          <DialogTitle>{selected ? `Custo · ${selected.name}` : "Pessoas que precisam de ajuste"}</DialogTitle>
          <DialogDescription>Confira quem está alocado nos projetos deste aviso sem custo vigente nos meses indicados. Nenhum valor é estimado ou alterado automaticamente.</DialogDescription>
        </DialogHeader>
        {failed ? <div role="alert" className="space-y-2 text-sm"><p>Não foi possível consultar as pessoas pendentes.</p><Button variant="outline" onClick={() => { access.refetch(); queries.forEach((q) => q.refetch()); }}>Tentar novamente</Button></div>
          : access.isLoading ? <p role="status">Consultando pessoas…</p>
          : restricted ? <p className="text-sm text-muted-foreground">Você não tem permissão para consultar os custos individuais desta equipe.</p>
          : selected ? <div className="space-y-3">
            <Button size="sm" variant="ghost" onClick={() => setSelected(null)}><ArrowLeft className="mr-2 h-4 w-4" />Voltar às pessoas</Button>
            <p className="rounded-lg border bg-primary/5 p-3 text-sm">Sem custo vigente em <strong>{formatMonthList(selected.months)}</strong>. Confira o mês de início: cadastrar somente no mês atual não preenche os meses anteriores.</p>
            <PersonCostEditor key={selected.id} teamId={teamId} userId={selected.id} canEdit={access.can("finance.manage_settings")} />
          </div>
          : loading ? <p role="status">Consultando pessoas…</p>
          : <ul className="space-y-3">
            {pending.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
              <Users className="h-5 w-5 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold break-words">{p.name}</h3>
                <p className="mt-1 text-xs text-primary">Sem custo em {formatMonthList(p.months)}</p>
                <p className="mt-1 text-xs text-muted-foreground break-words">{p.projects.join(" · ")}</p>
              </div>
              <Button size="sm" onClick={() => setSelected(p)} aria-label={`Abrir custo de ${p.name}`}>{access.can("finance.manage_settings") ? "Ajustar custo" : "Consultar custo"}</Button>
            </li>)}
            {!pending.length && <li className="text-sm text-muted-foreground">Nenhuma pessoa com custo pendente nos projetos e meses deste aviso.</li>}
          </ul>}
      </DialogContent>
    </Dialog>
  </>;
}