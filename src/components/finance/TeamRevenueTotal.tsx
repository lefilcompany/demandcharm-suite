import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronDown, RotateCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { formatBRL, formatPct } from "@/lib/finance/engine";
import { notesCheck, type NotesCheck, type NotesProject } from "@/lib/finance/dataPresence";
import { useTeamProjectsFinance } from "@/hooks/useTeamProjectsFinance";
import { OpsLabel } from "@/components/ops/OpsParts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

interface Summary {
  tax_rate: number;
  gross: number;
  tax: number;
  entries?: number;
  projects: (NotesProject & { gross: number })[];
}

const notesLabel = (n: number) => `${n.toLocaleString("pt-BR")} ${n === 1 ? "nota lançada" : "notas lançadas"}`;

/**
 * Faturamento geral da equipe no período: notas de projetos com o financeiro ligado (pró-bono fora).
 * Projetos desligados ficam somente no aviso próprio. Faturamento antigo sem projeto aparece na linha
 * "Sem projeto", para que o total nunca conte nada duas vezes. A conferência compara as notas elegíveis
 * com o resultado dos projetos, projeto a projeto.
 */
export function TeamRevenueTotal({ teamId, from, to, compactView = false }: { teamId: string | null; from: string; to: string; compactView?: boolean }) {
  const { user } = useAuth();
  const ml = (m: string) => `${m.substring(5, 7)}/${m.substring(0, 4)}`;
  const label = from === to ? ml(from) : `${ml(from)} a ${ml(to)}`;
  const q = useQuery({
    queryKey: ["team-revenue-summary", teamId, from, to, user?.id],
    enabled: !!user && !!teamId && from <= to,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_team_revenue_summary_range", { _team_id: teamId!, _from: `${from}-01`, _to: `${to}-01` });
      if (error) throw error;
      return (data ?? null) as unknown as Summary | null;
    },
  });
  const projects = useTeamProjectsFinance(teamId, from, to);

  if (!teamId) return null;
  if (q.isError) return <p className="text-sm text-muted-foreground">Não foi possível carregar o faturamento geral da equipe.</p>;
  if (!q.data) return null;

  const s = q.data;
  const rows = s.projects ?? [];
  const net = s.gross - s.tax;
  const forbidden = projects.isError && String((projects.error as { message?: string } | null)?.message).includes("FORBIDDEN");
  const check = projects.data ? notesCheck(s, projects.data) : null;
  const inResults = new Set((projects.data ?? []).map((p) => p.project_id));

  return (
    <section className="rounded-xl border bg-card p-4 space-y-3" aria-label="Faturamento geral da equipe">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <OpsLabel>Faturamento geral da equipe · {label}</OpsLabel>
          <p className="text-2xl font-semibold tabular-nums leading-tight">{formatBRL(s.gross)}</p>
          {s.entries != null && <p className="text-xs text-muted-foreground">{s.entries > 0 ? `${notesLabel(Number(s.entries))} no período` : "Nenhuma nota lançada no período"}</p>}
        </div>
        <div className="text-right text-xs text-muted-foreground tabular-nums">
          <p>NF {formatPct(s.tax_rate)} · {formatBRL(s.tax)}</p>
          <p className="text-sm font-medium text-foreground">Líquido {formatBRL(net)}</p>
        </div>
      </div>

      {!forbidden && (projects.isError ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs text-muted-foreground">
          Não foi possível conferir as notas com o resultado dos projetos.
          <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => projects.refetch()}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar de novo</Button>
        </div>
      ) : !check ? <Skeleton className="h-10 w-full" /> : <NotesCheckNote check={check} />)}

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum faturamento lançado neste período.</p>
      ) : (
        <Collapsible defaultOpen={!compactView}>
          {compactView && <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Detalhar faturamento por projeto ({rows.length})<ChevronDown className="h-3.5 w-3.5 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none" aria-hidden />
          </CollapsibleTrigger>}
          <CollapsibleContent>
        <ul className={cn("divide-y rounded-lg border", compactView && "mt-2 max-h-80 overflow-y-auto overscroll-contain")} aria-label="Faturamento por projeto" tabIndex={compactView ? 0 : undefined}>
          {rows.map((r) => {
            const outside = !!check && !(r.project_id && inResults.has(r.project_id));
            return (
              <li key={r.project_id ?? "no-project"} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className={cn("block truncate", !r.project_id && "text-muted-foreground")}>{r.name}</span>
                  {(r.entries != null || outside) && (
                    <span className="block text-[11px] leading-tight text-muted-foreground tabular-nums">
                      {[r.entries != null ? `${Number(r.entries)} ${Number(r.entries) === 1 ? "nota" : "notas"}` : null,
                        r.tax != null ? `impostos ${formatBRL(Number(r.tax))}` : null,
                        outside ? "fora do resultado · sem projeto" : null].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </span>
                <span className="tabular-nums font-medium shrink-0">{formatBRL(Number(r.gross))}</span>
              </li>
            );
          })}
        </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}

/** Notes × project results: every note must appear exactly once, with its tax. */
function NotesCheckNote({ check: c }: { check: NotesCheck }) {
  const open = c.diffs.filter((d) => !d.closed), closed = c.diffs.filter((d) => d.closed);
  const diff = (a: number, b: number) => formatBRL(Math.round((b - a) * 100) / 100);
  return (
    <div role="status" aria-label="Conferência das notas" className={cn("space-y-1.5 rounded-lg border px-3 py-2 text-xs", open.length ? "border-destructive/40" : "bg-muted/40")}>
      {open.length === 0 ? (
        <p className="flex items-start gap-2">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
          <span>
            <strong className="font-medium">Notas conferem com o resultado dos projetos.</strong>{" "}
            <span className="tabular-nums">{formatBRL(c.insideGross)}</span> em notas = <span className="tabular-nums">{formatBRL(c.panelGross)}</span> de faturamento no resultado
            {c.insideTax != null && <> · impostos <span className="tabular-nums">{formatBRL(c.insideTax)}</span> = <span className="tabular-nums">{formatBRL(c.panelTax)}</span></>}. Nenhuma nota conta duas vezes.
          </span>
        </p>
      ) : (
        <div className="flex items-start gap-2 text-destructive">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <div className="min-w-0 space-y-1">
            <p className="font-medium">As notas não conferem com o resultado em {open.length} {open.length === 1 ? "projeto" : "projetos"}.</p>
            <ul className="space-y-0.5 tabular-nums">
              {open.map((d) => (
                <li key={d.id ?? d.name}>
                  {d.name}: notas {formatBRL(d.notesGross)} · resultado {formatBRL(d.panelGross)} (diferença {diff(d.notesGross, d.panelGross)})
                  {d.notesTax != null && d.notesTax !== d.panelTax && <> · impostos {formatBRL(d.notesTax)} × {formatBRL(d.panelTax)}</>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {c.outside.length > 0 && (
        <p className="pl-5 text-muted-foreground">
          <span className="tabular-nums">{formatBRL(c.outsideGross)}</span> sem projeto {c.outside.length === 1 ? "fica" : "ficam"} fora do resultado dos projetos: {c.outside.map((o) => o.name).join(", ")}. Projetos com o financeiro desligado aparecem somente no aviso próprio.
        </p>
      )}
      {closed.length > 0 && (
        <p className="pl-5 text-muted-foreground">Meses fechados respondem pela fotografia do fechamento e seus ajustes, por isso diferem das notas em: {closed.map((d) => d.name).join(", ")}.</p>
      )}
    </div>
  );
}
