import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, FileUp, Pencil, Plus, RotateCw, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { CONTRACT_KIND_LABEL, useFinanceClients, type ContractKind, type FinanceClient } from "@/hooks/useFinanceClients";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { ClientImportDialog } from "@/components/finance/ClientImportDialog";
import { CLIENT_IMPORT_ACCEPT, fileProblem } from "@/lib/finance/clientImportFile";
import { ClientAddressFields } from "@/components/finance/ClientAddressFields";
import { addressForSave, addressInputFromClient, emptyClientAddress, formatClientAddress, postalCodeDigits, type ClientAddressInput } from "@/lib/finance/clientAddress";

const SEGMENT_SUGGESTIONS = ["Varejo", "Saúde", "Educação", "Tecnologia", "Indústria", "Serviços", "Construção", "Alimentação", "Turismo", "Financeiro"];

type ProjectRow = { id: string; name: string; client_id: string | null; status: string | null };
type Form = ClientAddressInput & { id?: string; name: string; document: string; note: string; segment: string; is_active: boolean; contract_kind: ContractKind | null };
const empty: Form = { ...emptyClientAddress, name: "", document: "", note: "", segment: "", is_active: true, contract_kind: null };

/** Gestão completa de clientes: cadastro, ativação e vínculo de cada projeto a um único cliente. */
export function ClientsManager({ teamId, canEdit }: { teamId: string; canEdit: boolean }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const clients = useFinanceClients(teamId);
  const projects = useQuery({
    queryKey: ["finance-client-projects", teamId, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("projects").select("id, name, client_id, status").eq("team_id", teamId).order("name");
      if (error) throw error;
      return (data ?? []) as ProjectRow[];
    },
  });
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const segments = useMemo(() => [...new Set([...SEGMENT_SUGGESTIONS, ...(clients.data ?? []).map((c) => c.segment).filter(Boolean) as string[]])], [clients.data]);
  const pickFile = (file: File | null | undefined) => {
    if (fileInput.current) fileInput.current.value = "";
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) { toast({ variant: "destructive", title: "Arquivo não aceito", description: problem }); return; }
    setImportFile(file);
  };

  const byClient = useMemo(() => {
    const m = new Map<string, ProjectRow[]>();
    (projects.data ?? []).forEach((p) => { if (p.client_id) m.set(p.client_id, [...(m.get(p.client_id) ?? []), p]); });
    return m;
  }, [projects.data]);
  const list = (clients.data ?? []).filter((c) => {
    const q = search.trim().toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || (c.document ?? "").toLowerCase().includes(q) || (c.segment ?? "").toLowerCase().includes(q);
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["project-client-options", teamId] }); qc.invalidateQueries({ queryKey: ["team-projects-setup", teamId] }); qc.invalidateQueries({ queryKey: ["finance-clients", teamId] }); qc.invalidateQueries({ queryKey: ["finance-client-projects", teamId] }); qc.invalidateQueries({ queryKey: ["client-finance", teamId] }); };

  const save = async () => {
    if (!form || !form.name.trim()) return;
    const cep = postalCodeDigits(form.postal_code);
    if (cep && cep.length !== 8) {
      toast({ variant: "destructive", title: "Confira o CEP", description: "Informe os 8 números do CEP ou deixe o campo em branco." });
      return;
    }
    setSaving(true);
    const row = { name: form.name.trim(), document: form.document.trim() || null, note: form.note.trim() || null, segment: form.segment.trim() || null, ...addressForSave(form), is_active: form.is_active, contract_kind: form.contract_kind, updated_at: new Date().toISOString() };
    const { error } = form.id
      ? await supabase.from("finance_clients").update(row).eq("id", form.id).eq("team_id", teamId)
      : await supabase.from("finance_clients").insert({ ...row, team_id: teamId });
    setSaving(false);
    if (error) {
      toast({ variant: "destructive", title: "Não foi possível salvar o cliente", description: error.code === "23505" ? "Já existe um cliente com esse documento na equipe." : "Tente de novo." });
      return;
    }
    toast({ title: form.id ? "Cliente atualizado" : "Cliente criado" });
    setForm(null); refresh();
  };
  const setClient = async (projectId: string, clientId: string | null) => {
    const { error } = await supabase.rpc("set_project_client", { _project_id: projectId, _client_id: clientId });
    if (error) { toast({ variant: "destructive", title: "Não foi possível definir o cliente" }); return; }
    refresh();
  };

  if (clients.isError || projects.isError)
    return (
      <div className="rounded-xl border p-6 text-center space-y-2">
        <p className="text-sm">Não foi possível carregar os clientes.</p>
        <Button size="sm" variant="outline" onClick={() => { clients.refetch(); projects.refetch(); }}><RotateCw className="h-4 w-4 mr-1" />Tentar de novo</Button>
      </div>
    );
  if (clients.isLoading || projects.isLoading) return <div className="space-y-3"><Skeleton className="h-48" /><Skeleton className="h-40" /></div>;

  const active = (clients.data ?? []).filter((c) => c.is_active);
  const without = (projects.data ?? []).filter((p) => !p.client_id);

  return (
    <div className="space-y-4">
      <section className="rounded-xl border bg-card overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 px-4 pt-4 pb-3">
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold">Clientes</h3>
            <p className="text-xs text-muted-foreground">{clients.data!.length} cadastrado{clients.data!.length === 1 ? "" : "s"} · {without.length} projeto{without.length === 1 ? "" : "s"} sem cliente</p>
          </div>
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input aria-label="Buscar cliente" placeholder="Nome, documento ou segmento" value={search} onChange={(e) => setSearch(e.target.value)} className="h-9 w-60 pl-8" />
          </div>
          {canEdit && <Button size="sm" onClick={() => setForm(empty)}><Plus className="h-4 w-4 mr-1" />Novo cliente</Button>}
        </header>
        {canEdit && (
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files?.[0]); }}
            className={cn("mx-4 mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 transition-colors", dragging ? "border-primary bg-primary/10" : "border-primary/40 bg-primary/[0.04]")}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><FileUp className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-medium">Cadastrar clientes a partir de um arquivo</p>
              <p className="text-xs text-muted-foreground">Arraste um PDF, CSV, XLSX ou DOCX de até 10 MB. Você confere a lista antes de qualquer cadastro.</p>
            </div>
            <input ref={fileInput} type="file" className="sr-only" tabIndex={-1} aria-label="Arquivo com clientes" accept={CLIENT_IMPORT_ACCEPT} onChange={(e) => pickFile(e.target.files?.[0])} />
            <Button type="button" size="sm" variant="outline" onClick={() => fileInput.current?.click()}>Escolher arquivo</Button>
          </div>
        )}
        {list.length === 0 ? (
          <p className="border-t px-4 py-8 text-center text-sm text-muted-foreground">{search ? "Nenhum cliente encontrado." : "Nenhum cliente cadastrado ainda."}</p>
        ) : (
          <ul className="divide-y border-t">
            {list.map((c) => {
              const ps = byClient.get(c.id) ?? [];
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary"><Building2 className="h-4 w-4" /></span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={cn("text-sm font-medium truncate", !c.is_active && "text-muted-foreground")}>{c.name}</span>
                      {c.segment && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">{c.segment}</span>}
                      {c.contract_kind && <span className="rounded-full border border-primary/40 bg-primary/5 px-2 py-0.5 text-[11px] font-medium">{CONTRACT_KIND_LABEL[c.contract_kind]}</span>}
                      {!c.is_active && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Inativo</span>}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">{c.document || "Sem documento"}{ps.length ? "" : " · sem projetos"}</p>
                    {formatClientAddress(c) && <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={formatClientAddress(c)}>{formatClientAddress(c)}</p>}
                    {ps.length > 0 && (
                      <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label={`Projetos de ${c.name}`}>
                        {ps.map((p) => (
                          <li key={p.id}>
                            <Link to={`/app/projects/${p.id}/finance`} title="Abrir o faturamento deste projeto"
                              className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors hover:border-primary hover:text-primary", p.status === "inactive" && "text-muted-foreground")}>
                              {p.name}{p.status === "inactive" && " · inativo"}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <span className="text-xs tabular-nums text-muted-foreground">{ps.length} projeto{ps.length === 1 ? "" : "s"}</span>
                  {canEdit && <Button size="sm" variant="ghost" className="h-8" aria-label={`Editar ${c.name}`} onClick={() => setForm({ ...addressInputFromClient(c), id: c.id, name: c.name, document: c.document ?? "", note: c.note ?? "", segment: c.segment ?? "", is_active: c.is_active, contract_kind: c.contract_kind })}><Pencil className="h-4 w-4" /></Button>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-xl border bg-card overflow-hidden">
        <header className="px-4 pt-4 pb-3">
          <h3 className="text-sm font-semibold">Projetos e clientes</h3>
          <p className="text-xs text-muted-foreground">Um cliente pode ter vários projetos (produtos), cada um com o próprio faturamento. Cada projeto pertence a um único cliente; o motor do projeto não muda.</p>
        </header>
        {projects.data!.length === 0 ? <p className="border-t px-4 py-6 text-center text-sm text-muted-foreground">Esta equipe ainda não tem projetos.</p> : (
          <ul className="divide-y border-t">
            {projects.data!.map((p) => {
              const cur = clients.data!.find((c) => c.id === p.client_id);
              return (
                <li key={p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="flex-1 truncate">{p.name}{p.status === "inactive" && <span className="ml-2 text-xs text-muted-foreground">inativo</span>}</span>
                  {canEdit ? (
                    <Select value={p.client_id ?? "none"} onValueChange={(v) => setClient(p.id, v === "none" ? null : v)}>
                      <SelectTrigger aria-label={`Cliente de ${p.name}`} className="h-8 w-56"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Sem cliente</SelectItem>
                        {[...active, ...(cur && !cur.is_active ? [cur] : [])].map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : <span className={cn("text-xs", !cur && "text-muted-foreground")}>{cur?.name ?? "Sem cliente"}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
          <DialogHeader><DialogTitle>{form?.id ? "Editar cliente" : "Novo cliente"}</DialogTitle></DialogHeader>
          {form && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
              <label className="block space-y-1.5 text-xs text-muted-foreground">Nome<Input aria-label="Nome do cliente" required maxLength={160} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label className="block space-y-1.5 text-xs text-muted-foreground">Documento (CNPJ/CPF, opcional)<Input aria-label="Documento" maxLength={32} value={form.document} onChange={(e) => setForm({ ...form, document: e.target.value })} /></label>
              <label className="block space-y-1.5 text-xs text-muted-foreground">Segmento (opcional)<Input aria-label="Segmento do cliente" list="client-segments" maxLength={80} placeholder="Ex.: Varejo, Saúde" value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })} /><datalist id="client-segments">{segments.map(segment => <option key={segment} value={segment} />)}</datalist><span>Escolha uma sugestão ou informe outro segmento.</span></label>
              <div className="space-y-1.5">
                <span id="client-kind-label" className="text-xs text-muted-foreground">Tipo de contrato</span>
                <div role="radiogroup" aria-labelledby="client-kind-label" className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1">
                  {(Object.keys(CONTRACT_KIND_LABEL) as ContractKind[]).map((k) => (
                    <button key={k} type="button" role="radio" aria-checked={form.contract_kind === k}
                      onClick={() => setForm({ ...form, contract_kind: form.contract_kind === k ? null : k })}
                      className={cn("h-8 rounded-full text-xs font-medium transition-colors", form.contract_kind === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{CONTRACT_KIND_LABEL[k]}</button>
                  ))}
                </div>
              </div>
              <ClientAddressFields value={form} onChange={(address) => setForm({ ...form, ...address })} />
              <label className="block space-y-1.5 text-xs text-muted-foreground">Observação<Textarea aria-label="Observação" maxLength={500} rows={3} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
              <label className="flex items-center justify-between text-sm">Cliente ativo<Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} /></label>
              <DialogFooter><Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancelar</Button><Button type="submit" disabled={saving || !form.name.trim()}>Salvar</Button></DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      {canEdit && (
        <ClientImportDialog teamId={teamId} file={importFile} existing={clients.data ?? []} segments={segments}
          onClose={() => setImportFile(null)} onImported={() => { setImportFile(null); refresh(); }} />
      )}
    </div>
  );
}

export type { FinanceClient };
