// Acesso ao projeto: integrantes da performance do projeto (contam no custo hora/homem).
// Criador e gestor financeiro alteram os integrantes; dono e gestor financeiro trocam a performance.
import { currentMonthSP } from "@/lib/finance/currentMonth";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Lock, Users } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { keepStaffInPerformance } from "@/lib/performances";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useTeamMembers } from "@/hooks/useTeamMembers";
import { useTeamPerformances } from "@/hooks/useTeamPositions";
import { useInvalidateFinance } from "@/hooks/useFinance";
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
  const invalidateFinance = useInvalidateFinance();
  const { data: members = [] } = useTeamMembers(teamId);
  const { data: performances = [] } = useTeamPerformances(teamId);
  const { data: project } = useQuery({
    queryKey: ["project-staff", folderId, user?.id],
    enabled: open,
    queryFn: async () => {
      const [{ data: p, error }, { data: pm, error: e2 }, { data: manage }, { data: info }] = await Promise.all([
        supabase.from("projects").select("created_by, performance_id").eq("id", folderId).maybeSingle(),
        (supabase.from("project_members") as any).select("user_id, is_exclusive, exclusive_from, exclusive_note").eq("project_id", folderId),
        (supabase as any).rpc("can_manage_project", { _user_id: user?.id, _project_id: folderId }),
        (supabase as any).rpc("get_project_performance_info", { _project_id: folderId }),
      ]);
      if (error) throw error;
      if (e2) throw e2;
      return { createdBy: p?.created_by as string, canManage: manage === true,
        canChangePerformance: info?.can_change === true,
        history: ((info?.history ?? []) as { changed_at: string; actor_name: string; from_name: string | null; to_name: string }[]), performanceId: (p as any)?.performance_id as string | null, userIds: (pm ?? []).map((r: any) => r.user_id),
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
  // Trocar a performance é do dono e do gestor financeiro; quem só criou o projeto define a primeira.
  const canPickPerf = isOwner && (project?.canChangePerformance === true || !project?.performanceId);
  const perfChanged = !!project?.performanceId && !!perf && perf !== project.performanceId;
  // Só quem faz parte da performance escolhida fica no projeto.
  const keptIds = useMemo(() => keepStaffInPerformance([...staffSel], staff.map((m) => m.userId)), [staffSel, staff]);
  const leaving = perfChanged && !staffLoading ? (project?.userIds ?? []).filter((id) => !staff.some((m) => m.userId === id)).length : 0;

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
    if (perf && staffLoading) return;
    if (perf && keptIds.length === 0) {
      toast.error("Marque ao menos um integrante da performance");
      return;
    }
    setSaving(true);
    try {
      if (perf) {
        // O RPC valida que os integrantes pertencem à performance e registra a troca no histórico.
        const { error } = await (supabase as any).rpc("set_project_staff", {
          _project_id: folderId, _performance_id: perf, _user_ids: keptIds,
        });
        if (error) throw error;
        // Dedicação integral (1.0-04): grava só o que mudou, para integrantes que continuam no projeto.
        for (const uid of keptIds) {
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
      invalidateFinance();
      if (perfChanged || !project?.performanceId) {
        for (const key of ["performance-finance", "executive-summary", "team-projects-setup", "pro-bono-investment", "allocated-people"]) {
          qc.invalidateQueries({ queryKey: [key] });
        }
      }
      toast.success("Acesso do projeto atualizado");
      onOpenChange(false);
    } catch (e: any) {
      const m = String(e?.message ?? "");
      toast.error(m.includes("EXCLUSIVE_CONFLICT") || m.includes("project_members_one_exclusive") ? "Essa pessoa já é exclusiva de outro projeto" : m.includes("EXCLUSIVE_FROM_REQUIRED") ? "Informe desde quando a pessoa é exclusiva" : m.includes("MEMBER_NOT_IN_PERFORMANCE") ? "Algum integrante não faz parte da performance" : m.includes("PERFORMANCE_CHANGE_FORBIDDEN") ? "Só o dono da equipe ou o gestor financeiro pode trocar a performance" : m.includes("FORBIDDEN") ? "Só o proprietário do projeto pode alterar o acesso" : "Erro ao salvar acesso");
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
          {canPickPerf ? (
            <Select value={perf} onValueChange={setPerf} disabled={saving || !performances.length}>
              <SelectTrigger aria-label="Performance do projeto"><SelectValue placeholder="Escolha a performance" /></SelectTrigger>
              <SelectContent>{performances.map((p) => (
                <SelectItem key={p.id} value={p.id}><span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />{p.name}</span></SelectItem>
              ))}</SelectContent>
            </Select>
          ) : currentPerf ? (
            <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: currentPerf.color }} />
              <span className="text-sm font-medium">{currentPerf.name}</span>
            </div>
          ) : (
            <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              Este projeto não tem performance definida; os integrantes não podem ser alterados.
            </p>
          )}
          {isOwner && project?.performanceId && !project.canChangePerformance && (
            <p className="text-xs text-muted-foreground">Só o dono da equipe ou o gestor financeiro troca a performance.</p>
          )}
          {perfChanged && (
            <p role="status" className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs text-foreground">
              Ao salvar, o projeto inteiro passa a contar em <strong>{currentPerf?.name}</strong> na visão por performance, inclusive os meses anteriores.
              {leaving > 0 && ` ${leaving} integrante${leaving === 1 ? "" : "s"} de fora dessa performance ${leaving === 1 ? "sai" : "saem"} do projeto.`}
              {" "}Marque quem vai atuar nele.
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
                          onCheckedChange={(v) => setE(v ? { from: currentMonthSP(), note: "" } : null)} />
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

        {!!project?.history.length && (
          <section className="space-y-1.5" aria-label="Histórico de performance">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Histórico de performance</h4>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {project.history.map((h) => (
                <li key={h.changed_at}>
                  <span className="tabular-nums">{new Date(h.changed_at).toLocaleDateString("pt-BR")}</span>
                  {" · "}
                  <span className="text-foreground">{h.from_name ? `${h.from_name} → ${h.to_name}` : `Definida como ${h.to_name}`}</span>
                  {" · "}{h.actor_name}
                </li>
              ))}
            </ul>
          </section>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          {isOwner && <Button onClick={handleSave} disabled={saving || (!!perf && staffLoading)}>{saving ? "Salvando..." : "Salvar"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
