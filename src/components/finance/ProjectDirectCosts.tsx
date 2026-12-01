import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, Lock, RotateCw, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { useClosingHistory, useFinanceMutation } from "@/hooks/useFinance";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatBRL } from "@/lib/finance/engine";
import { DIRECT_CATEGORIES, TECH_KINDS, categoryLabel, legacyCategory, totalsByCategory, validateDirectCost, type DirectCategory, type TechKind } from "@/lib/finance/directCosts";

export interface DirectCostRow {
  id: string; competence: string; direct_category: DirectCategory; tech_kind: TechKind | null; supplier: string | null;
  description: string; amount: number; board_id: string | null; legacy: boolean;
}

const monthLabel = (iso: string) => new Date(`${iso.substring(0, 10)}T12:00:00`).toLocaleDateString("pt-BR", { month: "short", year: "numeric" });

export function useProjectDirectCosts(projectId: string, from: string, to: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["project-direct-costs", projectId, user?.id, from, to],
    enabled: !!user && !!projectId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_project_direct_costs", { _project_id: projectId, _from: `${from}-01`, _to: `${to}-01` });
      if (error) throw error;
      return ((data ?? []) as any[]).map((r) => ({ ...r, amount: Number(r.amount), direct_category: legacyCategory(r.direct_category) })) as DirectCostRow[];
    },
  });
}

type Form = { id: string | null; category: DirectCategory; techKind: TechKind | ""; supplier: string; description: string; amount: string; competence: string };

