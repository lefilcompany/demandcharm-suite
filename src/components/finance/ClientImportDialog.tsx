import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, FileText, Loader2, RotateCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { CONTRACT_KIND_LABEL, type ContractKind } from "@/hooks/useFinanceClients";
import { buildClientInserts, canImport, rowStatus, toImportRows, type ClientImportRow, type ClientRowStatus, type ExistingClient } from "@/lib/finance/clientImport";
import { readClientFile } from "@/lib/finance/clientImportFile";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

const STATUS: Record<ClientRowStatus, { label: string; hint: string; tone: string }> = {
  ok: { label: "Novo", hint: "Será cadastrado.", tone: "border-primary/40 bg-primary/5 text-foreground" },
  name_match: { label: "Nome já existe", hint: "Já há um cliente com este nome. Marque só se for outro cliente.", tone: "border-amber-500/50 bg-amber-500/10 text-foreground" },
  existing: { label: "Já cadastrado", hint: "Este documento já pertence a um cliente da equipe. Não será cadastrado de novo.", tone: "bg-muted text-muted-foreground" },
  repeated: { label: "Repetido no arquivo", hint: "Aparece mais de uma vez no arquivo. Só a primeira linha é cadastrada.", tone: "bg-muted text-muted-foreground" },
  missing_name: { label: "Sem nome", hint: "Informe o nome para cadastrar.", tone: "border-destructive/50 bg-destructive/10 text-destructive" },
};
const GRID = "md:grid md:grid-cols-[1.25rem_minmax(0,1.6fr)_minmax(0,1.1fr)_minmax(0,1fr)_8.5rem_8.5rem] md:items-center md:gap-2";

