import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EFFECTIVE_ERROR_TEXT } from "@/lib/finance/projectValidity";
import { HeartHandshake } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CurrencyInput } from "@/components/ui/currency-input";
import { useProjectProBono } from "@/hooks/useProBonoProjects";

/** Estado do projeto como uma lâmpada de painel: aro cheio e halo quando os quadros estão rodando, aro oco quando estão parados. */
export function ProjectStatusBadge({ status, className }: { status?: string | null; className?: string }) {
  const active = (status ?? "active") === "active";
  return (
    <span
      role="status"
      aria-label={active ? "Projeto ativo" : "Projeto inativo"}
      title={active
        ? "Projeto ativo: conta no Painel Financeiro e participa da divisão dos custos da equipe (pró-bono não recebe rateio)"
        : "Projeto inativo: fora do Painel Financeiro e da divisão dos custos desde a inativação; os meses anteriores continuam contando"}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-semibold uppercase leading-none tracking-[0.08em] tabular-nums",
        active ? "border-primary/25 bg-primary/10 text-primary" : "border-border bg-muted/70 text-muted-foreground",
        className)}>
      <span
        aria-hidden
        className={cn("h-2 w-2 rounded-full", active
          ? "bg-primary shadow-[0_0_0_2px_hsl(var(--primary)/0.18)]"
          : "border-[1.5px] border-muted-foreground/55"
        )} />
      {active ? "Ativo" : "Inativo"}
    </span>
  );
}

