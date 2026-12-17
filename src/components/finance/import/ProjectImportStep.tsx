import { currentMonthSP } from "@/lib/finance/currentMonth";
import { useMemo, useRef, useState } from "react";
import { FileUp, Loader2, X, AlertTriangle, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useClosingHistory, useMemberRates } from "@/hooks/useFinance";
import { formatBRL } from "@/lib/finance/engine";
import { splitContract, type ContractUnit } from "@/lib/finance/revenueContract";
import { asCategory, isClosedMonth, matchPerson, parseDate, parseMoney, parsePct, toMonth, type DirectCat } from "@/lib/finance/importParse";

type Member = { id: string; full_name: string | null };
interface Contract { include: boolean; total: string; start: string; duration: string; unit: ContractUnit; description: string; installments: { competence: string; amount: number }[] }
interface Cost { include: boolean; description: string; amount: string; competence: string; category: DirectCat; supplier: string }
interface Person { include: boolean; name: string; userId: string; salary: string; charges: string; benefits: string; hours: string; validFrom: string }
interface Params { include: boolean; tax: string; variable: string; margin: string }
export interface ImportDraft { /** Projeto sem quadro: custos diretos não podem ser gravados. */ costsBlocked?: boolean; contract: Contract | null; costs: Cost[]; people: Person[]; params: Params | null; members: Member[]; fileName: string }

