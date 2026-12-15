import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, CalendarClock, CalendarX, HeartHandshake, RotateCw, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { ProjectStatusBadge } from "@/components/projects/ProjectStatusControl";
import { cn } from "@/lib/utils";
import {
  contractState, daysUntil, directoryCounts, EXPIRING_DAYS, ISSUE_LABEL, matchesFilter, setupIssues, sortDirectory,
  type DirectoryFilter, type ProjectSetupRow,
} from "@/lib/finance/projectSetup";

const FILTERS: { v: DirectoryFilter; label: string }[] = [
  { v: "all", label: "Todos" },
  { v: "expiring", label: "Contrato a vencer" },
  { v: "expired", label: "Contrato vencido" },
  { v: "unconfigured", label: "Sem configuração financeira" },
];
const brDate = (iso: string) => `${iso.substring(8, 10)}/${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

/** Todos os projetos da equipe no Painel Financeiro, com destaque para contrato a vencer e configuração pendente. */
export function ProjectsDirectory({ teamId, canEdit }: { teamId: string | null; canEdit: boolean }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const filter = (FILTERS.some((f) => f.v === params.get("filtro")) ? params.get("filtro") : "all") as DirectoryFilter;
  const search = params.get("busca") ?? "";
  const setParam = (k: string, v: string) => setParams((prev) => { const n = new URLSearchParams(prev); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const [toggle, setToggle] = useState<ProjectSetupRow | null>(null);
  const [busy, setBusy] = useState(false);

  const q = useQuery({
    queryKey: ["team-projects-setup", teamId, user?.id],
    enabled: !!user && !!teamId,
    retry: (n, e: any) => !String(e?.message).includes("FORBIDDEN") && n < 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_team_projects_setup", { _team_id: teamId! });
      if (error) throw error;
      return (data ?? []) as unknown as ProjectSetupRow[];
    },
  });

  const now = today();
  const all = q.data ?? [];
  const counts = useMemo(() => directoryCounts(all, now), [all, now]);
  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return sortDirectory(all.filter((r) => matchesFilter(r, filter, now)
      && (!s || [r.name, r.client_name, r.performance_name].some((x) => (x ?? "").toLowerCase().includes(s)))), now);
  }, [all, filter, search, now]);

  const confirmToggle = async () => {
    if (!toggle) return;
    setBusy(true);
    const { error } = await supabase.rpc("set_project_finance_enabled", { _project_id: toggle.project_id, _enabled: !toggle.finance_enabled });
    setBusy(false);
    if (error) { toast({ variant: "destructive", title: "Não foi possível alterar o controle financeiro", description: "Tente de novo." }); return; }
    toast({ title: toggle.finance_enabled ? "Controle financeiro desligado" : "Controle financeiro ligado", description: toggle.name });
    setToggle(null);
    ["team-projects-setup", "team-projects-finance", "team-projects-hours", "finance-client-projects", "client-finance"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  };

  if (q.isError && String((q.error as any)?.message).includes("FORBIDDEN")) return null;

  return (
    <section className="rounded-xl border bg-card" aria-labelledby="projects-directory-title">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 id="projects-directory-title" className="text-sm font-semibold">Projetos da equipe</h2>
          <p className="text-xs text-muted-foreground">Todos os projetos, com ou sem controle financeiro. "A vencer" = contrato termina em até {EXPIRING_DAYS} dias.</p>
        </div>
        <div className="relative w-full sm:w-56">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setParam("busca", e.target.value)} placeholder="Buscar projeto, cliente…" aria-label="Buscar projeto" className="h-8 pl-8 text-sm" />
        </div>
      </header>

      <div className="flex flex-wrap gap-1.5 border-b px-4 py-2.5" role="group" aria-label="Filtrar projetos">
        {FILTERS.map((f) => {
          const on = filter === f.v, n = counts[f.v], alert = f.v !== "all" && n > 0;
          return (
            <button key={f.v} type="button" aria-pressed={on} onClick={() => setParam("filtro", f.v === "all" ? "" : f.v)}
              className={cn("inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors",
                on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground")}>
              {f.label}
              <span className={cn("rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums",
                on ? "bg-primary-foreground/20" : alert ? (f.v === "expired" ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary") : "bg-muted")}>{q.isLoading ? "–" : n}</span>
            </button>
          );
        })}
      </div>

      {q.isLoading ? (
        <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-11" />)}</div>
      ) : q.isError ? (
        <div className="space-y-2 p-6 text-center">
          <p className="text-sm">Não foi possível carregar os projetos.</p>
          <Button size="sm" variant="outline" onClick={() => q.refetch()}><RotateCw className="mr-1 h-4 w-4" />Tentar de novo</Button>
        </div>
      ) : list.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">
          {all.length === 0 ? "Esta equipe ainda não tem projetos." : "Nenhum projeto neste filtro."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] text-sm">
            <thead>
              <tr className="border-b text-left whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2 font-semibold">Projeto</th>
                <th className="px-3 py-2 font-semibold">Cliente</th>
                <th className="px-3 py-2 font-semibold">Performance</th>
                <th className="px-3 py-2 text-right font-semibold">Pessoas</th>
                <th className="px-3 py-2 font-semibold">Fim do contrato</th>
                <th className="px-3 py-2 font-semibold">Pendências</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.map((r) => {
                const cs = contractState(r, now);
                const issues = setupIssues(r);
                const d = r.contract_end ? daysUntil(r.contract_end, now) : null;
                return (
                  <tr key={r.project_id} data-testid="project-setup-row" className={cn("align-middle", cs === "expired" && "bg-destructive/[0.04]", cs === "expiring" && "bg-primary/[0.04]")}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color ?? "hsl(var(--muted-foreground))" }} aria-hidden />
                        <span className="max-w-[240px] truncate font-medium" title={r.name}>{r.name}</span>
                        <ProjectStatusBadge status={r.status} />
                        {r.is_pro_bono && <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"><HeartHandshake className="h-3 w-3" aria-hidden />Pró-bono</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{r.client_name ?? "—"}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{r.performance_name ?? "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.staff}</td>
                    <td className="px-3 py-2.5">
                      {!r.contract_end ? <span className="text-muted-foreground">—</span> : (
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <span className="tabular-nums">{brDate(r.contract_end)}</span>
                          {cs === "expiring" && <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-primary/50 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-[hsl(28_95%_32%)] dark:text-primary"><CalendarClock className="h-3 w-3" aria-hidden />{d === 0 ? "Vence hoje" : `Vence em ${d} ${d === 1 ? "dia" : "dias"}`}</span>}
                          {cs === "expired" && <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive"><CalendarX className="h-3 w-3" aria-hidden />Vencido há {-d!} {-d! === 1 ? "dia" : "dias"}</span>}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {issues.length === 0 ? <span className="text-xs text-muted-foreground">Nenhuma</span> : (
                        <div className="flex flex-wrap gap-1">
                          {issues.map((i) => <span key={i} className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-primary/40 bg-primary/5 px-1.5 py-0.5 text-[11px] font-medium text-foreground"><AlertTriangle className="h-3 w-3 text-primary" aria-hidden />{ISSUE_LABEL[i]}</span>)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1.5">
                        {canEdit && (
                          <Button size="sm" variant={r.finance_enabled ? "ghost" : "default"} className="h-7 px-2.5 text-xs" onClick={() => setToggle(r)}>
                            {r.finance_enabled ? "Desligar" : "Ligar financeiro"}
                          </Button>
                        )}
                        {r.can_open && (
                          <Button asChild size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-xs">
                            <Link to={`/app/projects/${r.project_id}/finance`}>Configurar<ArrowUpRight className="h-3.5 w-3.5" /></Link>
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AlertDialog open={!!toggle} onOpenChange={(o) => !o && !busy && setToggle(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{toggle?.finance_enabled ? "Desligar" : "Ligar"} o controle financeiro de {toggle?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {toggle?.finance_enabled
                ? "O projeto sai dos números do Painel Financeiro e deixa de receber a divisão dos custos gerais da equipe. Os lançamentos já feitos ficam guardados."
                : "O projeto passa a aparecer nos números do Painel Financeiro e a receber a parte dele na divisão dos custos gerais da equipe, o que reduz a parte dos outros projetos."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); confirmToggle(); }}>{toggle?.finance_enabled ? "Desligar" : "Ligar financeiro"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
