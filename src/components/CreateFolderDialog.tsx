import { useState, useEffect, useMemo } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ColorPicker } from "@/components/ColorPicker";
import { supabase } from "@/integrations/supabase/client";
import { useFinancePresets } from "@/hooks/useFinancePresets";
import { useTeamPerformances, useTeamPerformanceStaff } from "@/hooks/useTeamPositions";
import { useCanManageFinance } from "@/hooks/useProjectFinance";
import { useClosingHistory } from "@/hooks/useFinance";
import { ProjectImportStep, buildPayload, type ImportDraft, type ImportPayload } from "@/components/finance/import/ProjectImportStep";

export interface ProjectStaff {
  performanceId: string;
  userIds: string[];
  presetId?: string | null;
  proBono?: boolean;
  /** Dados revisados do arquivo importado; gravados logo após criar o projeto. */
  importPayload?: ImportPayload | null;
}

interface CreateFolderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (name: string, color: string, staff?: ProjectStaff) => void;
  initialName?: string;
  initialColor?: string;
  isEditing?: boolean;
  /** Quando informado na criação, a performance e os integrantes passam a ser obrigatórios. */
  teamId?: string | null;
}

export function usePerformanceStaff(teamId: string | null | undefined, performanceId: string) {
  const q = useTeamPerformanceStaff(teamId);
  const data = useMemo(
    () =>
      performanceId
        ? (q.data ?? [])
            .filter((r) => r.performance_id === performanceId)
            .map((r) => ({ userId: r.user_id, name: r.full_name }))
            .sort((a, b) => a.name.localeCompare(b.name))
        : [],
    [q.data, performanceId],
  );
  return { data, isLoading: !!performanceId && q.isLoading };
}

export function CreateFolderDialog({
  open,
  onOpenChange,
  onConfirm,
  initialName = "",
  initialColor = "#6B7280",
  isEditing = false,
  teamId,
}: CreateFolderDialogProps) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);
  const [performanceId, setPerformanceId] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const needsStaff = !isEditing && !!teamId;
  const { data: performances = [], isLoading: perfLoading } = useTeamPerformances(needsStaff ? teamId : null);
  const { data: staff = [], isLoading: staffLoading } = usePerformanceStaff(needsStaff ? teamId : null, needsStaff ? performanceId : "");

  useEffect(() => {
    if (open) {
      setName(initialName);
      setColor(initialColor);
      setPerformanceId("");
      setSelected(new Set());
    }
  }, [open, initialName, initialColor]);

  const { data: presets = [] } = useFinancePresets(needsStaff ? teamId : null);
  const [presetId, setPresetId] = useState("");
  const [proBono, setProBono] = useState(false);
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  useEffect(() => { if (open) { setPresetId(""); setProBono(false); setDraft(null); } }, [open]);
  const { data: canImport } = useCanManageFinance(needsStaff ? teamId! : null);
  const closingQ = useClosingHistory(needsStaff ? teamId! : null, !!draft);
  const effectivePreset = presetId || presets.find((p) => p.is_default)?.id || "";
  const canSubmit = !!name.trim() && (!needsStaff || (!!performanceId && selected.size > 0));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    onConfirm(name.trim(), color, needsStaff ? { performanceId, userIds: [...selected], presetId: effectivePreset || null, proBono,
      importPayload: draft ? buildPayload(draft, (closingQ.data?.periods ?? []).map((p: any) => String(p.competence)), !!effectivePreset).payload : null } : undefined);
    onOpenChange(false);
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) {
        n.delete(id);
      } else {
        n.add(id);
      }
      return n;
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${draft ? "sm:max-w-3xl" : "sm:max-w-[440px]"} max-h-[90dvh] overflow-y-auto`}>
        <DialogHeader>
          <DialogTitle>{isEditing ? "Editar projeto" : "Novo projeto"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="folder-name">Nome</Label>
            <Input
              id="folder-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Projeto Website"
              autoFocus
              maxLength={60}
            />
          </div>
          <ColorPicker value={color} onChange={setColor} label="Cor" />

          {needsStaff && presets.length > 0 && (
            <div className="space-y-2">
              <Label>Perfil financeiro</Label>
              <Select value={effectivePreset} onValueChange={setPresetId}>
                <SelectTrigger aria-label="Perfil financeiro"><SelectValue placeholder="Escolha o perfil" /></SelectTrigger>
                <SelectContent>
                  {presets.map((p) => (<SelectItem key={p.id} value={p.id}>{p.name}{p.is_default ? " · padrão" : ""}</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
          )}

          {needsStaff && canImport && (
            <ProjectImportStep teamId={teamId!} hasPreset={!!effectivePreset} draft={draft} onDraft={setDraft} />
          )}

          {needsStaff && (
            <label className="flex items-start gap-2 rounded-lg border p-3 text-sm cursor-pointer">
              <Checkbox checked={proBono} onCheckedChange={(v) => setProBono(v === true)} aria-label="Projeto pró-bono" className="mt-0.5" />
              <span><span className="font-medium">Projeto pró-bono</span>
                <span className="block text-xs text-muted-foreground">Não recebe parte dos custos fixos, operacionais e administrativos da equipe.</span></span>
            </label>
          )}

          {needsStaff && (
            <>
              <div className="space-y-2">
                <Label>Performance que atua no projeto *</Label>
                <Select
                  value={performanceId}
                  onValueChange={(v) => {
                    setPerformanceId(v);
                    setSelected(new Set());
                  }}
                >
                  <SelectTrigger aria-label="Performance">
                    <SelectValue placeholder={perfLoading ? "Carregando..." : "Escolha a performance"} />
                  </SelectTrigger>
                  <SelectContent>
                    {performances.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <span className="inline-flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                          {p.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!perfLoading && performances.length === 0 && (
                  <p className="text-xs text-destructive">
                    Nenhuma performance criada. Crie uma em Equipe → Performances antes de criar o projeto.
                  </p>
                )}
              </div>

              {performanceId && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Integrantes do projeto *</Label>
                    <span className="text-xs text-muted-foreground">{selected.size} selecionado(s)</span>
                  </div>
                  <p className="text-xs text-muted-foreground">O custo hora/homem de quem você marcar entra no projeto.</p>
                  <ul className="max-h-48 overflow-y-auto rounded-lg border divide-y">
                    {staffLoading && <li className="p-3 text-sm text-muted-foreground">Carregando...</li>}
                    {!staffLoading && staff.length === 0 && (
                      <li className="p-3 text-sm text-destructive">Essa performance não tem membros.</li>
                    )}
                    {staff.map((m) => (
                      <li key={m.userId}>
                        <label className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-muted/50">
                          <Checkbox checked={selected.has(m.userId)} onCheckedChange={() => toggle(m.userId)} />
                          <span className="text-sm">{m.name}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {isEditing ? "Salvar" : draft ? "Criar e confirmar importação" : "Criar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