/** Confirmation dialog that switches a project between active and inactive (server checks owner / project manager). */
export function useProjectStatusToggle(onDone?: () => void) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [target, setTarget] = useState<{ id: string; name: string; status: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const next = target?.status === "inactive" ? "active" : "inactive";
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState("");
  const history = useQuery({
    queryKey: ["project-status-history", target?.id],
    enabled: !!target,
    queryFn: async () => {
      const { data, error } = await supabase.from("project_status_history" as any)
        .select("status, effective_at, changed_at, reason").eq("project_id", target!.id).order("effective_at", { ascending: false }).limit(10);
      if (error) throw error;
      return (data ?? []) as unknown as { status: string; effective_at: string; changed_at: string; reason: string | null }[];
    },
  });
  const openTarget = (t: { id: string; name: string; status: string } | null) => { setDate(today); setReason(""); setTarget(t); };
  const run = async () => {
    if (!target) return;
    setBusy(true);
    const { error } = await supabase.rpc("set_project_status" as any, { _project_id: target.id, _status: next, _effective_date: date || today, _reason: reason || null });
    setBusy(false);
    if (error) {
      const msg = String(error.message);
      const known = (Object.keys(EFFECTIVE_ERROR_TEXT) as (keyof typeof EFFECTIVE_ERROR_TEXT)[]).find((k) => msg.includes(k));
      toast({ title: msg.includes("FORBIDDEN") ? "Só o dono da equipe ou o gestor de projetos pode fazer isso." : known ? EFFECTIVE_ERROR_TEXT[known] : "Não foi possível mudar a situação do projeto.", variant: "destructive" });
      return;
    }
    toast({ title: next === "active" ? "Projeto ativado" : "Projeto inativado" });
    setTarget(null);
    for (const k of [
      "demand-folders", "project-status", "project-status-history", "board-frozen", "finance-table", "project-finance", "project-finance-config",
      "project-finance-overview", "project-hours-costs", "team-projects-setup", "team-projects-finance", "team-projects-hours", "executive-summary",
      "performance-finance", "client-finance", "finance-client-projects", "team-revenue-summary", "plan-vs-actual", "pro-bono-investment", "finance-overview",
    ]) qc.invalidateQueries({ queryKey: [k] });
    onDone?.();
  };
  const dialog = (
    <AlertDialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{next === "inactive" ? `Inativar "${target?.name}"?` : `Ativar "${target?.name}"?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {next === "inactive"
              ? "O projeto sai do Painel Financeiro: a partir da data escolhida deixa de receber custos gerais e, do mês seguinte em diante, faturamento, custos e pessoal dele não contam em nenhum painel. Os meses anteriores continuam como estão. Os quadros ficam somente leitura e os timers param, a não ser que outro projeto ativo use o mesmo quadro."
              : "O projeto volta a contar no Painel Financeiro a partir da data escolhida, recebendo custos gerais proporcionais aos dias ativos, e os quadros voltam a funcionar."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-[10rem_1fr] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="status-date">A partir de</Label>
              <Input id="status-date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="status-reason">Motivo (opcional)</Label>
              <Input id="status-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: contrato pausado" />
            </div>
          </div>
          {!!history.data?.length && (
            <div className="rounded-lg border border-border/60 p-2">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Histórico</p>
              <ul className="max-h-32 space-y-1 overflow-y-auto text-xs">
                {history.data.map((h, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="tabular-nums text-muted-foreground">{h.effective_at.substring(0, 10).split("-").reverse().join("/")}</span>
                    <span className="font-medium">{h.status === "active" ? "Ativado" : "Inativado"}</span>
                    {h.reason && <span className="truncate text-muted-foreground">· {h.reason}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={(e) => { e.preventDefault(); run(); }} disabled={busy}>{next === "inactive" ? "Inativar projeto" : "Ativar projeto"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { open: openTarget, dialog };
}

export function ProjectStatusButton({ project, onDone }: { project: { id: string; name: string; status?: string | null }; onDone?: () => void }) {
  const { open, dialog } = useProjectStatusToggle(onDone);
  const active = (project.status ?? "active") === "active";
  return (
    <>
      <div className="flex shrink-0 items-center gap-2.5 rounded-lg border border-border/60 px-3 py-1.5">
        <Label htmlFor={`project-status-${project.id}`} className={cn("cursor-pointer text-xs font-medium", active ? "text-primary" : "text-muted-foreground")}>
          {active ? "Ativo" : "Inativo"}
        </Label>
        <Switch
          id={`project-status-${project.id}`}
          aria-label="Projeto ativo"
          title={active ? "Inativar projeto" : "Ativar projeto"}
          checked={active}
          onCheckedChange={() => open({ id: project.id, name: project.name, status: project.status ?? "active" })}
          className="motion-reduce:transition-none [&>span]:motion-reduce:transition-none"
        />
      </div>
      {dialog}
    </>
  );
}

/** Selo discreto de projeto pró-bono (fora da divisão dos custos gerais). */
export function ProBonoBadge({ proBono, className }: { proBono?: boolean | null; className?: string }) {
  if (!proBono) return null;
  return (
    <span title="Projeto pró-bono: não recebe parte dos custos fixos, operacionais e administrativos"
      className={cn("inline-flex h-5 shrink-0 items-center rounded-full border border-border bg-muted/70 px-2 text-[11px] font-semibold uppercase leading-none tracking-[0.08em] text-muted-foreground", className)}>
      Pró-bono
    </span>
  );
}

/** Pró-bono: marca, justificativa e verba de marketing (servidor confere dono / gestor de projetos e registra a mudança). */
export function ProjectProBonoButton({ project }: { project: { id: string; name: string; is_pro_bono?: boolean | null } }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const info = useProjectProBono(project.id);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [budget, setBudget] = useState("");
  const [source, setSource] = useState("");
  const on = info.data ? !!info.data.is_pro_bono : !!project.is_pro_bono;
  const openDialog = () => {
    setReason(info.data?.pro_bono_reason ?? "");
    setBudget(info.data?.marketing_budget != null ? String(info.data.marketing_budget) : "");
    setSource(info.data?.marketing_budget_source ?? "");
    setOpen(true);
  };
  const run = async (proBono: boolean) => {
    const amount = Number(budget || 0);
    setBusy(true);
    const { error } = await supabase.rpc("set_project_pro_bono_details" as any, {
      _project_id: project.id, _pro_bono: proBono, _reason: reason || null,
      _budget: proBono && amount > 0 ? amount : null, _budget_source: source || null,
    });
    setBusy(false);
    if (error) {
      toast({ title: String(error.message).includes("FORBIDDEN") ? "Só o dono da equipe ou o gestor de projetos pode fazer isso." : "Não foi possível alterar o projeto.", variant: "destructive" });
      return;
    }
    toast({ title: !proBono ? "Projeto deixou de ser pró-bono" : on ? "Dados do pró-bono salvos" : "Projeto marcado como pró-bono" });
    setOpen(false);
    for (const k of [
      "demand-folders", "finance-table", "project-finance", "project-finance-config", "project-finance-overview",
      "project-pro-bono", "project-hours-costs", "pro-bono-projects", "pro-bono-investment", "team-projects-finance", "team-projects-setup",
      "executive-summary", "performance-finance", "client-finance", "team-revenue-summary", "plan-vs-actual",
    ]) qc.invalidateQueries({ queryKey: [k] });
  };
  return (
    <>
      <button type="button" onClick={openDialog}
        className="flex items-center gap-1.5 p-2 md:px-3 md:py-1.5 rounded-lg border border-border/60 hover:bg-muted/60 transition-colors">
        <HeartHandshake className="h-4 w-4 text-muted-foreground" />
        <span className="hidden md:inline text-xs font-medium text-muted-foreground">{on ? "Pró-bono" : "Marcar pró-bono"}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{on ? `Pró-bono · ${project.name}` : `Marcar "${project.name}" como pró-bono?`}</DialogTitle>
            <DialogDescription>
              Projeto sem receita comercial: horas e custos continuam contando, a margem não se aplica e ele fica fora da divisão dos custos gerais. Contratos, parcelas e meses fechados continuam guardados.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pb-reason">Justificativa (investimento estratégico)</Label>
              <Textarea id="pb-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: parceria institucional, portfólio" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pb-budget">Verba de marketing</Label>
                <CurrencyInput id="pb-budget" value={budget} onValueChange={setBudget} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pb-source">Origem da verba</Label>
                <Input id="pb-source" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Ex.: Marketing 2026" />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">A verba serve só para comparar com o custo do projeto; ela não entra como receita.</p>
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            {on && <Button variant="outline" disabled={busy} onClick={() => run(false)}>Tirar pró-bono</Button>}
            <Button disabled={busy} onClick={() => run(true)}>{on ? "Salvar" : "Marcar pró-bono"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
