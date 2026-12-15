import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { PerfInfo } from "@/lib/finance/performanceRollup";

const ERR: Record<string, string> = {
  FORBIDDEN: "Você não tem permissão para editar este projeto.",
  PERFORMANCE_ALREADY_SET: "Este projeto já tem performance definida.",
  INVALID_PERFORMANCE: "Escolha uma performance desta equipe.",
  NOT_FOUND: "Este projeto não está mais disponível.",
};

interface AssignLegacyPerformanceDialogProps {
  project: { project_id: string; name: string } | null;
  perfs: PerfInfo[];
  onOpenChange: (open: boolean) => void;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

/** Regulariza um projeto antigo sem performance. Trocas posteriores são feitas em Adicionar Participantes. */
export function AssignLegacyPerformanceDialog(props: AssignLegacyPerformanceDialogProps) {
  // A new project (or a closed dialog) starts with a fresh selection and request state.
  return <PerformanceAssignment key={props.project?.project_id ?? "closed"} {...props} />;
}

function PerformanceAssignment({ project, perfs, onOpenChange, isLoading = false, isError = false, onRetry }: AssignLegacyPerformanceDialogProps) {
  const [perf, setPerf] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const qc = useQueryClient();
  const { toast } = useToast();

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const canSave = !isLoading && !isError && perfs.some((p) => p.id === perf);
  const changeOpen = (open: boolean) => {
    if (inFlight.current) return;
    if (!open) setPerf("");
    onOpenChange(open);
  };

  const save = async () => {
    if (!project || !canSave || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("set_project_performance_once", { _project_id: project.project_id, _performance_id: perf });
      if (error) throw error;
      for (const key of ["performance-finance", "executive-summary", "demand-folders"]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      // An operation from an old project/team must not close a newly opened dialog.
      if (!mounted.current) return;
      toast({ title: "Performance definida", description: `${project.name} agora conta em ${perfs.find((p) => p.id === perf)?.name}.` });
      setPerf("");
      onOpenChange(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? "");
      if (message.includes("PERFORMANCE_ALREADY_SET")) {
        void qc.invalidateQueries({ queryKey: ["demand-folders"] });
        void qc.invalidateQueries({ queryKey: ["performance-finance"] });
        void qc.invalidateQueries({ queryKey: ["executive-summary"] });
      }
      if (!mounted.current) return;
      const key = Object.keys(ERR).find((k) => message.includes(k));
      toast({ title: "Performance não definida", description: key ? ERR[key] : "Tente de novo em instantes.", variant: "destructive" });
    } finally {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <Dialog open={!!project} onOpenChange={changeOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Definir performance</DialogTitle>
          <DialogDescription>{project?.name} foi criado antes da escolha obrigatória. O dono da equipe e o gestor financeiro podem trocar a performance depois, em Adicionar Participantes.</DialogDescription>
        </DialogHeader>
        <Select value={perf} onValueChange={setPerf} disabled={saving || isLoading || isError || !perfs.length}>
          <SelectTrigger aria-label="Performance"><SelectValue placeholder="Escolha a performance" /></SelectTrigger>
          <SelectContent>{perfs.map((p) => (
            <SelectItem key={p.id} value={p.id}><span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}</span></SelectItem>
          ))}</SelectContent>
        </Select>
        {isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">Carregando performances…</p>
        ) : isError ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm text-destructive">Não foi possível carregar as performances.</p>
            {onRetry && <Button type="button" variant="outline" size="sm" onClick={onRetry}>Tentar novamente</Button>}
          </div>
        ) : !perfs.length && <p className="text-xs text-muted-foreground">A equipe ainda não tem performances. Crie em Equipe › Performances.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => changeOpen(false)} disabled={saving}>Cancelar</Button>
          <Button onClick={save} disabled={!canSave || saving}>{saving ? "Salvando…" : "Definir performance"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
