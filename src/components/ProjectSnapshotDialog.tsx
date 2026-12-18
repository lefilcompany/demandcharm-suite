import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Download, FileSpreadsheet, FileText, ListTodo, Landmark, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SnapshotColumn, SnapshotDemandInput } from "@/lib/kanbanSnapshot";
import { buildProjectSnapshot, projectSnapshotToCSV } from "@/lib/projectSnapshot";
import { generateProjectSnapshotPDF } from "@/lib/projectSnapshotPdf";
import { useBoardsColumns } from "@/hooks/useBoardsColumns";
import { Checkbox } from "@/components/ui/checkbox";
import { MonthRangeField } from "@/components/ops/MonthRangeField";
import { useFinanceAccess } from "@/hooks/useFinance";
import { useAuth } from "@/lib/auth";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { currentMonthSP } from "@/lib/finance/currentMonth";
import { revenueDeductions, type DreMonth } from "@/lib/finance/dre";
import { dreCsv } from "@/lib/finance/dreExport";
import { projectResult } from "@/lib/finance/projectRollup";
import { downloadFinancePdf } from "@/lib/finance/pdfExport";

interface ProjectSnapshotDialogProps {
  projectId: string;
  teamId: string | null;
  projectName: string;
  authorName: string;
  filteredDemands: (SnapshotDemandInput & { board_id?: string | null; boards?: { name?: string | null } | null })[];
  allDemands: (SnapshotDemandInput & { board_id?: string | null; boards?: { name?: string | null } | null })[];
  hasActiveFilters: boolean;
}

type Scope = "filtered" | "all";

