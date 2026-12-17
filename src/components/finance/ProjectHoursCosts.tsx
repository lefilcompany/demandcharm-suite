import { currentMonthSP } from "@/lib/finance/currentMonth";
import { downloadFinancePdf } from "@/lib/finance/pdfExport";
import { MonthField } from "@/components/ops/MonthField";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { brDate, exitDateError } from "@/lib/finance/financePeople";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { OpsLabel } from "@/components/ops/OpsParts";
import { AlertTriangle, CheckCircle2, CircleDot, Columns3, RotateCw, Scissors, Timer, Copy, UserMinus } from "lucide-react";
import { ExportReportButton } from "@/components/finance/ExportReportButton";
import { cn } from "@/lib/utils";
import { PendingBoardHours, ProjectBoardsDialog, useProjectBoardLinks } from "@/components/projects/ProjectBoardsDialog";
import { FolderShareDialog } from "@/components/FolderShareDialog";
import { isOpenLink } from "@/lib/finance/boardLinks";
import { useProjectFinanceOverview } from "@/components/finance/ProjectFinanceSummary";
import { projectResult } from "@/lib/finance/projectRollup";
import { splitFormula, splitFormulaText } from "@/lib/finance/sharedStaff";
import { allocNote, allocSummary } from "@/lib/finance/allocStatus";
import { ProjectHoursCheck } from "@/components/finance/ProjectHoursCheck";
import { fmtHours, hoursCostsCsv, kindLabel, monthExpensesTotal, type HoursCostsReport } from "@/lib/finance/timeSlices";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export type Exclusivity = Map<string, { from: string; note: string | null }>;
export function useProjectExclusivity(projectId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-staff", "exclusive", projectId, user?.id],
    enabled: !!user && !!projectId,
    queryFn: async (): Promise<Exclusivity> => {
      const { data, error } = await (supabase.from("project_members") as any).select("user_id, exclusive_from, exclusive_note").eq("project_id", projectId).eq("is_exclusive", true);
      if (error) throw error;
      return new Map((data ?? []).map((r: any) => [r.user_id, { from: String(r.exclusive_from), note: r.exclusive_note }]));
    },
  });
}
export type Roster = { members: Set<string>; exits: Map<string, { leftOn: string; reason: string | null }>; endedOn: string | null };
/** Integrantes atuais, quem já saiu e a data em que o projeto foi encerrado (sugestão para a saída). */
export function useProjectRoster(projectId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-staff", "roster", projectId, user?.id],
    enabled: !!user && !!projectId,
    queryFn: async (): Promise<Roster> => {
      const [m, e, h] = await Promise.all([
        supabase.from("project_members").select("user_id").eq("project_id", projectId),
        supabase.from("project_member_exits").select("user_id, left_on, reason").eq("project_id", projectId),
        supabase.from("project_status_history").select("effective_at").eq("project_id", projectId).eq("status", "inactive").order("effective_at", { ascending: false }).limit(1),
      ]);
      if (m.error) throw m.error;
      if (e.error) throw e.error;
      const ended = h.data?.[0]?.effective_at;
      return {
        members: new Set((m.data ?? []).map((r) => r.user_id)),
        exits: new Map((e.data ?? []).map((r) => [r.user_id, { leftOn: r.left_on, reason: r.reason }])),
        endedOn: ended ? new Date(ended).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) : null,
      };
    },
  });
}
const mmyy = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const dedicationLabel = (ex: Exclusivity, userId: string, month: string, kind: string | null, share?: number) => {
  if (kind !== "internal" || share == null) return "Não se aplica";
  const e = ex.get(userId);
  if (e && e.from.substring(0, 7) <= month) return "Exclusivo";
  return Number(share) === 0 ? "Exclusivo de outro projeto" : "Compartilhado";
};

export function useProjectHoursCosts(projectId: string, competence: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-hours-costs", projectId, competence, user?.id],
    enabled: !!user && !!projectId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_project_hours_costs" as any, { _project_id: projectId, _competence: competence });
      if (error) throw error;
      return data as unknown as HoursCostsReport;
    },
  });
}

function Cell({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3 border-ops-ink-foreground/10 [&:not(:first-child)]:border-l">
      <OpsLabel>{label}</OpsLabel>
      <span className={cn("font-ops-display text-2xl font-semibold leading-none tabular-nums", warn ? "text-primary" : "text-ops-ink-foreground")}>{value}</span>
      {note && <span className="text-xs text-ops-ink-foreground/70">{note}</span>}
    </div>
  );
}