export function ProjectDirectCosts({ projectId, teamId, canManage, from, to, filter, onFilter }: {
  projectId: string; teamId: string | null; canManage: boolean; from: string; to: string;
  filter: DirectCategory | null; onFilter: (c: DirectCategory | null) => void;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useProjectDirectCosts(projectId, from, to);
  const closing = useClosingHistory(teamId, true);
  const closed = useMemo(() => (closing.data?.periods ?? []).map((p) => p.competence), [closing.data]);
  const isClosed = (m: string) => closed.some((c) => c.substring(0, 7) === m.substring(0, 7));
  const [form, setForm] = useState<Form | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ["project-direct-costs", projectId] });
  const save = useFinanceMutation(async (f: Form) => {
    const row = {
      direct_category: f.category, tech_kind: f.category === "tecnologia" ? (f.techKind || null) : null,
      supplier: f.supplier.trim() || null, description: f.description.trim(), amount: Number(f.amount), competence: `${f.competence}-01`,
    };
    const { error } = f.id
      ? await supabase.from("finance_expenses").update(row).eq("id", f.id)
      : await supabase.from("finance_expenses").insert({ ...row, team_id: teamId!, project_id: projectId, category: f.category, expense_type: "operacional", created_by: user!.id });
    if (error) throw error;
  });
  const remove = useFinanceMutation(async (id: string) => {
    const { error } = await supabase.from("finance_expenses").delete().eq("id", id);
    if (error) throw error;
  });

  const rows = q.data ?? [];
  const totals = totalsByCategory(rows);
  const shown = filter ? rows.filter((r) => r.direct_category === filter) : rows;
  const errMsg = (e: any) => {
    const m = String(e?.message ?? "");
    if (m.includes("PERIOD_CLOSED")) return "Esse mês já está fechado.";
    if (m.includes("SUPPLIER_REQUIRED")) return "Informe o fornecedor externo.";
    if (m.includes("PROJECT_WITHOUT_BOARD")) return "O projeto precisa ter ao menos um quadro.";
    if (m.includes("row-level security") || m.includes("permission")) return "Você não tem permissão para lançar custos neste projeto.";
    return m || "Não foi possível salvar.";
  };

  const f = form;
  const err = f ? validateDirectCost({ category: f.category, techKind: f.techKind || null, supplier: f.supplier, description: f.description, amount: Number(f.amount), competence: f.competence }, closed) : null;
  const hint = f ? DIRECT_CATEGORIES.find((c) => c.v === f.category)?.hint : "";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 flex-wrap gap-1.5" role="group" aria-label="Filtrar por categoria">
          <button type="button" onClick={() => onFilter(null)} aria-pressed={!filter}
            className={cn("h-8 rounded-full border px-3 text-xs font-medium", !filter ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary")}>
            Todas · {formatBRL(totals.total)}
          </button>
          {DIRECT_CATEGORIES.map((c) => (
            <button key={c.v} type="button" onClick={() => onFilter(filter === c.v ? null : c.v)} aria-pressed={filter === c.v}
              className={cn("h-8 rounded-full border px-3 text-xs font-medium tabular-nums", filter === c.v ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary",
                totals.byCategory[c.v] === 0 && filter !== c.v && "text-muted-foreground")}>
              {c.label} · {formatBRL(totals.byCategory[c.v])}
            </button>
          ))}
        </div>
        {canManage && (
          <Button size="sm" className="gap-1.5 rounded-full" onClick={() => setForm({ id: null, category: filter ?? "tecnologia", techKind: "", supplier: "", description: "", amount: "", competence: to })}>
            <Plus className="h-4 w-4" />Novo custo
          </Button>
        )}
      </div>

      {q.isError ? (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4" />Não foi possível carregar os custos diretos.
          <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => q.refetch()}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar de novo</Button>
        </div>
      ) : q.isLoading ? <Skeleton className="h-24 w-full rounded-xl" /> : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
          {filter ? `Nenhum custo de ${categoryLabel(filter)} no período.` : "Nenhum custo direto lançado no período."}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border text-sm" aria-label="Lançamentos de custos diretos">
          {shown.map((r) => {
            const locked = isClosed(r.competence);
            return (
              <li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{r.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {categoryLabel(r.direct_category)}
                    {r.tech_kind && ` · ${TECH_KINDS.find((k) => k.v === r.tech_kind)?.label}`}
                    {r.supplier && ` · ${r.supplier}`} · {monthLabel(r.competence)}
                    {r.legacy && " · lançado no quadro"}
                  </p>
                </div>
                <span className="tabular-nums font-semibold">{formatBRL(r.amount)}</span>
                {locked ? <Lock className="h-4 w-4 text-muted-foreground" aria-label="Mês fechado" /> : canManage && (
                  <div className="flex gap-0.5">
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Editar ${r.description}`}
                      onClick={() => setForm({ id: r.id, category: r.direct_category, techKind: r.tech_kind ?? "", supplier: r.supplier ?? "", description: r.description, amount: String(r.amount), competence: r.competence.substring(0, 7) })}>
                      <Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label={`Excluir ${r.description}`}
                      onClick={() => { if (confirm(`Excluir "${r.description}"?`)) remove.mutate(r.id, { onSuccess: () => { refresh(); toast.success("Custo excluído"); }, onError: (e) => toast.error(errMsg(e)) }); }}>
                      <Trash2 className="h-4 w-4" /></Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Sheet open={!!f} onOpenChange={(o) => !o && setForm(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {f && (<>
            <SheetHeader className="text-left">
              <SheetTitle>{f.id ? "Editar custo direto" : "Novo custo direto"}</SheetTitle>
              <SheetDescription>Custos específicos deste projeto. Pessoas da equipe entram só pelo custo hora/homem.</SheetDescription>
            </SheetHeader>
            <form noValidate className="mt-5 space-y-3" onSubmit={(e) => { e.preventDefault(); if (!err) save.mutate(f, {
              onSuccess: () => { refresh(); setForm(null); toast.success("Custo salvo"); }, onError: (e) => toast.error(errMsg(e)) }); }}>
              <div className="space-y-1">
                <Label htmlFor="dc-cat">Categoria</Label>
                <Select value={f.category} onValueChange={(v) => setForm({ ...f, category: v as DirectCategory })}>
                  <SelectTrigger id="dc-cat"><SelectValue /></SelectTrigger>
                  <SelectContent>{DIRECT_CATEGORIES.map((c) => <SelectItem key={c.v} value={c.v}>{c.label}</SelectItem>)}</SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
              {f.category === "tecnologia" && (
                <div className="space-y-1">
                  <Label htmlFor="dc-kind">Tipo de tecnologia</Label>
                  <Select value={f.techKind} onValueChange={(v) => setForm({ ...f, techKind: v as TechKind })}>
                    <SelectTrigger id="dc-kind"><SelectValue placeholder="Escolha" /></SelectTrigger>
                    <SelectContent>{TECH_KINDS.map((k) => <SelectItem key={k.v} value={k.v}>{k.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
              {f.category === "terceiros" && (
                <div className="space-y-1"><Label htmlFor="dc-sup">Fornecedor externo</Label>
                  <Input id="dc-sup" value={f.supplier} maxLength={120} onChange={(e) => setForm({ ...f, supplier: e.target.value })} /></div>
              )}
              <div className="space-y-1"><Label htmlFor="dc-desc">Descrição</Label>
                <Input id="dc-desc" value={f.description} maxLength={200} placeholder="Ex.: assinatura mensal da API de mapas" onChange={(e) => setForm({ ...f, description: e.target.value })} /></div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1"><Label htmlFor="dc-amount">Valor</Label><CurrencyInput id="dc-amount" value={f.amount} onValueChange={(v) => setForm({ ...f, amount: v })} /></div>
                <div className="space-y-1"><Label htmlFor="dc-comp">Competência</Label>
                  <Input id="dc-comp" type="month" value={f.competence} onChange={(e) => setForm({ ...f, competence: e.target.value })} /></div>
              </div>
              {err && f.amount !== "" && <p className="text-xs text-destructive">{err}</p>}
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancelar</Button>
                <Button type="submit" disabled={!!err || save.isPending}>Salvar custo</Button>
              </div>
            </form>
          </>)}
        </SheetContent>
      </Sheet>
    </div>
  );
}
