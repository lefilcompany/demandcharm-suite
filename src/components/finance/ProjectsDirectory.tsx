import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { ProjectBoardsDialog } from "@/components/projects/ProjectBoardsDialog";
import { AlertTriangle, ArrowUpRight, Building2, CalendarClock, CalendarRange, CalendarX, CheckCircle2, ChevronDown, CircleHelp, CirclePause, CirclePlay, Columns3, Layers3, MoreHorizontal, RotateCw, Search, Users, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { ProBonoBadge, ProjectStatusBadge, useProjectStatusToggle } from "@/components/projects/ProjectStatusControl";
import { cn } from "@/lib/utils";
import {
  billingReference, contractState, daysUntil, DIRECTORY_INITIAL_ROWS, directoryCounts, directoryPage, EXPIRING_DAYS, ISSUE_LABEL, matchesFilter, projectEnd, setupIssues, sortDirectory, validateValidity,
  type DirectoryFilter, type ProjectSetupRow,
} from "@/lib/finance/projectSetup";

const FILTERS: { v: DirectoryFilter; label: string }[] = [
  { v: "all", label: "Todos" },
  { v: "expiring", label: "A vencer" },
  { v: "expired", label: "Vencido" },
  { v: "unconfigured", label: "Sem configuração financeira" },
  { v: "no_board", label: "Sem quadro" },
];
const brDate = (iso: string) => `${iso.substring(8, 10)}/${iso.substring(5, 7)}/${iso.substring(0, 4)}`;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const PROJECT_GRID = "lg:grid-cols-[minmax(0,1.6fr)_minmax(150px,0.95fr)_minmax(140px,0.95fr)_minmax(120px,0.9fr)_auto]";

/** Todos os projetos da equipe no Painel Financeiro, com destaque para contrato a vencer e configuração pendente. */
export function ProjectsDirectory({ teamId, canEdit }: { teamId: string | null; canEdit: boolean }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const filter = (FILTERS.some((f) => f.v === params.get("filtro")) ? params.get("filtro") : "all") as DirectoryFilter;
  const search = params.get("busca") ?? "";
  const setParam = (k: string, v: string) => setParams((prev) => { const n = new URLSearchParams(prev); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const [busy, setBusy] = useState(false);
  const [boardsFor, setBoardsFor] = useState<ProjectSetupRow | null>(null);
  const [validity, setValidity] = useState<{ row: ProjectSetupRow; start: string; end: string } | null>(null);
  const invalidate = () => ["team-projects-setup", "team-projects-finance", "team-projects-hours", "finance-client-projects", "client-finance"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const validityError = validity ? validateValidity(validity.start || null, validity.end || null) : null;
  const saveValidity = async () => {
    if (!validity || validityError) return;
    setBusy(true);
    const { error } = await supabase.rpc("set_project_validity", { _project_id: validity.row.project_id, _start: validity.start || null, _end: validity.end || null } as any);
    setBusy(false);
    if (error) { toast({ variant: "destructive", title: "Não foi possível salvar a vigência", description: /FORBIDDEN/.test(error.message) ? "Você não pode modificar este projeto." : "Tente de novo." }); return; }
    toast({ title: validity.end ? "Vigência salva" : "Vigência removida", description: validity.row.name });
    setValidity(null);
    invalidate();
  };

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
  const [visibleCount, setVisibleCount] = useState(DIRECTORY_INITIAL_ROWS);
  useEffect(() => setVisibleCount(DIRECTORY_INITIAL_ROWS), [teamId, filter, search]);
  const page = directoryPage(list, visibleCount);

  // Uma chave só: ativar ou inativar o projeto aqui é o mesmo botão da tela do projeto.
  const status = useProjectStatusToggle(invalidate);

  if (q.isError && String((q.error as any)?.message).includes("FORBIDDEN")) return null;

  return (
    <section className="overflow-hidden rounded-xl border bg-card" aria-labelledby="projects-directory-title">
      <header className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 id="projects-directory-title" className="text-sm font-semibold">Projetos da equipe</h2>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">{q.isLoading ? "–" : all.length}</span>
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground" aria-label="Como funciona a lista de projetos">
                  <CircleHelp className="h-4 w-4" aria-hidden />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 space-y-2 text-xs leading-relaxed text-muted-foreground">
                <p>Só os projetos ativos contam no financeiro. Ao inativar, o projeto sai dos painéis a partir da data escolhida.</p>
                <p><strong className="font-medium text-foreground">A vencer</strong> significa que a vigência ou o contrato termina em até {EXPIRING_DAYS} dias.</p>
                <p>Um projeto com vigência é inativado automaticamente no dia seguinte ao fim.</p>
              </PopoverContent>
            </Popover>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Faturamento, prazos e configuração em uma única visão.</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setParam("busca", e.target.value)} placeholder="Projeto, cliente ou performance" aria-label="Buscar projeto" className={cn("h-9 bg-muted/30 pl-9 text-sm", search && "pr-9")} />
          {search && (
            <Button type="button" variant="ghost" size="icon" className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 text-muted-foreground" aria-label="Limpar busca" onClick={() => setParam("busca", "")}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </Button>
          )}
        </div>
      </header>

      <div className="flex flex-wrap gap-1.5 border-b bg-muted/20 px-4 py-3" role="group" aria-label="Filtrar projetos">
        {FILTERS.map((f) => {
          const on = filter === f.v, n = counts[f.v], alert = f.v !== "all" && n > 0;
          return (
            <button key={f.v} type="button" aria-pressed={on} onClick={() => setParam("filtro", f.v === "all" ? "" : f.v)}
              className={cn("inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors",
                on ? "border-primary/30 bg-primary/10 text-primary" : "border-transparent bg-transparent text-muted-foreground hover:border-border hover:bg-background hover:text-foreground")}>
              {f.label}
              <span className={cn("rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums",
                on ? "bg-background/70" : alert ? (f.v === "expired" ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary") : "bg-muted")}>{q.isLoading ? "–" : n}</span>
            </button>
          );
        })}
      </div>

      {q.isLoading ? (
        <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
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
        <>
          <div>
            <div className={cn("hidden gap-4 border-b bg-muted/30 px-5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground lg:grid", PROJECT_GRID)} aria-hidden>
              <span>Projeto e vínculos</span>
              <span>Faturamento</span>
              <span>Vigência</span>
              <span>Pendências</span>
              <span className="text-right">Ações</span>
            </div>
            <ul className="divide-y divide-border/70" aria-label="Lista de projetos">
              {page.rows.map((r) => {
                const cs = contractState(r, now);
                const issues = setupIssues(r);
                const end = projectEnd(r);
                const d = end ? daysUntil(end, now) : null;
                const ref = billingReference(r);
                return (
                  <li key={r.project_id} data-testid="project-setup-row"
                    className={cn("relative grid gap-4 px-4 py-4 transition-colors hover:bg-muted/30 lg:items-center lg:px-5", PROJECT_GRID,
                      cs === "expired" && "bg-destructive/[0.035]", cs === "expiring" && "bg-primary/[0.035]")}>
                    {(cs === "expired" || cs === "expiring") && <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", cs === "expired" ? "bg-destructive/70" : "bg-primary")} />}

                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-background" style={{ background: r.color ?? "hsl(var(--muted-foreground))" }} aria-hidden />
                        <span className="min-w-0 flex-1 basis-32 truncate text-sm font-semibold tracking-[-0.01em]" title={r.name}>{r.name}</span>
                        <ProjectStatusBadge status={r.status} />
                        <ProBonoBadge proBono={r.is_pro_bono} />
                      </div>
                      <div className="mt-2 space-y-1 pl-[18px] text-xs text-muted-foreground">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          <span className="truncate" title={r.client_name ?? "Sem cliente"}>{r.client_name ?? "Sem cliente"}</span>
                        </div>
                        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="flex min-w-0 items-center gap-1.5" title={r.performance_name ?? "Sem performance"}>
                            <Layers3 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            <span className="max-w-56 truncate">{r.performance_name ?? "Sem performance"}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">
                            <Users className="h-3.5 w-3.5" aria-hidden />
                            {r.staff} {Number(r.staff) === 1 ? "pessoa" : "pessoas"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="min-w-0 lg:border-l lg:border-border/60 lg:pl-4">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground lg:hidden">Faturamento</span>
                      {!ref ? <span className="text-xs text-muted-foreground">{r.is_pro_bono ? "Não se aplica" : "Não lançado"}</span> : (
                        <div className="space-y-1">
                          {ref.map((x) => <div key={x.label}><span className="block text-[11px] text-muted-foreground">{x.label}</span><span className="block break-words text-sm font-semibold tabular-nums" title={x.value}>{x.value}</span></div>)}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 lg:border-l lg:border-border/60 lg:pl-4">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground lg:hidden">Vigência</span>
                      {!end ? <span className="text-xs text-muted-foreground">Sem prazo definido</span> : (
                        <div className="space-y-1.5">
                          <div title={r.validity_end ? "Vigência do projeto" : "Fim do último contrato lançado (sem vigência definida)"}>
                            <span className="block text-[11px] text-muted-foreground">{r.validity_end ? "Vigência do projeto" : "Fim do contrato"}</span>
                            <span className="block truncate text-sm font-medium tabular-nums">
                              {r.validity_end ? `${r.validity_start ? `${brDate(r.validity_start)} – ` : "Até "}${brDate(r.validity_end)}` : brDate(end)}
                            </span>
                          </div>
                          {cs === "expiring" && <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-foreground"><CalendarClock className="h-3 w-3 text-primary" aria-hidden />{d === 0 ? "Vence hoje" : `Vence em ${d} ${d === 1 ? "dia" : "dias"}`}</span>}
                          {cs === "expired" && <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive"><CalendarX className="h-3 w-3" aria-hidden />Vencido há {-d!} {-d! === 1 ? "dia" : "dias"}</span>}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 lg:border-l lg:border-border/60 lg:pl-4">
                      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground lg:hidden">Pendências</span>
                      {issues.length === 0 && Number(r.boards) > 0 ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success"><CheckCircle2 className="h-4 w-4" aria-hidden />Em dia</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {!(Number(r.boards) > 0) && <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11px] font-medium text-foreground" title="Sem quadro vinculado, o projeto não recebe demandas nem horas."><Columns3 className="h-3 w-3 text-primary" aria-hidden />Sem quadro</span>}
                          {issues.map((i) => <span key={i} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11px] font-medium text-foreground"><AlertTriangle className="h-3 w-3 text-primary" aria-hidden />{ISSUE_LABEL[i]}</span>)}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-1.5 border-t pt-3 lg:border-l lg:border-t-0 lg:pl-3 lg:pt-0">
                      {r.can_open && (
                        <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 whitespace-nowrap px-3 text-xs">
                          <Link to={`/app/projects/${r.project_id}/finance`}>Configurar<ArrowUpRight className="h-3.5 w-3.5" /></Link>
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Ações de ${r.name}`}>
                            <MoreHorizontal className="h-4 w-4" aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          <DropdownMenuLabel className="max-w-52 truncate text-xs font-medium text-muted-foreground">{r.name}</DropdownMenuLabel>
                          <DropdownMenuItem onSelect={() => setBoardsFor(r)}><Columns3 className="h-4 w-4" aria-hidden />Quadros</DropdownMenuItem>
                          {r.can_manage && <DropdownMenuItem onSelect={() => setValidity({ row: r, start: r.validity_start ?? "", end: r.validity_end ?? "" })}><CalendarRange className="h-4 w-4" aria-hidden />Vigência</DropdownMenuItem>}
                          {r.can_manage && <DropdownMenuSeparator />}
                          {r.can_manage && (
                            <DropdownMenuItem className={r.status === "inactive" ? "text-primary focus:text-primary" : "text-destructive focus:text-destructive"}
                              onSelect={() => status.open({ id: r.project_id, name: r.name, status: r.status ?? "active" })}>
                              {r.status === "inactive" ? <CirclePlay className="h-4 w-4" aria-hidden /> : <CirclePause className="h-4 w-4" aria-hidden />}
                              {r.status === "inactive" ? "Ativar projeto" : "Inativar"}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
            <p className="text-xs text-muted-foreground" aria-live="polite">Exibindo {page.rows.length} de {list.length} projetos</p>
            {page.remaining > 0 && (
              <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setVisibleCount(page.nextCount)}>
                Ver mais <ChevronDown className="h-4 w-4" aria-hidden />
              </Button>
            )}
          </div>
        </>
      )}

      <Dialog open={!!validity} onOpenChange={(o) => !o && !busy && setValidity(null)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>Vigência de {validity?.row.name}</DialogTitle>
            <DialogDescription>No dia seguinte ao fim da vigência o projeto é inativado sozinho: os quadros ficam somente leitura e ele sai da divisão dos custos gerais. Para prorrogar, troque a data de fim antes disso.</DialogDescription>
          </DialogHeader>
          {validity && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); saveValidity(); }}>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label htmlFor="validity-start">Início</Label>
                  <Input id="validity-start" type="date" value={validity.start} onChange={(e) => setValidity({ ...validity, start: e.target.value })} /></div>
                <div className="space-y-1.5"><Label htmlFor="validity-end">Fim</Label>
                  <Input id="validity-end" type="date" value={validity.end} min={validity.start || undefined} aria-invalid={!!validityError} onChange={(e) => setValidity({ ...validity, end: e.target.value })} /></div>
              </div>
              {validityError && <p className="text-xs text-destructive">O fim não pode ser antes do início.</p>}
              {!validityError && validity.end && validity.end < now && validity.row.status !== "inactive" && <p className="text-xs text-destructive">Essa data já passou: o projeto será inativado na próxima madrugada.</p>}
              {validity.row.status === "inactive" && <p className="text-xs text-muted-foreground">O projeto está inativo. Depois de prorrogar, reative-o na tela do projeto.</p>}
              <DialogFooter className="gap-2 sm:justify-between">
                <Button type="button" variant="ghost" disabled={busy || (!validity.start && !validity.end)} onClick={() => setValidity({ ...validity, start: "", end: "" })}>Limpar datas</Button>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => setValidity(null)}>Cancelar</Button>
                  <Button type="submit" disabled={busy || !!validityError}>Salvar</Button>
                </div>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {status.dialog}
      {boardsFor && <ProjectBoardsDialog projectId={boardsFor.project_id} projectName={boardsFor.name} open onOpenChange={(o) => !o && setBoardsFor(null)} />}
    </section>
  );
}
