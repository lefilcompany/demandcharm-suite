import { currentMonthSP } from "@/lib/finance/currentMonth";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPct } from "@/lib/finance/engine";
import { inForce } from "@/lib/finance/marginTarget";
import { OpsLabel } from "@/components/ops/OpsParts";

export type ContractType = { id: string; name: string; active: boolean; targets: { id: string; margin_target: number; valid_from: string }[] };
const nowMonth = () => currentMonthSP();
export const closedMsg = (e: any) => String(e?.message ?? "").includes("PERIOD_CLOSED") ? "Mês fechado: crie a nova vigência a partir de um mês aberto." : "Não foi possível salvar.";

export function useContractTypes(teamId: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["finance-contract-types", teamId, user?.id],
    enabled: !!teamId && !!user,
    queryFn: async (): Promise<ContractType[]> => {
      const [t, v] = await Promise.all([
        supabase.from("finance_contract_types").select("id, name, active").eq("team_id", teamId!).order("name"),
        supabase.from("finance_contract_type_targets").select("id, contract_type_id, margin_target, valid_from").eq("team_id", teamId!).order("valid_from", { ascending: false }),
      ]);
      if (t.error) throw t.error; if (v.error) throw v.error;
      return (t.data ?? []).map((x) => ({ ...x, targets: (v.data ?? []).filter((r) => r.contract_type_id === x.id).map((r) => ({ ...r, margin_target: Number(r.margin_target) })) }));
    },
  });
}

export function ContractTypesPanel({ teamId, canEdit }: { teamId: string; canEdit: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const q = useContractTypes(teamId);
  const [name, setName] = useState(""); const [pct, setPct] = useState(""); const [from, setFrom] = useState(nowMonth());
  const [versionFor, setVersionFor] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["finance-contract-types", teamId] });
  const parse = (v: string) => Number(v.replace(",", ".")) / 100;

  const addVersion = async (typeId: string) => {
    const m = parse(pct);
    if (!(m >= 0 && m < 1) || !pct) return toast({ title: "Use uma meta entre 0 e 99,99%.", variant: "destructive" });
    const { error } = await supabase.from("finance_contract_type_targets").upsert({ team_id: teamId, contract_type_id: typeId, margin_target: m, valid_from: `${from}-01`, created_by: user!.id }, { onConflict: "contract_type_id,valid_from" }); // mesmo mês: substitui a meta anterior
    if (error) return toast({ title: closedMsg(error), variant: "destructive" });
    setPct(""); setVersionFor(null); refresh();
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const m = parse(pct);
    if (!(m >= 0 && m < 1) || !pct) return toast({ title: "Use uma meta entre 0 e 99,99%.", variant: "destructive" });
    const { data, error } = await supabase.from("finance_contract_types").insert({ team_id: teamId, name: name.trim(), created_by: user!.id }).select("id").single();
    if (error) return toast({ title: error.code === "23505" ? "Já existe um tipo com esse nome." : "Não foi possível salvar.", variant: "destructive" });
    await addVersion(data.id); setName("");
  };

  return (
    <section className="rounded-xl border bg-card">
      <header className="px-4 py-3 sm:px-5">
        <OpsLabel>Metas individuais</OpsLabel>
        <h3 className="mt-0.5 text-sm font-semibold">Tipos de contrato</h3>
        <p className="text-xs text-muted-foreground">A meta do tipo vale para os projetos desse tipo, a partir da vigência. Um ajuste no próprio projeto prevalece sobre ela. Meses fechados não mudam.</p>
      </header>
      <div className="border-t p-4 sm:p-5 space-y-3">
        {q.isError && <p className="text-sm text-destructive">Não foi possível carregar. <button className="underline" onClick={() => q.refetch()}>Tentar novamente</button></p>}
        {q.data?.length === 0 && <p className="text-sm text-muted-foreground">Nenhum tipo de contrato cadastrado.</p>}
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {q.data?.map((t) => { const cur = inForce(t.targets, nowMonth()); return (
            <li key={t.id} className="rounded-lg border p-3 text-sm">
              <div className="flex items-center justify-between gap-2"><p className="font-medium truncate">{t.name}</p><span className="tabular-nums font-semibold">{cur ? formatPct(cur.margin_target) : "—"}</span></div>
              <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">{t.targets.map((v) => <li key={v.id} className="flex justify-between"><span>desde {v.valid_from.substring(5, 7)}/{v.valid_from.substring(0, 4)}</span><span className="tabular-nums">{formatPct(v.margin_target)}</span></li>)}</ul>
              {canEdit && (versionFor === t.id ? (
                <div className="mt-2 flex gap-1.5"><Input aria-label="Nova meta %" placeholder="Meta %" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} className="h-8" />
                  <Input aria-label="Vigente a partir de" type="month" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8" />
                  <Button size="sm" className="h-8" onClick={() => addVersion(t.id)}>Salvar</Button></div>
              ) : <Button size="sm" variant="ghost" className="mt-1 h-7 px-2" onClick={() => { setVersionFor(t.id); setPct(""); }}>Nova vigência</Button>)}
            </li>); })}
        </ul>
        {canEdit && (
          <form onSubmit={create} className="flex flex-wrap items-end gap-2 border-t pt-3">
            <label className="text-xs text-muted-foreground space-y-1">Nome<Input aria-label="Nome do tipo" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="h-8 w-44" placeholder="Fee mensal" /></label>
            <label className="text-xs text-muted-foreground space-y-1">Meta %<Input aria-label="Meta do tipo %" inputMode="decimal" value={versionFor ? "" : pct} onChange={(e) => { setVersionFor(null); setPct(e.target.value); }} className="h-8 w-24" /></label>
            <label className="text-xs text-muted-foreground space-y-1">A partir de<Input aria-label="Vigência do tipo" type="month" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" /></label>
            <Button size="sm" type="submit" className="h-8" disabled={!name.trim()}><Plus className="mr-1 h-4 w-4" />Adicionar tipo</Button>
          </form>
        )}
      </div>
    </section>
  );
}
