// Acesso ao projeto: integrantes da performance escolhida (contam no custo hora/homem)
// e compartilhamento externo somente leitura. Só o proprietário do projeto altera.
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Lock, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useTeamMembers } from "@/hooks/useTeamMembers";
import { useTeamPerformances } from "@/hooks/useTeamPositions";
import { usePerformanceStaff } from "@/components/CreateFolderDialog";
import type { FolderPermission } from "@/hooks/useDemandFolders";
import { toast } from "sonner";

type Excl = { from: string; note: string };

interface FolderShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folderId: string;
  folderName: string;
  teamId: string | null;
  sharedWith: { user_id: string; shared_at: string; permission: FolderPermission }[];
}

export function FolderShareDialog({ open, onOpenChange, folderId, folderName, teamId, sharedWith }: FolderShareDialogProps) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { data: members = [] } = useTeamMembers(teamId);
  const { data: performances = [] } = useTeamPerformances(teamId);
  const { data: project } = useQuery({
    queryKey: ["project-staff", folderId, user?.id],
    enabled: open,
    queryFn: async () => {
      const [{ data: p, error }, { data: pm, error: e2 }, { data: manage }] = await Promise.all([
        supabase.from("projects").select("created_by, performance_id").eq("id", folderId).maybeSingle(),
        (supabase.from("project_members") as any).select("user_id, is_exclusive, exclusive_from, exclusive_note").eq("project_id", folderId),
        (supabase as any).rpc("can_manage_project", { _user_id: user?.id, _project_id: folderId }),
      ]);
      if (error) throw error;
      if (e2) throw e2;
      return { createdBy: p?.created_by as string, canManage: manage === true, performanceId: (p as any)?.performance_id as string | null, userIds: (pm ?? []).map((r: any) => r.user_id),
        exclusive: new Map<string, Excl>((pm ?? []).filter((r: any) => r.is_exclusive).map((r: any) => [r.user_id, { from: String(r.exclusive_from).substring(0, 7), note: r.exclusive_note ?? "" }])) };
    },
  });
  const isOwner = !!user && (project?.createdBy === user.id || project?.canManage === true);

  const [perf, setPerf] = useState("");
  const [staffSel, setStaffSel] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [excl, setExcl] = useState<Map<string, Excl>>(new Map());
  const { data: staff = [], isLoading: staffLoading } = usePerformanceStaff(teamId, perf);

  useEffect(() => {
    if (!open || !project) return;
    setPerf(project.performanceId ?? "");
    setStaffSel(new Set(project.userIds));
    setExcl(new Map(project.exclusive));
  }, [open, project, sharedWith]);

  const currentPerf = useMemo(() => performances.find((p) => p.id === perf), [performances, perf]);

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, id: string) => {
    const n = new Set(set);
    if (n.has(id)) {
      n.delete(id);
    } else {
      n.add(id);
    }
    setter(n);
  };

  const handleSave = async () => {
    if (perf && staffSel.size === 0) {
      toast.error("Marque ao menos um integrante da performance");
      return;
    }
    setSaving(true);
    try {
      if (perf) {
        // A performance é fixa por projeto; o RPC valida que os integrantes pertencem a ela.
        const { error } = await (supabase as any).rpc("set_project_staff", {
          _project_id: folderId, _performance_id: perf, _user_ids: [...staffSel],
        });
        if (error) throw error;
        // Dedicação integral (1.0-04): grava só o que mudou, para integrantes que continuam no projeto.
        for (const uid of staffSel) {
          const before = project?.exclusive.get(uid); const after = excl.get(uid);
          if (!before && !after) continue;
          if (before && after && before.from === after.from && before.note === after.note) continue;
          if (after && !after.from) throw new Error("EXCLUSIVE_FROM_REQUIRED");
          const { error: e3 } = await (supabase as any).rpc("set_project_member_exclusive", {
            _project_id: folderId, _user_id: uid, _exclusive: !!after, _from: after ? `${after.from}-01` : null, _note: after?.note ?? null,
          });
          if (e3) throw e3;
        }
      }
      qc.invalidateQueries({ queryKey: ["demand-folders"] });
      qc.invalidateQueries({ queryKey: ["project-staff"] });
      qc.invalidateQueries({ queryKey: ["project-staff-all"] });
      toast.success("Acesso do projeto atualizado");
      onOpenChange(false);
    } catch (e: any) {
      const m = String(e?.message ?? "");
      toast.error(m.includes("EXCLUSIVE_CONFLICT") || m.includes("project_members_one_exclusive") ? "Essa pessoa já é exclusiva de outro projeto" : m.includes("EXCLUSIVE_FROM_REQUIRED") ? "Informe desde quando a pessoa é exclusiva" : m.includes("MEMBER_NOT_IN_PERFORMANCE") ? "Algum integrante não faz parte da performance" : m.includes("FORBIDDEN") ? "Só o proprietário do projeto pode alterar o acesso" : "Erro ao salvar acesso");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px] max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Acesso ao projeto</DialogTitle>
          <DialogDescription className="truncate">{folderName}</DialogDescription>
        </DialogHeader>

        {project && !isOwner && (
          <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
            <Lock className="h-4 w-4 shrink-0" /> Só o proprietário do projeto ou o gestor financeiro pode alterar os integrantes.
          </div>
        )}

        <section className="space-y-2">
          <h4 className="flex items-center gap-2 text-sm font-semibold"><Users className="h-4 w-4" /> Performance e integrantes</h4>
          {/* A performance é fixa por projeto (definida na criação): aqui só se exibe; o que muda são os integrantes. */}
          {currentPerf ? (
            <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: currentPerf.color }} />
              <span className="text-sm font-medium">{currentPerf.name}</span>
            </div>
          ) : (
            <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              Este projeto não tem performance definida; os integrantes não podem ser alterados.
            </p>
          )}
          {perf && (
            <ul className="max-h-72 overflow-y-auto rounded-lg border divide-y">
              {staffLoading && <li className="p-3 text-sm text-muted-foreground">Carregando...</li>}
              {!staffLoading && staff.length === 0 && <li className="p-3 text-sm text-muted-foreground">Essa performance não tem membros.</li>}
              {staff.map((m) => { const e = excl.get(m.userId); const on = staffSel.has(m.userId);
                const setE = (v: Excl | null) => {
                  const n = new Map(excl);
                  if (v) {
                    n.set(m.userId, v);
                  } else {
                    n.delete(m.userId);
                  }
                  setExcl(n);
                };
                return (
                <li key={m.userId}>
                  <div className="flex items-center gap-3 px-3 py-2 hover:bg-muted/50">
                    <label className="flex flex-1 items-center gap-3 cursor-pointer min-w-0">
                      <Checkbox checked={on} disabled={!isOwner} onCheckedChange={() => { toggle(staffSel, setStaffSel, m.userId); if (on) setE(null); }} />
                      <span className="truncate text-sm">{m.name}</span>
                    </label>
                    {on && (
                      <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                        Exclusivo
                        <Switch checked={!!e} disabled={!isOwner} aria-label={`Exclusivo deste projeto: ${m.name}`}
                          onCheckedChange={(v) => setE(v ? { from: new Date().toISOString().substring(0, 7), note: "" } : null)} />
                      </label>
                    )}
                  </div>
                  {on && e && (
                    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 px-3 pb-2.5 pl-10">
                      <Input type="month" value={e.from} disabled={!isOwner} aria-label={`Exclusivo desde: ${m.name}`} className="h-8 text-xs"
                        onChange={(ev) => setE({ ...e, from: ev.target.value })} />
                      <Input value={e.note} disabled={!isOwner} placeholder="Base de custo (ex.: CLT 40h, aprovado 11/2026)" aria-label={`Base de custo: ${m.name}`} className="h-8 text-xs"
                        onChange={(ev) => setE({ ...e, note: ev.target.value })} />
                    </div>
                  )}
                </li>); })}
            </ul>
          )}
        </section>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          {isOwner && <Button onClick={handleSave} disabled={saving}>{saving ? "Salvando..." : "Salvar"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