export function ProjectSnapshotDialog({
  projectId,
  teamId,
  projectName,
  authorName,
  filteredDemands,
  allDemands,
  hasActiveFilters,
}: ProjectSnapshotDialogProps) {
  const [open, setOpen] = useState(false);
  const [includeDemands, setIncludeDemands] = useState(true);
  const [includeFinance, setIncludeFinance] = useState(false);
  const [from, setFrom] = useState(currentMonthSP);
  const [to, setTo] = useState(currentMonthSP);
  const { user } = useAuth();
  const access = useFinanceAccess(teamId);
  const canExportFinance = access.canAny("finance.export");
  const financeSelected = includeFinance && canExportFinance;
  const validRange = /^\d{4}-\d{2}$/.test(from) && /^\d{4}-\d{2}$/.test(to) && from <= to;
  const finance = useQuery({
    queryKey: ["project-snapshot-finance", projectId, from, to, user?.id],
    enabled: open && financeSelected && validRange && !!user,
    queryFn: async () => {
      const [overview, info] = await Promise.all([
        supabase.rpc("get_project_finance_overview", { _project_id: projectId, _from: `${from}-01`, _to: `${to}-01` }),
        supabase.from("projects").select("is_pro_bono, client:finance_clients(name), performance:team_performances(name)").eq("id", projectId).single(),
      ]);
      if (overview.error) throw overview.error;
      if (info.error) throw info.error;
      return { months: (overview.data ?? []) as unknown as DreMonth[], info: info.data };
    },
  });
  const ready = (includeDemands || financeSelected) && (!financeSelected || (validRange && finance.isSuccess && !finance.isFetching && !!finance.data?.months.length));
  const [scope, setScope] = useState<Scope>(hasActiveFilters ? "filtered" : "all");

  const boardIds = useMemo(
    () => Array.from(new Set(allDemands.map((d) => d.board_id).filter(Boolean) as string[])),
    [allDemands]
  );
  const { data: columnsByBoard = {} } = useBoardsColumns(boardIds);

  const demands = scope === "filtered" ? filteredDemands : allDemands;
  const scopeLabel = scope === "filtered" ? "Somente o que está sendo visto" : "Projeto inteiro";

  const snapshot = useMemo(() => {
    const grouped = new Map<
      string,
      { boardId: string; boardName: string; columns: SnapshotColumn[]; demands: SnapshotDemandInput[] }
    >();
    demands.forEach((d) => {
      const boardId = d.board_id || "sem-quadro";
      if (!grouped.has(boardId)) {
        grouped.set(boardId, {
          boardId,
          boardName: d.boards?.name || "Sem quadro",
          columns: (columnsByBoard as Record<string, SnapshotColumn[]>)[boardId] || [],
          demands: [],
        });
      }
      grouped.get(boardId)!.demands.push(d);
    });

    return buildProjectSnapshot({
      projectName: projectName || "Projeto",
      authorName: authorName || "—",
      scopeLabel,
      boards: Array.from(grouped.values()),
    });
  }, [demands, columnsByBoard, projectName, authorName, scopeLabel]);

  const downloadCsv = (csv: string, filename: string) => {
    const blob = new Blob([csv.startsWith("\ufeff") ? csv : "\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const handleExport = (format: "pdf" | "csv") => {
    if (!ready) return;
    try {
      const slug = (projectName || "projeto").toLowerCase().normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
      // Prepare the authorized financial report before starting any download.
      let financialCsv: string | null = null;
      if (financeSelected && finance.data) {
        const { months, info } = finance.data;
        const result = projectResult(months, { proBono: !!info.is_pro_bono });
        financialCsv = dreCsv(months, revenueDeductions(months), result.totals.hours, {
          project: projectName, client: info.client?.name, performance: info.performance?.name,
          from, to, generatedBy: authorName, marginTarget: result.totals.marginTarget, proBono: !!info.is_pro_bono,
        });
      }
      if (includeDemands) {
        if (format === "pdf") generateProjectSnapshotPDF(snapshot);
        else downloadCsv(projectSnapshotToCSV(snapshot), `resumo-projeto-${slug}-${new Date().toISOString().substring(0, 10)}.csv`);
      }
      if (financialCsv) {
        const base = `resumo-financeiro-${slug}-${from}-a-${to}`;
        if (format === "pdf") downloadFinancePdf(financialCsv, `Resumo financeiro · ${projectName} · ${from} a ${to}`, `${base}.pdf`);
        else downloadCsv(financialCsv, `${base}.csv`);
      }
      toast.success(includeDemands && financeSelected ? "Resumos de demandas e financeiro baixados" : financeSelected ? "Resumo financeiro baixado" : "Resumo das demandas baixado");
      setOpen(false);
    } catch {
      toast.error("Não foi possível baixar os resumos. Tente novamente.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button aria-label="Baixar resumo" className="flex items-center gap-1.5 p-2 md:px-3 md:py-1.5 rounded-lg border border-border/60 hover:bg-muted/60 transition-colors">
          <Download className="h-4 w-4 text-muted-foreground" />
          <span className="hidden md:inline text-xs font-medium text-muted-foreground">Baixar resumo</span>
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Baixar resumo do projeto</DialogTitle>
          <DialogDescription>
            Escolha demandas, financeiro ou os dois. Cada resumo será baixado em um arquivo separado.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${includeDemands ? "border-primary bg-primary/5" : "hover:bg-muted/50"}`}>
              <Checkbox aria-label="Resumo das demandas" checked={includeDemands} onCheckedChange={(v) => setIncludeDemands(v === true)} className="mt-1" />
              <span><ListTodo className="mb-2 h-5 w-5 text-primary" /><span className="block text-sm font-semibold">Demandas</span><span className="text-xs text-muted-foreground">Etapas, prazos e situação dos quadros</span></span>
            </label>
            <label className={`flex items-start gap-3 rounded-xl border p-3 transition-colors ${!canExportFinance ? "opacity-60 cursor-not-allowed" : financeSelected ? "cursor-pointer border-primary bg-primary/5" : "cursor-pointer hover:bg-muted/50"}`}>
              <Checkbox aria-label="Resumo financeiro" checked={financeSelected} disabled={!canExportFinance} onCheckedChange={(v) => setIncludeFinance(v === true)} className="mt-1" />
              <span><Landmark className="mb-2 h-5 w-5 text-primary" /><span className="block text-sm font-semibold">Financeiro</span><span className="text-xs text-muted-foreground">{canExportFinance ? "Faturamento, custos, rateio e resultado" : "Requer permissão para exportar o financeiro"}</span></span>
            </label>
          </div>
          {includeDemands && <div className="space-y-2">
            <Label className="text-sm font-medium">Demandas a incluir</Label>
            <RadioGroup value={scope} onValueChange={(v) => setScope(v as Scope)} className="gap-2">
              <label
                htmlFor="project-scope-filtered"
                className="flex items-start gap-3 rounded-lg border p-3 cursor-pointer hover:border-primary/60 transition-colors"
              >
                <RadioGroupItem value="filtered" id="project-scope-filtered" className="mt-0.5" />
                <span className="text-sm">
                  <span className="font-medium block">Somente o que estou vendo</span>
                  <span className="text-muted-foreground text-xs">
                    {filteredDemands.length} demanda(s) com os filtros atuais
                  </span>
                </span>
              </label>
              <label
                htmlFor="project-scope-all"
                className="flex items-start gap-3 rounded-lg border p-3 cursor-pointer hover:border-primary/60 transition-colors"
              >
                <RadioGroupItem value="all" id="project-scope-all" className="mt-0.5" />
                <span className="text-sm">
                  <span className="font-medium block">Projeto inteiro</span>
                  <span className="text-muted-foreground text-xs">
                    {allDemands.length} demanda(s) no projeto
                  </span>
                </span>
              </label>
            </RadioGroup>
          </div>}

          {financeSelected && <div className="space-y-2 rounded-xl border p-3">
            <Label className="text-sm font-medium">Período do resumo financeiro</Label>
            <MonthRangeField from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
            {!validRange ? <p className="text-xs text-destructive">Selecione um período válido.</p>
              : finance.isError ? <div role="alert" className="text-xs text-destructive">Não foi possível carregar o financeiro deste projeto. Verifique seu acesso ou <button className="underline" onClick={() => finance.refetch()}>tente novamente</button>.</div>
              : finance.isFetching ? <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />Carregando resumo financeiro…</p>
              : finance.data && <p className="text-xs text-muted-foreground">{finance.data.months.length ? `${finance.data.months.length} mês(es) · mesmos valores do resultado financeiro do projeto` : "Nenhum dado financeiro no período selecionado."}</p>}
          </div>}
          {includeDemands && <div className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
            {snapshot.overall.overview.total} demanda(s) · {snapshot.boards.length} quadro(s) ·{" "}
            {snapshot.overall.overview.overdue} atrasada(s)
          </div>}
          {!includeDemands && !financeSelected && <p className="text-xs text-muted-foreground">Selecione pelo menos um resumo para baixar.</p>}

          <div className="grid grid-cols-2 gap-2">
            <Button disabled={!ready} onClick={() => handleExport("pdf")} className="gap-2">
              <FileText className="h-4 w-4" />
              PDF
            </Button>
            <Button disabled={!ready} onClick={() => handleExport("csv")} variant="outline" className="gap-2">
              <FileSpreadsheet className="h-4 w-4" />
              Planilha
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