export function ProjectHoursCosts({ projectId, teamId, canExport, canRemove, focus }: { projectId: string; teamId?: string | null; canExport?: boolean; canRemove?: boolean; /** Month asked for by another section ("Ver cálculo por pessoa"). */ focus?: { month: string; at: number } | null }) {
  const [month, setMonth] = useState(() => currentMonthSP());
  const [seenFocus, setSeenFocus] = useState(focus?.at);
  if (focus && focus.at !== seenFocus) { setSeenFocus(focus.at); setMonth(focus.month.substring(0, 7)); }
  const competence = `${month}-01`;
  const q = useProjectHoursCosts(projectId, competence);
  const r = q.data;
  const s = r?.summary;
  const ex = useProjectExclusivity(projectId).data ?? new Map();
  const roster = useProjectRoster(projectId).data;
  const [removing, setRemoving] = useState<{ userId: string; name: string } | null>(null);
  const [boardsOpen, setBoardsOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const links = useProjectBoardLinks(projectId).data;
  const linked = (links?.links ?? []).filter((l) => isOpenLink(l, new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })));
  const fin = useProjectFinanceOverview(projectId, month);
  const finR = fin.data && fin.data.length ? projectResult(fin.data) : null;
  const tax = finR ? Number(finR.tax) : 0;
  const taxRate = Number(fin.data?.[0]?.tax_rate ?? 0);
  // Custos variáveis e parcela dos custos por performance entram no resultado do projeto: o total daqui fecha com a DRE.
  const variable = finR ? Number(finR.totals.variable) : 0;
  const variableRate = Number(fin.data?.[0]?.variable_rate ?? 0);
  const performanceShare = finR ? Number(finR.totals.performance) : 0;

  const download = () => {
    if (!r) return;
    const url = URL.createObjectURL(new Blob(["\ufeff" + hoursCostsCsv(r, new Map((r.people ?? []).map((p) => [p.user_id, dedicationLabel(ex, p.user_id, month, p.kind, p.share)])))], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `horas-custos-${month}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };

  if (q.isError && String((q.error as any)?.message).includes("FORBIDDEN")) return null;

  return (
    <div className="space-y-3">
      <ProjectBoardsDialog projectId={projectId} projectName="este projeto" open={boardsOpen} onOpenChange={setBoardsOpen} />
      {teamId && <FolderShareDialog open={accessOpen} onOpenChange={setAccessOpen} folderId={projectId} folderName="este projeto" teamId={teamId} sharedWith={[]} />}
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium flex-1">Horas e custos</h3>
        <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => setBoardsOpen(true)}>
          <Columns3 className="h-3.5 w-3.5" />Quadros{links ? ` (${linked.length})` : ""}
        </Button>
        <MonthField aria-label="Mês" value={month} onChange={setMonth} className="h-8 w-40" />
        {canExport && r && <ExportReportButton className="h-8" onExport={(f) => (f === "pdf" ? downloadFinancePdf(hoursCostsCsv(r, new Map((r.people ?? []).map((p) => [p.user_id, dedicationLabel(ex, p.user_id, month, p.kind, p.share)]))), `Horas e custos ${month}`, `horas-custos-${month}.pdf`) : download())} />}
      </div>

      {q.isError ? (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4" />Não foi possível carregar as horas deste mês.
          <Button variant="ghost" size="sm" className="h-7 ml-auto" onClick={() => q.refetch()}><RotateCw className="h-3.5 w-3.5 mr-1" />Tentar de novo</Button>
        </div>
      ) : q.isLoading || !s ? (
        <Skeleton className="h-24 w-full rounded-xl" />
      ) : (
        <>
          <section aria-label="Resumo de horas e custos" className="rounded-xl bg-ops-ink text-ops-ink-foreground shadow-xl overflow-hidden grid grid-cols-2 md:grid-cols-4">
            <Cell label="Reais / previstas" value={`${fmtHours(s.actual_hours ?? 0)} / ${fmtHours(s.planned_hours ?? s.internal_hours)}`} note={`${s.people_count} pessoa(s) no projeto`} />
            <Cell label="Externo · prestador" value={`${fmtHours(s.client_external_hours)} · ${fmtHours(s.contractor_hours)}`}
              note={s.unclassified_hours > 0 ? `${fmtHours(s.unclassified_hours)} sem vínculo` : "Todos classificados"} warn={s.unclassified_hours > 0} />
            <Cell label="Custo de pessoal" value={brl(Number(s.personnel_cost))}
              note={s.missing_cost_people > 0 ? `Incompleto: ${s.missing_cost_people} sem custo (${fmtHours(s.missing_cost_hours)})` : "Custo completo"} warn={s.missing_cost_people > 0} />
            <Cell label="Horas sem projeto" value={fmtHours(s.pending_hours)} note="Na equipe, aguardando destino" warn={s.pending_hours > 0} />
          </section>

          {links && linked.length === 0 && (
            <p className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs">
              <AlertTriangle className="h-3.5 w-3.5 text-primary" />
              Nenhum quadro vinculado a este projeto: as horas registradas no SoMA ainda não entram aqui. O zero de horas é dado ausente, não trabalho que não aconteceu.
              <button type="button" className="font-medium underline underline-offset-2" onClick={() => setBoardsOpen(true)}>{links.can_manage ? "Vincular quadro" : "Ver quadros"}</button>
            </p>
          )}
          <ProjectHoursCheck projectId={projectId} onOpenBoards={() => setBoardsOpen(true)} />
          <PendingBoardHours projectId={projectId} />

          {canRemove && (
            <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              Projeto encerrado: retire do projeto quem não deve mais contar no custo. O custo vale até o mês da saída; os meses anteriores não mudam.
            </p>
          )}
          <TeamTable r={r} ex={ex} month={month} roster={roster} onRemove={canRemove ? setRemoving : undefined} />
          <UnallocatedPeople people={r.unallocated_people} onReview={teamId ? () => setAccessOpen(true) : undefined} />
          {removing && <RemoveMemberDialog projectId={projectId} person={removing} suggested={roster?.endedOn ?? null} onClose={() => setRemoving(null)} />}

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <OpsLabel className="text-muted-foreground">Auditoria de apontamentos</OpsLabel>
                {r.audit.overlap_entries === 0 && r.audit.running_entries === 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    <CheckCircle2 className="h-3 w-3" />Tudo certo
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                    <AlertTriangle className="h-3 w-3" />Verifique
                  </span>
                )}
              </div>
              <ul className="mt-2 divide-y">
                <li className="flex items-start gap-2.5 py-2">
                  <Copy className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="flex-1">
                    <p className="font-medium leading-tight">Apontamentos sobrepostos</p>
                    <p className="text-xs text-muted-foreground">Horas lançadas duas vezes no mesmo período</p>
                  </div>
                  <span className={cn("text-right tabular-nums", r.audit.overlap_entries > 0 ? "font-semibold text-primary" : "text-muted-foreground")}>
                    {r.audit.overlap_entries === 0 ? "Nenhum" : `${r.audit.overlap_entries} · ${fmtHours(r.audit.overlap_hours_removed)} descontadas`}
                  </span>
                </li>
                <li className="flex items-start gap-2.5 py-2">
                  <Scissors className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="flex-1">
                    <p className="font-medium leading-tight">Divididos na virada do mês</p>
                    <p className="text-xs text-muted-foreground">Apontamentos que começam num mês e terminam no outro</p>
                  </div>
                  <span className="text-right tabular-nums text-muted-foreground">{r.audit.split_entries === 0 ? "Nenhum" : r.audit.split_entries}</span>
                </li>
                <li className="flex items-start gap-2.5 py-2">
                  <Timer className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="flex-1">
                    <p className="font-medium leading-tight">Timers em andamento</p>
                    <p className="text-xs text-muted-foreground">Ainda rodando; contam até agora, no máximo 16 h por dia</p>
                  </div>
                  <span className={cn("text-right tabular-nums", r.audit.running_entries > 0 ? "font-semibold text-primary" : "text-muted-foreground")}>
                    {r.audit.running_entries === 0 ? "Nenhum" : r.audit.running_entries}
                  </span>
                </li>
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">
                Cada timer e cada pessoa contam no máximo 16 horas por dia. O que passar disso em timers esquecidos ligados fica fora das horas reais.
              </p>
            </div>
            <div className="rounded-lg border p-3 text-sm">
              <OpsLabel className="text-muted-foreground">Despesas do mês</OpsLabel>
              <ul className="mt-2 space-y-1.5">
                <li className="flex items-baseline justify-between gap-2">
                  <span className="flex items-center gap-1.5"><CircleDot className="h-3 w-3 text-muted-foreground" />Custo hora/homem do projeto</span>
                  <span className="tabular-nums font-medium">{brl(Number(s.personnel_cost))}</span>
                </li>
                <li className="flex items-baseline justify-between gap-2">
                  <span className="flex items-center gap-1.5"><CircleDot className="h-3 w-3 text-muted-foreground" />Custos diretos do projeto</span>
                  <span className="tabular-nums font-medium">{brl(Number(r.expenses.direct))}</span>
                </li>
                {variable > 0 && (
                  <li className="flex items-baseline justify-between gap-2">
                    <span className="flex items-center gap-1.5"><CircleDot className="h-3 w-3 text-muted-foreground" />Custos variáveis · {(variableRate * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% do faturamento</span>
                    <span className="tabular-nums font-medium">{brl(variable)}</span>
                  </li>
                )}
                <li className="flex items-baseline justify-between gap-2">
                  <span className="flex items-center gap-1.5"><CircleDot className="h-3 w-3 text-muted-foreground" />Rateio de custos fixos</span>
                  <span className="tabular-nums font-medium">{brl(Number(r.expenses.fixa))}</span>
                </li>
                <li className="flex items-baseline justify-between gap-2">
                  <span className="flex items-center gap-1.5"><CircleDot className="h-3 w-3 text-muted-foreground" />Rateio de custos operacionais</span>
                  <span className="tabular-nums font-medium">{brl(Number(r.expenses.operacional))}</span>
                </li>
                <li className="flex items-baseline justify-between gap-2">
                  <span className="flex items-center gap-1.5"><CircleDot className="h-3 w-3 text-muted-foreground" />Rateio de custos administrativos</span>
                  <span className="tabular-nums font-medium">{brl(Number(r.expenses.administrativa))}</span>
                </li>
                {performanceShare > 0 && (
                  <li className="flex items-baseline justify-between gap-2">
                    <span className="flex items-center gap-1.5"><CircleDot className="h-3 w-3 text-muted-foreground" />Rateio de custos por performance</span>
                    <span className="tabular-nums font-medium">{brl(performanceShare)}</span>
                  </li>
                )}
                <li className="flex items-baseline justify-between gap-2">
                  <span className="flex items-center gap-1.5"><CircleDot className="h-3 w-3 text-muted-foreground" />Impostos · {(taxRate * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% do faturamento</span>
                  <span className="tabular-nums font-medium">{fin.isLoading ? "…" : brl(tax)}</span>
                </li>
              </ul>
              {allocNote(allocSummary(fin.data ?? [])) && (
                <p className="mt-2 rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">Rateio: {allocNote(allocSummary(fin.data ?? []))}.</p>
              )}
              {Number(r.expenses.team_unallocated) > 0 && (
                <p className="mt-2 flex items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1.5 text-xs text-primary">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {brl(Number(r.expenses.team_unallocated))} de custos da equipe sem projeto para receber rateio
                </p>
              )}
              <p className="mt-2 flex items-baseline justify-between gap-2 border-t pt-2">
                <span className="font-semibold">Total de despesas do projeto</span>
                <span className="tabular-nums font-semibold">
                  {brl(monthExpensesTotal({
                    personnel_cost: Number(s.personnel_cost),
                    direct: Number(r.expenses.direct),
                    fixa: Number(r.expenses.fixa),
                    operacional: Number(r.expenses.operacional),
                    administrativa: Number(r.expenses.administrativa),
                    variable,
                    performance: performanceShare,
                    tax,
                  }))}
                </span>
              </p>
            </div>
          </div>

        </>
      )}
    </div>
  );
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

function RemoveMemberDialog({ projectId, person, suggested, onClose }: { projectId: string; person: { userId: string; name: string }; suggested: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const [date, setDate] = useState(suggested && suggested <= today ? suggested : today);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const err = exitDateError(date, today);
  const save = async () => {
    if (err) return;
    setBusy(true);
    const { error } = await supabase.rpc("finance_remove_project_member", { _project_id: projectId, _user_id: person.userId, _left_on: date, _reason: reason || null });
    setBusy(false);
    if (error) {
      const m = String(error.message ?? "");
      toast.error(m.includes("FORBIDDEN") ? "Só o gestor financeiro ou quem criou o projeto pode remover pessoas"
        : m.includes("PROJECT_ACTIVE") ? "Só dá para remover com data de saída em projeto inativo"
        : m.includes("INVALID_DATE") ? "A data de saída não pode ser futura nem anterior à criação do projeto"
        : m.includes("NOT_MEMBER") ? "Essa pessoa já não está no projeto" : "Não foi possível remover a pessoa");
      return;
    }
    toast.success(`${person.name} saiu do projeto em ${brDate(date)}`);
    qc.invalidateQueries();
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Remover {person.name} do projeto</DialogTitle>
          <DialogDescription>O custo desta pessoa conta neste projeto até o mês da saída e deixa de contar depois. Ela continua na equipe e nos outros projetos.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="exit-date">Data de saída</Label>
            <Input id="exit-date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
            {err && <p role="alert" className="text-xs text-destructive">{err === "FUTURE" ? "A data de saída não pode ser futura." : "Informe a data de saída."}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="exit-reason">Motivo (opcional)</Label>
            <Input id="exit-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: projeto encerrado" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button variant="destructive" disabled={busy || !!err} onClick={save}>{busy ? "Removendo..." : "Remover do projeto"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TeamTable({ r, ex, month, roster, onRemove }: { r: HoursCostsReport; ex: Exclusivity; month: string; roster?: Roster; onRemove?: (p: { userId: string; name: string }) => void }) {
  if (!r.can_see_people) return <p className="text-xs text-muted-foreground">Valores por pessoa ficam visíveis só para quem tem acesso a custos individuais.</p>;
  const people = r.people ?? [];
  if (people.length === 0) return <p className="text-sm text-muted-foreground">Nenhum integrante vinculado a este projeto no mês.</p>;
  const totalCost = Number(r.summary.personnel_cost ?? 0);
  return (
    <section aria-label="Integrantes do projeto" className="rounded-xl border bg-card overflow-hidden">
      <header className="flex items-baseline justify-between gap-2 px-4 py-2.5 border-b">
        <OpsLabel className="text-muted-foreground">Integrantes do projeto</OpsLabel>
        <span className="text-xs text-muted-foreground tabular-nums">{people.length} pessoa(s) · {brl(totalCost)}</span>
      </header>
      {people.some((p) => (p.projects_count ?? 0) > 1) && (
        <p className="border-b px-4 py-2 text-xs text-muted-foreground">Cada pessoa compartilhada entra com o custo mensal dividido pelos projetos em que atua. Soma das partes = custo de pessoal do mês ({brl(totalCost)}).</p>)}
      {(() => { const miss = people.filter((p) => p.missing_cost); const h = miss.reduce((a, p) => a + (Number(p.actual_hours) || 0), 0);
        return miss.length ? (
          <p role="alert" className="flex items-center gap-2 border-b bg-destructive/5 px-4 py-2 text-xs text-destructive">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {miss.length} pessoa(s) sem custo cadastrado no mês · {fmtHours(h)} realizadas sem custo. Cadastre o custo em Painel Financeiro › Pessoas.
          </p>) : null; })()}
      <div className="hidden md:grid grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)_6rem_7rem] gap-4 px-4 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground border-b bg-muted/40">
        <span>Pessoa</span><span>Horas reais x previstas</span><span className="text-right">Custo/h real</span><span className="text-right">Custo no mês</span>
      </div>
      <ul className="divide-y text-sm">
        {people.map((p) => {
          const planned = Number(p.hours) || 0;
          const actual = Number(p.actual_hours ?? 0) || 0;
          const pct = planned > 0 ? Math.round((actual / planned) * 100) : null;
          const d = dedicationLabel(ex, p.user_id, month, p.kind, p.share);
          const over = planned > 0 && actual > planned;
          const width = planned > 0 ? Math.min(100, (actual / planned) * 100) : 0;
          return (
            <li key={p.user_id} className="grid grid-cols-2 md:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)_6rem_7rem] items-center gap-x-4 gap-y-2 px-4 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0 col-span-2 md:col-span-1">
                <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{initials(p.name)}</span>
                <div className="min-w-0">
                  <p className="truncate font-medium leading-tight">{p.name}</p>
                  <p className={cn("text-xs", p.kind ? "text-muted-foreground" : "text-primary")}>{kindLabel(p.kind)}
                    {d !== "Compartilhado" && d !== "Não se aplica" && (() => { const e = ex.get(p.user_id);
                      return (
                        <span title={e ? `Dedicação integral desde ${mmyy(e.from)}${e.note ? ` · Base: ${e.note}` : ""}` : "100% do custo desta pessoa está em outro projeto"}
                          className={cn("ml-1.5 rounded-full px-1.5 py-px text-[10px] font-semibold", d === "Exclusivo" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
                          {d}{e && d === "Exclusivo" ? ` desde ${mmyy(e.from)}` : ""}</span>); })()}
                  </p>
                  {roster?.exits.has(p.user_id) && !roster.members.has(p.user_id) && (
                    <span className="mt-0.5 mr-1 inline-block rounded-full bg-muted px-1.5 py-px text-[10px] font-semibold text-muted-foreground" title={roster.exits.get(p.user_id)!.reason ?? undefined}>
                      Saiu em {brDate(roster.exits.get(p.user_id)!.leftOn)}</span>)}
                  {onRemove && roster?.members.has(p.user_id) && (
                    <button type="button" onClick={() => onRemove({ userId: p.user_id, name: p.name })}
                      className="mt-0.5 mr-1 inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-px text-[11px] font-medium text-muted-foreground hover:border-destructive/50 hover:text-destructive">
                      <UserMinus className="h-3 w-3" />Remover do projeto</button>)}
                  {p.missing_cost && <span className="mt-0.5 inline-block rounded-full bg-destructive/10 px-1.5 py-px text-[10px] font-semibold text-destructive">Sem custo cadastrado</span>}
                  {d === "Exclusivo" && p.cost != null && (
                    <p className="text-[11px] text-muted-foreground">100% do custo neste projeto</p>)}
                  {ex.get(p.user_id)?.note && <p className="truncate text-[11px] text-muted-foreground">Base: {ex.get(p.user_id)!.note}</p>}
                </div>
              </div>
              <div className="col-span-2 md:col-span-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                  <span><span className="font-semibold text-foreground">{fmtHours(actual)}</span><span className="text-muted-foreground"> / {fmtHours(planned)}</span></span>
                  <span className={cn("font-medium", over ? "text-destructive" : "text-muted-foreground")}>{pct == null ? "—" : `${pct}%`}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0} aria-label={`Horas reais de ${p.name}`}>
                  <div className={cn("h-full rounded-full", over ? "bg-destructive" : "bg-primary")} style={{ width: `${width}%` }} />
                </div>
              </div>
              <span className="tabular-nums text-left md:text-right text-muted-foreground" title="Custo atribuído ÷ horas realizadas">{p.cost == null ? "—" : actual > 0 ? `${brl(Number(p.cost) / actual)}/h real` : "sem horas"}</span>
              <span className={cn("tabular-nums text-right font-semibold", p.kind === "internal" && p.cost == null && "text-primary")}>{p.kind !== "internal" ? "Não se aplica" : p.cost == null ? "Sem custo" : brl(Number(p.cost))}</span>
              {d === "Compartilhado" && (p.projects_count ?? 0) > 1 && (() => {
                const f = splitFormula(p.monthly_cost, p.projects_count, p.cost);
                const others = (p.other_projects ?? []).join(", ");
                return (
                  <p className="col-span-2 md:col-span-4 -mt-1 md:pl-[2.625rem] text-[11px] leading-snug text-muted-foreground">
                    {f ? <span className="font-medium tabular-nums text-foreground/80">{splitFormulaText(f, brl, "neste projeto")}</span> : `Custo dividido entre ${p.projects_count} projetos`}
                    {others && <> · também em {others}</>}
                  </p>); })()}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function UnallocatedPeople({ people, onReview }: { people: HoursCostsReport["unallocated_people"]; onReview?: () => void }) {
  if (!people?.length) return null;
  return (
    <section aria-label="Participantes com horas fora da equipe alocada" className="rounded-xl border bg-card overflow-hidden">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <OpsLabel className="text-muted-foreground">Participantes com horas fora da equipe alocada</OpsLabel>
          <p className="mt-1 text-xs text-muted-foreground">As horas entram neste projeto, mas não criam custo nem mudam a divisão de pessoal.</p>
        </div>
        {onReview && <Button type="button" variant="outline" size="sm" className="h-8" onClick={onReview}>Revisar acesso</Button>}
      </header>
      <ul className="divide-y text-sm">
        {people.map((p) => (
          <li key={p.user_id} className="flex items-center gap-3 px-4 py-2.5">
            <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{initials(p.name)}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium leading-tight">{p.name}</p>
              <p className={cn("text-xs", p.kind ? "text-muted-foreground" : "text-primary")}>{kindLabel(p.kind)}</p>
            </div>
            <span className="shrink-0 tabular-nums font-medium">{fmtHours(Number(p.actual_hours) || 0)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
