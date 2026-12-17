import { currentMonthSP } from "@/lib/finance/currentMonth";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Settings2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPct } from "@/lib/finance/engine";
import { closedMsg, useContractTypes } from "./ContractTypesPanel";

const nowMonth = () => currentMonthSP();

/** Onde a meta do projeto é editada: Configurações Gerais do Painel Financeiro, já com o projeto escolhido. */
export const projectTargetSettingsHref = (projectId: string) => `/app/finance?aba=settings&projeto=${projectId}`;

/**
 * Meta de margem de um projeto. `readOnly` (painel do projeto) mostra só o informativo e um botão para a edição,
 * que vive em Configurações Gerais (pedido de 17/12/2026).
 */
export function ProjectMarginTarget({ projectId, teamId, canEdit, readOnly = false }: { projectId: string; teamId: string | null; canEdit: boolean; readOnly?: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const types = useContractTypes(teamId);
  const [month, setMonth] = useState(nowMonth());
  const q = useQuery({
    queryKey: ["project-margin-target", projectId, month, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [cur, p, hist] = await Promise.all([
        supabase.rpc("get_project_margin_target", { _project_id: projectId, _comp: `${month}-01` }),
        supabase.from("projects").select("contract_type_id").eq("id", projectId).maybeSingle(),
        supabase.from("finance_project_targets").select("id, margin_target, valid_from, reason").eq("project_id", projectId).order("valid_from", { ascending: false }),
      ]);
      if (cur.error) throw cur.error; if (p.error) throw p.error; if (hist.error) throw hist.error;
      return { current: cur.data as { margin_target: number | null; label: string; closed: boolean }, contractTypeId: p.data?.contract_type_id ?? null, history: hist.data ?? [] };
    },
  });
  const [pct, setPct] = useState(""); const [from, setFrom] = useState(nowMonth()); const [reason, setReason] = useState("");
  const refresh = () => { qc.invalidateQueries({ queryKey: ["project-margin-target", projectId] }); qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).includes("finance") }); };

  const setType = async (id: string) => {
    const { error } = await supabase.rpc("set_project_contract_type", { _project_id: projectId, _contract_type_id: id || null });
    if (error) return toast({ title: "Não foi possível alterar o tipo.", variant: "destructive" });
    refresh();
  };
  const addAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    const m = Number(pct.replace(",", ".")) / 100;
    if (!pct || !(m >= 0 && m < 1)) return toast({ title: "Use uma meta entre 0 e 99,99%.", variant: "destructive" });
    const { error } = await supabase.from("finance_project_targets").upsert({ team_id: teamId!, project_id: projectId, margin_target: m, valid_from: `${from}-01`, reason: reason.trim() || null, created_by: user!.id }, { onConflict: "project_id,valid_from" }); // mesmo mês: substitui a meta anterior
    if (error) return toast({ title: closedMsg(error), variant: "destructive" });
    setPct(""); setReason(""); refresh();
  };

  if (q.isError) return <p className="text-sm text-destructive">Não foi possível carregar a meta. <button className="underline" onClick={() => q.refetch()}>Tentar novamente</button></p>;
  const c = q.data?.current;
  const typeName = types.data?.find((t) => t.id === q.data?.contractTypeId)?.name;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div><p className="text-xs text-muted-foreground">Meta de margem em vigor</p>
          <p className="text-2xl font-bold tabular-nums">{c?.margin_target == null ? "—" : formatPct(Number(c.margin_target))}</p>
          <p className="text-xs text-muted-foreground">Origem: <b className="text-foreground">{c?.closed ? "Mês fechado (congelada)" : c?.label ?? "…"}</b></p></div>
        <label className="text-xs text-muted-foreground space-y-1">Competência<Input aria-label="Competência da meta" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-8 w-40" /></label>
      </div>
      {readOnly ? <>
        {typeName && <p className="text-xs text-muted-foreground">Tipo de contrato: <b className="text-foreground">{typeName}</b></p>}
        {canEdit && <Button asChild size="sm" variant="outline" className="h-8"><Link to={projectTargetSettingsHref(projectId)}><Settings2 className="mr-2 h-4 w-4" />Editar meta em Configurações Gerais</Link></Button>}
      </> : <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Tipo de contrato
        <select aria-label="Tipo de contrato" disabled={!canEdit} value={q.data?.contractTypeId ?? ""} onChange={(e) => setType(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-sm text-foreground">
          <option value="">Sem tipo</option>{types.data?.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>}
      {canEdit && !readOnly && (
        <form onSubmit={addAdjustment} className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted-foreground space-y-1">Ajuste do projeto %<Input aria-label="Ajuste de meta %" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} className="h-8 w-28" /></label>
          <label className="text-xs text-muted-foreground space-y-1">A partir de<Input aria-label="Vigência do ajuste" type="month" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" /></label>
          <label className="text-xs text-muted-foreground space-y-1 flex-1 min-w-[160px]">Motivo<Input aria-label="Motivo do ajuste" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} className="h-8" /></label>
          <Button size="sm" type="submit" className="h-8">Salvar ajuste</Button>
        </form>
      )}
      {!!q.data?.history.length && (
        <ul className="divide-y rounded-lg border text-xs">{q.data.history.map((h) => (
          <li key={h.id} className="flex justify-between gap-2 px-3 py-1.5"><span>desde {h.valid_from.substring(5, 7)}/{h.valid_from.substring(0, 4)}{h.reason && <span className="text-muted-foreground"> · {h.reason}</span>}</span><span className="tabular-nums font-medium">{formatPct(Number(h.margin_target))}</span></li>))}</ul>
      )}
      <p className="text-[11px] text-muted-foreground">Ordem: mês fechado → ajuste do projeto → tipo de contrato → perfil copiado → padrão da equipe. Os selos de margem usam essa meta.</p>
    </div>
  );
}
