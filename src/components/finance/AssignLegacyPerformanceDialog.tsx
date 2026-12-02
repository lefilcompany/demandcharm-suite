import { useState } from "react";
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
};

/** Regulariza um projeto antigo sem performance. A escolha é feita uma única vez e fica fixa. */
export function AssignLegacyPerformanceDialog({ project, perfs, onOpenChange }: { project: { project_id: string; name: string } | null; perfs: PerfInfo[]; onOpenChange: (o: boolean) => void }) {
  const [perf, setPerf] = useState("");
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  const { toast } = useToast();

  const save = async () => {
    if (!project || !perf) return;
    setSaving(true);
    const { error } = await supabase.rpc("set_project_performance_once", { _project_id: project.project_id, _performance_id: perf });
    setSaving(false);
    if (error) {
      const key = Object.keys(ERR).find((k) => error.message.includes(k));
      toast({ title: "Performance não definida", description: key ? ERR[key] : "Tente de novo em instantes.", variant: "destructive" });
      return;
    }
    toast({ title: "Performance definida", description: `${project.name} agora conta em ${perfs.find((p) => p.id === perf)?.name}.` });
    qc.invalidateQueries({ queryKey: ["performance-finance"] });
    qc.invalidateQueries({ queryKey: ["executive-summary"] });
    qc.invalidateQueries({ queryKey: ["demand-folders"] });
    setPerf("");
    onOpenChange(false);
  };

  return (
    <Dialog open={!!project} onOpenChange={(o) => { if (!o) setPerf(""); onOpenChange(o); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Definir performance</DialogTitle>
          <DialogDescription>{project?.name} foi criado antes da escolha obrigatória. Depois de definida, a performance fica fixa no projeto.</DialogDescription>
        </DialogHeader>
        <Select value={perf} onValueChange={setPerf}>
          <SelectTrigger aria-label="Performance"><SelectValue placeholder="Escolha a performance" /></SelectTrigger>
          <SelectContent>{perfs.map((p) => (
            <SelectItem key={p.id} value={p.id}><span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}</span></SelectItem>
          ))}</SelectContent>
        </Select>
        {!perfs.length && <p className="text-xs text-muted-foreground">A equipe ainda não tem performances. Crie em Equipe › Performances.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={save} disabled={!perf || saving}>{saving ? "Salvando…" : "Definir performance"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