/** Lê o arquivo, mostra o que foi encontrado para conferência e só então cadastra os clientes marcados. */
export function ClientImportDialog({ teamId, file, existing, segments, onClose, onImported }: {
  teamId: string; file: File | null; existing: ExistingClient[]; segments: string[]; onClose: () => void; onImported: () => void;
}) {
  const { toast } = useToast();
  const [rows, setRows] = useState<ClientImportRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const existingRef = useRef(existing);
  existingRef.current = existing;

  useEffect(() => {
    if (!file) return;
    let live = true;
    setRows(null); setError(null);
    (async () => {
      try {
        const body = await readClientFile(file);
        const { data, error: fnError } = await supabase.functions.invoke("extract-clients-from-document", { body: { team_id: teamId, file_name: file.name, ...body } });
        if (!live) return;
        if (fnError || data?.error) {
          let message: string | undefined = data?.error;
          if (!message) { try { message = (await (fnError as { context?: Response })?.context?.json())?.error; } catch { /* resposta sem corpo legível */ } }
          setError(typeof message === "string" ? message : "Não foi possível ler o arquivo. Tente de novo.");
          return;
        }
        setRows(toImportRows(data?.clients, existingRef.current));
      } catch {
        if (live) setError("Não foi possível abrir o arquivo. Confira se ele não está protegido ou corrompido.");
      }
    })();
    return () => { live = false; };
  }, [file, teamId, attempt]);

  const statuses = useMemo(() => (rows ?? []).map((r, i) => rowStatus(r, i, rows!, existing)), [rows, existing]);
  const built = useMemo(() => buildClientInserts(rows ?? [], existing, teamId), [rows, existing, teamId]);
  const count = built.inserts.length;
  const upd = (i: number, patch: Partial<ClientImportRow>) => setRows((list) => list!.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = async () => {
    if (!count || saving) return;
    setSaving(true);
    const { error: insertError } = await supabase.from("finance_clients").insert(built.inserts);
    setSaving(false);
    if (insertError) {
      toast({ variant: "destructive", title: "Nenhum cliente foi cadastrado", description: insertError.code === "23505" ? "Um dos documentos já pertence a outro cliente da equipe. Confira a lista e tente de novo." : "Tente de novo." });
      return;
    }
    toast({ title: count === 1 ? "1 cliente cadastrado" : `${count} clientes cadastrados` });
    onImported();
  };

  const selectable = statuses.filter(canImport).length;
  return (
    <Dialog open={!!file} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] max-w-5xl flex-col gap-0 p-0">
        <DialogHeader className="space-y-1 border-b px-5 py-4 text-left">
          <DialogTitle>Revisar clientes do arquivo</DialogTitle>
          <DialogDescription className="flex items-center gap-1.5 text-xs">
            <FileText className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{file?.name}</span>
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <div role="alert" className="space-y-3 px-5 py-10 text-center">
            <AlertTriangle className="mx-auto h-6 w-6 text-destructive" />
            <p className="text-sm">{error}</p>
            <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}><RotateCw className="mr-1 h-4 w-4" />Ler de novo</Button>
          </div>
        ) : !rows ? (
          <div role="status" className="space-y-2 px-5 py-12 text-center">
            <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" />
            <p className="text-sm font-medium">Lendo o arquivo…</p>
            <p className="text-xs text-muted-foreground">Pode levar até um minuto. Nada é cadastrado antes da sua conferência.</p>
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-muted-foreground">Nenhum cliente foi encontrado neste arquivo.</p>
        ) : (
          <>
            <p className="border-b bg-muted/40 px-5 py-2.5 text-xs text-muted-foreground">
              <strong className="font-semibold text-foreground">{rows.length} encontrado{rows.length === 1 ? "" : "s"}</strong> · {selectable} pode{selectable === 1 ? "" : "m"} ser cadastrado{selectable === 1 ? "" : "s"}. A leitura é automática e pode errar: confira e corrija cada linha antes de cadastrar.
            </p>
            <div className={cn("hidden border-b px-5 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground", GRID)}>
              <span /><span>Nome</span><span>Documento</span><span>Segmento</span><span>Tipo de contrato</span><span>Situação</span>
            </div>
            <ul aria-label="Clientes encontrados no arquivo" className="min-h-0 flex-1 divide-y overflow-y-auto">
              {rows.map((r, i) => {
                const st = statuses[i], ok = canImport(st), label = r.name || `linha ${i + 1}`;
                return (
                  <li key={r.key} className={cn("space-y-2 px-5 py-3 md:space-y-0", GRID, !(r.include && ok) && "bg-muted/20")}>
                    <Checkbox aria-label={`Cadastrar ${label}`} checked={r.include && ok} disabled={!ok} onCheckedChange={(v) => upd(i, { include: v === true })} />
                    <div className="min-w-0">
                      <Input aria-label={`Nome de ${label}`} maxLength={160} value={r.name} onChange={(e) => upd(i, { name: e.target.value })} className={cn("h-8", st === "missing_name" && "border-destructive/60")} />
                      {r.note && <p className="mt-1 truncate text-[11px] text-muted-foreground" title={r.note}>Obs.: {r.note}</p>}
                    </div>
                    <Input aria-label={`Documento de ${label}`} placeholder="CNPJ/CPF" maxLength={32} value={r.document} onChange={(e) => upd(i, { document: e.target.value })} className="h-8 tabular-nums" />
                    <Input aria-label={`Segmento de ${label}`} placeholder="Sem segmento" list="client-import-segments" maxLength={80} value={r.segment} onChange={(e) => upd(i, { segment: e.target.value })} className="h-8" />
                    <Select value={r.contract_kind ?? "none"} onValueChange={(v) => upd(i, { contract_kind: v === "none" ? null : (v as ContractKind) })}>
                      <SelectTrigger aria-label={`Tipo de contrato de ${label}`} className="h-8"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Não informado</SelectItem>
                        {(Object.keys(CONTRACT_KIND_LABEL) as ContractKind[]).map((k) => <SelectItem key={k} value={k}>{CONTRACT_KIND_LABEL[k]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <span title={STATUS[st].hint} className={cn("inline-flex w-fit items-center rounded-full border px-2 py-0.5 text-[11px] font-medium", STATUS[st].tone)}>{STATUS[st].label}</span>
                  </li>
                );
              })}
            </ul>
            <datalist id="client-import-segments">{segments.map((s) => <option key={s} value={s} />)}</datalist>
          </>
        )}

        <DialogFooter className="items-center gap-2 border-t px-5 py-3 sm:justify-between">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {rows?.length ? (count ? `${count} marcado${count === 1 ? "" : "s"} para cadastro, como cliente${count === 1 ? "" : "s"} ativo${count === 1 ? "" : "s"}.` : "Marque ao menos um cliente para cadastrar.") : ""}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>{rows?.length ? "Cancelar" : "Fechar"}</Button>
            {!!rows?.length && (
              <Button type="button" disabled={!count || saving} onClick={save}>
                {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{count === 1 ? "Cadastrar 1 cliente" : `Cadastrar ${count} clientes`}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