export interface ImportPayload {
  contract: { total: number; start: string; duration: number; unit: ContractUnit; description: string; installments: { competence: string; amount: number }[] } | null;
  costs: { description: string; amount: number; competence: string; category: DirectCat; supplier: string }[];
  people: { user_id: string; salary: number; charges: number; benefits: number; productive_hours: number; valid_from: string }[];
  params: { valid_from: string; tax_rate: number; variable_rate: number; margin_target: number } | null;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const CAT_LABEL: Record<DirectCat, string> = { tecnologia: "Tecnologia", terceiros: "Terceiros", viagens: "Viagens", eventos: "Eventos", materiais: "Materiais", outros: "Outros" };

async function readFile(file: File): Promise<{ text?: string; pdf_base64?: string }> {
  const n = file.name.toLowerCase();
  if (n.endsWith(".pdf")) {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { pdf_base64: btoa(bin) };
  }
  if (n.endsWith(".xlsx") || n.endsWith(".xls")) {
    const XLSX = await import("xlsx");
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    return { text: wb.SheetNames.map((sh) => `# Aba ${sh}\n${XLSX.utils.sheet_to_csv(wb.Sheets[sh], { FS: ";" })}`).join("\n\n") };
  }
  return { text: await file.text() };
}

function toDraft(x: any, members: Member[], fileName: string): ImportDraft {
  const c = x?.contract;
  const contract: Contract | null = c && (c.total || (c.installments ?? []).length)
    ? { include: true, total: s(c.total), start: parseDate(c.start) ?? "", duration: s(c.duration), unit: (c.unit ?? "months") as ContractUnit, description: s(c.description),
        installments: (c.installments ?? []).map((i: any) => ({ competence: toMonth(i.competence) ?? "", amount: parseMoney(i.amount) ?? 0 })).filter((i: any) => i.competence && i.amount > 0) }
    : null;
  const costs = (x?.costs ?? []).map((r: any) => ({ include: false, description: s(r.description), amount: s(parseMoney(r.amount) ?? ""), competence: (toMonth(r.competence) ?? "").substring(0, 7), category: asCategory(r.category), supplier: s(r.supplier) }));
  const people = (x?.people ?? []).map((r: any) => {
    const userId = matchPerson(r.name, members) ?? "";
    return { include: !!userId, name: s(r.name), userId, salary: s(parseMoney(r.salary) ?? ""), charges: s(parseMoney(r.charges) ?? 0), benefits: s(parseMoney(r.benefits) ?? 0), hours: s(r.productive_hours ?? 160), validFrom: (parseDate(r.valid_from) ?? new Date().toISOString().substring(0, 8) + "01").substring(0, 7) };
  });
  const p = x?.params;
  const params = p && (p.tax_rate !== null || p.margin_target !== null)
    ? { include: true, tax: s(parsePct(p.tax_rate) ?? ""), variable: s(parsePct(p.variable_rate) ?? 0), margin: s(parsePct(p.margin_target) ?? "") } : null;
  return { costsBlocked: true, contract, costs, people, params, members, fileName };
}

/** Valida e monta o que será gravado. Linhas com problema ficam fora e são contadas em `errors`. */
export function buildPayload(d: ImportDraft, closed: string[], hasPreset: boolean): { payload: ImportPayload; count: number; errors: number } {
  let errors = 0;
  let contract: ImportPayload["contract"] = null;
  if (d.contract?.include) {
    const total = parseMoney(d.contract.total) ?? 0, dur = Number(d.contract.duration) || 0, start = parseDate(d.contract.start);
    const inst = d.contract.installments.length ? d.contract.installments : start ? splitContract(total, start, dur, d.contract.unit) : [];
    const sum = inst.reduce((a, i) => a + i.amount, 0);
    if (!start || !(total > 0) || !inst.length || inst.some((i) => isClosedMonth(i.competence, closed))) errors++;
    else contract = { total: total || sum, start, duration: dur || inst.length, unit: d.contract.unit, description: d.contract.description, installments: inst };
  }
  const costs = d.costs.filter((c) => c.include && !d.costsBlocked).flatMap((c) => {
    const amount = parseMoney(c.amount), comp = toMonth(c.competence);
    if (!c.description.trim() || !amount || amount <= 0 || !comp || isClosedMonth(comp, closed) || (c.category === "terceiros" && !c.supplier.trim())) { errors++; return []; }
    return [{ description: c.description.trim(), amount, competence: comp, category: c.category, supplier: c.supplier }];
  });
  const people = d.people.filter((p) => p.include).flatMap((p) => {
    const vf = toMonth(p.validFrom), salary = parseMoney(p.salary) ?? 0, hours = Number(p.hours);
    const total = salary + (parseMoney(p.charges) ?? 0) + (parseMoney(p.benefits) ?? 0);
    if (!p.userId || !vf || !(total > 0) || !(hours > 0 && hours <= 744) || closed.some((c) => c.substring(0, 7) >= vf.substring(0, 7))) { errors++; return []; }
    return [{ user_id: p.userId, salary, charges: parseMoney(p.charges) ?? 0, benefits: parseMoney(p.benefits) ?? 0, productive_hours: hours, valid_from: vf }];
  });
  let params: ImportPayload["params"] = null;
  if (d.params?.include && hasPreset) {
    const tax = parsePct(d.params.tax), margin = parsePct(d.params.margin), variable = parsePct(d.params.variable) ?? 0;
    const vf = contract?.installments[0]?.competence ?? `${currentMonthSP()}-01`;
    if (tax === null || margin === null) errors++;
    // A tela usa pontos percentuais (14 = 14%); o banco guarda frações (0,14).
    else params = { valid_from: vf, tax_rate: tax / 100, variable_rate: variable / 100, margin_target: margin / 100 };
  }
  const payload = { contract, costs, people, params };
  return { payload, count: (contract ? 1 : 0) + costs.length + people.length + (params ? 1 : 0), errors };
}

export function ProjectImportStep({ teamId, hasPreset, draft, onDraft }: { teamId: string; hasPreset: boolean; draft: ImportDraft | null; onDraft: (d: ImportDraft | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const closing = useClosingHistory(teamId, true);
  const rates = useMemberRates(teamId);
  const closed = useMemo(() => (closing.data?.periods ?? []).map((p: any) => String(p.competence)), [closing.data]);
  const summary = draft ? buildPayload(draft, closed, hasPreset) : null;

  const pick = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) { toast.error("Arquivo maior que 10 MB"); return; }
    setBusy(true);
    try {
      const body = await readFile(file);
      const { data, error } = await supabase.functions.invoke("extract-project-finance-from-document", { body: { team_id: teamId, file_name: file.name, ...body } });
      if (error || data?.error) throw new Error(data?.error || "Falha ao analisar o arquivo");
      const d = toDraft(data.extracted, data.members ?? [], file.name);
      if (!d.contract && !d.costs.length && !d.people.length && !d.params) toast.warning("Nenhum dado financeiro encontrado no arquivo");
      onDraft(d);
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao analisar o arquivo");
    } finally { setBusy(false); if (ref.current) ref.current.value = ""; }
  };
  const set = (patch: Partial<ImportDraft>) => draft && onDraft({ ...draft, ...patch });
  const upd = <T,>(list: T[], i: number, p: Partial<T>) => list.map((r, j) => (j === i ? { ...r, ...p } : r));
  const bad = "border-destructive/60 bg-destructive/5";

  if (!draft) {
    return (
      <div className="rounded-lg border border-dashed p-3 text-sm">
        <input ref={ref} type="file" className="hidden" accept=".csv,.xlsx,.xls,.pdf,.txt" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
        <div className="flex items-center justify-between gap-3">
          <span><span className="font-medium">Importar de arquivo</span>
            <span className="block text-xs text-muted-foreground">CSV, XLSX ou PDF com faturamento, custos, hora/homem e parâmetros. Você revisa antes de gravar.</span></span>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => ref.current?.click()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}{busy ? "Lendo…" : "Escolher"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium truncate">Revisar importação · <span className="text-muted-foreground font-normal">{draft.fileName}</span></span>
        <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label="Descartar importação" onClick={() => onDraft(null)}><X className="h-4 w-4" /></Button>
      </div>

      {draft.contract && (
        <section className="space-y-1.5">
          <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Checkbox checked={draft.contract.include} onCheckedChange={(v) => set({ contract: { ...draft.contract!, include: v === true } })} aria-label="Incluir contrato" />Contrato
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            <Input aria-label="Valor total" value={draft.contract.total} onChange={(e) => set({ contract: { ...draft.contract!, total: e.target.value } })} placeholder="Total" />
            <Input aria-label="Início" type="date" value={draft.contract.start} onChange={(e) => set({ contract: { ...draft.contract!, start: e.target.value } })} />
            <Input aria-label="Duração" value={draft.contract.duration} onChange={(e) => set({ contract: { ...draft.contract!, duration: e.target.value, installments: [] } })} placeholder="Duração" />
            <Select value={draft.contract.unit} onValueChange={(v) => set({ contract: { ...draft.contract!, unit: v as ContractUnit, installments: [] } })}>
              <SelectTrigger aria-label="Unidade"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="days">dias</SelectItem><SelectItem value="months">meses</SelectItem><SelectItem value="years">anos</SelectItem></SelectContent>
            </Select>
          </div>
          {draft.contract.installments.length > 0 && <p className="text-xs text-muted-foreground">{draft.contract.installments.length} parcelas lidas do arquivo · mudar a duração recalcula pelo total.</p>}
        </section>
      )}

      {draft.costs.length > 0 && (
        <section className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Custos diretos</p>
          <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />Custos diretos ficam ligados a um quadro do projeto. Como o projeto ainda não tem quadro, eles não são gravados agora: cadastre-os no financeiro do projeto depois de vincular um quadro.
          </p>
          {draft.costs.map((c, i) => {
            const invalid = c.include && (!c.description.trim() || !(parseMoney(c.amount)! > 0) || !toMonth(c.competence) || isClosedMonth(toMonth(c.competence), closed) || (c.category === "terceiros" && !c.supplier.trim()));
            return (
              <div key={i} className="grid grid-cols-[auto_1fr_90px_110px_110px_110px] items-center gap-1.5">
                <Checkbox checked={false} disabled aria-label={`Incluir custo ${i + 1}`} />
                <Input className={invalid ? bad : ""} aria-label="Descrição" value={c.description} onChange={(e) => set({ costs: upd(draft.costs, i, { description: e.target.value }) })} />
                <Input className={invalid ? bad : ""} aria-label="Valor" value={c.amount} onChange={(e) => set({ costs: upd(draft.costs, i, { amount: e.target.value }) })} />
                <Input className={invalid ? bad : ""} aria-label="Competência" type="month" value={c.competence} onChange={(e) => set({ costs: upd(draft.costs, i, { competence: e.target.value }) })} />
                <Select value={c.category} onValueChange={(v) => set({ costs: upd(draft.costs, i, { category: v as DirectCat }) })}>
                  <SelectTrigger aria-label="Categoria"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(CAT_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
                <Input className={c.include && c.category === "terceiros" && !c.supplier.trim() ? bad : ""} aria-label="Fornecedor" placeholder={c.category === "terceiros" ? "Fornecedor *" : "Fornecedor"} value={c.supplier} onChange={(e) => set({ costs: upd(draft.costs, i, { supplier: e.target.value }) })} />
              </div>
            );
          })}
        </section>
      )}

      {draft.people.length > 0 && (
        <section className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Custo hora/homem</p>
          <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-800 dark:text-amber-300">
            <Users className="h-3.5 w-3.5 mt-0.5 shrink-0" />Cria uma nova versão do custo da pessoa a partir da data indicada, valendo para todos os projetos.
          </p>
          {draft.people.map((p, i) => {
            const cur = rates.data?.find((r) => r.user_id === p.userId);
            const novo = (parseMoney(p.salary) ?? 0) + (parseMoney(p.charges) ?? 0) + (parseMoney(p.benefits) ?? 0);
            return (
              <div key={i} className="space-y-1 rounded-md border p-2">
                <div className="flex items-center gap-2">
                  <Checkbox checked={p.include} disabled={!p.userId} onCheckedChange={(v) => set({ people: upd(draft.people, i, { include: v === true }) })} aria-label={`Incluir ${p.name}`} />
                  <Select value={p.userId || undefined} onValueChange={(v) => set({ people: upd(draft.people, i, { userId: v, include: true }) })}>
                    <SelectTrigger className="h-8 flex-1" aria-label={`Pessoa ${p.name}`}><SelectValue placeholder={`"${p.name}" · Não encontrada`} /></SelectTrigger>
                    <SelectContent>{draft.members.map((m) => <SelectItem key={m.id} value={m.id}>{m.full_name ?? "Sem nome"}</SelectItem>)}</SelectContent>
                  </Select>
                  <span className="text-xs tabular-nums text-muted-foreground whitespace-nowrap">{cur ? formatBRL(cur.monthly_cost) : "sem custo"} → <span className="font-medium text-foreground">{formatBRL(novo)}</span></span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  <Input aria-label="Salário" value={p.salary} onChange={(e) => set({ people: upd(draft.people, i, { salary: e.target.value }) })} placeholder="Salário" />
                  <Input aria-label="Encargos" value={p.charges} onChange={(e) => set({ people: upd(draft.people, i, { charges: e.target.value }) })} placeholder="Encargos" />
                  <Input aria-label="Benefícios" value={p.benefits} onChange={(e) => set({ people: upd(draft.people, i, { benefits: e.target.value }) })} placeholder="Benefícios" />
                  <Input aria-label="Horas/mês" value={p.hours} onChange={(e) => set({ people: upd(draft.people, i, { hours: e.target.value }) })} placeholder="Horas" />
                  <Input aria-label="Vale a partir de" type="month" value={p.validFrom} onChange={(e) => set({ people: upd(draft.people, i, { validFrom: e.target.value }) })} />
                </div>
              </div>
            );
          })}
        </section>
      )}

      {draft.params && (
        <section className="space-y-1.5">
          <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Checkbox checked={draft.params.include && hasPreset} disabled={!hasPreset} onCheckedChange={(v) => set({ params: { ...draft.params!, include: v === true } })} aria-label="Incluir parâmetros" />Parâmetros (%)
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            <Input aria-label="Imposto %" value={draft.params.tax} onChange={(e) => set({ params: { ...draft.params!, tax: e.target.value } })} placeholder="Imposto" />
            <Input aria-label="Variáveis %" value={draft.params.variable} onChange={(e) => set({ params: { ...draft.params!, variable: e.target.value } })} placeholder="Variáveis" />
            <Input aria-label="Meta de margem %" value={draft.params.margin} onChange={(e) => set({ params: { ...draft.params!, margin: e.target.value } })} placeholder="Meta" />
          </div>
          {!hasPreset && <p className="text-xs text-muted-foreground">Escolha um perfil financeiro para aplicar parâmetros próprios ao projeto; sem perfil, valem os padrões da equipe.</p>}
        </section>
      )}

      {summary && (
        <p className="flex items-center gap-1.5 text-xs">
          <span className="font-medium">{summary.count} item(ns) serão cadastrados</span>
          {summary.errors > 0 && <span className="flex items-center gap-1 text-destructive"><AlertTriangle className="h-3.5 w-3.5" />{summary.errors} com problema (data, valor, pessoa ou mês fechado) ficarão de fora</span>}
        </p>
      )}
    </div>
  );
}
