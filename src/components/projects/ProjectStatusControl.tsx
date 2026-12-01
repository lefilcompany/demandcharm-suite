import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { HeartHandshake, Power } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

/** Estado do projeto como uma lâmpada de painel: aro cheio e halo quando os quadros estão rodando, aro oco quando estão parados. */
export function ProjectStatusBadge({ status, className }: { status?: string | null; className?: string }) {
  const active = (status ?? "active") === "active";
  return (
    <span
      role="status"
      aria-label={active ? "Projeto ativo" : "Projeto inativo"}
      title={active
        ? "Quadros funcionando e o projeto participa da divisão dos custos da equipe"
        : "Quadros somente leitura para todos e fora da divisão dos custos da equipe"}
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
  const run = async () => {
    if (!target) return;
    setBusy(true);
    const { error } = await supabase.rpc("set_project_status" as any, { _project_id: target.id, _status: next });
    setBusy(false);
    if (error) {
      toast({ title: String(error.message).includes("FORBIDDEN") ? "Só o dono da equipe ou o gestor de projetos pode fazer isso." : "Não foi possível mudar a situação do projeto.", variant: "destructive" });
      return;
    }
    // O controle financeiro acompanha a situação do projeto.
    await supabase.from("projects").update({ finance_enabled: next === "active" }).eq("id", target.id);
    toast({ title: next === "active" ? "Projeto ativado" : "Projeto inativado" });
    setTarget(null);
    for (const k of ["demand-folders", "project-status", "board-frozen", "finance-table", "project-finance", "project-finance-config"]) qc.invalidateQueries({ queryKey: [k] });
    onDone?.();
  };
  const dialog = (
    <AlertDialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{next === "inactive" ? `Inativar "${target?.name}"?` : `Ativar "${target?.name}"?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {next === "inactive"
              ? "Os quadros do projeto ficam somente leitura para todos: não será possível criar demandas, abrir solicitações, mudar etapas nem contar tempo. Timers em andamento serão parados, e o projeto recebe custos da equipe só pelos dias em que esteve ativo no mês. Quadros que também estão em outro projeto ativo continuam funcionando."
              : "Os quadros voltam a funcionar normalmente e o projeto volta a dividir os custos da equipe, proporcional aos dias ativos no mês."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={(e) => { e.preventDefault(); run(); }} disabled={busy}>{next === "inactive" ? "Inativar projeto" : "Ativar projeto"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { open: setTarget, dialog };
}

export function ProjectStatusButton({ project, onDone }: { project: { id: string; name: string; status?: string | null }; onDone?: () => void }) {
  const { open, dialog } = useProjectStatusToggle(onDone);
  const active = (project.status ?? "active") === "active";
  return (
    <>
      <button
        type="button"
        onClick={() => open({ id: project.id, name: project.name, status: project.status ?? "active" })}
        className="flex items-center gap-1.5 p-2 md:px-3 md:py-1.5 rounded-lg border border-border/60 hover:bg-muted/60 transition-colors"
      >
        <Power className="h-4 w-4 text-muted-foreground" />
        <span className="hidden md:inline text-xs font-medium text-muted-foreground">{active ? "Inativar projeto" : "Ativar projeto"}</span>
      </button>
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

/** Liga/desliga pró-bono (servidor confere dono / gestor de projetos e registra a mudança). */
export function ProjectProBonoButton({ project }: { project: { id: string; name: string; is_pro_bono?: boolean | null } }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const on = !!project.is_pro_bono;
  const run = async () => {
    setBusy(true);
    const { error } = await supabase.rpc("set_project_pro_bono" as any, { _project_id: project.id, _pro_bono: !on });
    setBusy(false);
    if (error) {
      toast({ title: String(error.message).includes("FORBIDDEN") ? "Só o dono da equipe ou o gestor de projetos pode fazer isso." : "Não foi possível alterar o projeto.", variant: "destructive" });
      return;
    }
    toast({ title: on ? "Projeto deixou de ser pró-bono" : "Projeto marcado como pró-bono" });
    setOpen(false);
    for (const k of ["demand-folders", "finance-table", "project-finance", "project-finance-config"]) qc.invalidateQueries({ queryKey: [k] });
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 p-2 md:px-3 md:py-1.5 rounded-lg border border-border/60 hover:bg-muted/60 transition-colors">
        <HeartHandshake className="h-4 w-4 text-muted-foreground" />
        <span className="hidden md:inline text-xs font-medium text-muted-foreground">{on ? "Tirar pró-bono" : "Marcar pró-bono"}</span>
      </button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{on ? `"${project.name}" deixa de ser pró-bono?` : `Marcar "${project.name}" como pró-bono?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {on
                ? "O projeto volta a receber parte dos custos fixos, operacionais e administrativos nos meses em aberto."
                : "O projeto deixa de receber parte dos custos fixos, operacionais e administrativos; os demais projetos ativos dividem tudo. Meses já fechados não mudam."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); run(); }} disabled={busy}>{on ? "Tirar pró-bono" : "Marcar pró-bono"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
