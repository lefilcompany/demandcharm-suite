import type { PerformanceAllocationDetail } from "@/lib/finance/projectRollup";
import { formatBRL } from "@/lib/finance/engine";

interface Props {
  general: { fixed: number; operational: number; admin: number };
  performance: number;
  details: PerformanceAllocationDetail[];
}

const monthLabel = (month?: string) => month ? `${month.substring(5, 7)}/${month.substring(0, 4)}` : "Período";

/** Origem do rateio indireto, compartilhada pela DRE do projeto e pelo Sumário consolidado. */
export function AllocationBreakdown({ general, performance, details }: Props) {
  const groups = new Map<string, PerformanceAllocationDetail[]>();
  for (const detail of details) {
    const key = `${detail.competence ?? ""}:${detail.cost_id}:${detail.performance_id}`;
    groups.set(key, [...(groups.get(key) ?? []), detail]);
  }
  return (
    <div className="mt-2 space-y-3 text-xs">
      <div>
        <p className="font-medium">Custos gerais da equipe</p>
        <dl className="mt-1 space-y-1 opacity-75">
          <div className="flex justify-between gap-3"><dt>Fixo</dt><dd className="tabular-nums">{formatBRL(general.fixed)}</dd></div>
          <div className="flex justify-between gap-3"><dt>Operacional</dt><dd className="tabular-nums">{formatBRL(general.operational)}</dd></div>
          <div className="flex justify-between gap-3"><dt>Administrativo</dt><dd className="tabular-nums">{formatBRL(general.admin)}</dd></div>
        </dl>
      </div>
      <div className="flex justify-between gap-3 border-t border-current/10 pt-2">
        <span className="font-medium">Custos por performance</span><span className="tabular-nums">{formatBRL(performance)}</span>
      </div>
      {groups.size > 0 && <div className="space-y-2">
        {[...groups.entries()].map(([key, rows]) => {
          const first = rows[0];
          const total = rows.reduce((acc, row) => acc + Math.round(Number(row.amount) * 100), 0) / 100;
          return <div key={key} className="rounded-md border border-current/10 p-2">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="font-medium">{monthLabel(first.competence)} · {first.cost_name} · {first.performance_name}</span>
              <span className="tabular-nums">{formatBRL(total)}</span>
            </div>
            <p className="mt-0.5 opacity-65">Origem {formatBRL(Number(first.source_amount))} · parte da performance {formatBRL(Number(first.performance_amount))}</p>
            <ul className="mt-1.5 space-y-1 opacity-75">
              {rows.map((row) => <li key={`${row.project_id}-${row.competence}`} className="flex flex-wrap justify-between gap-2">
                <span>{row.project_name} · {row.days}/{row.total_days} dias ativos</span><span className="tabular-nums">{formatBRL(Number(row.amount))}</span>
              </li>)}
            </ul>
          </div>;
        })}
      </div>}
      {performance !== 0 && !groups.size && <p className="opacity-65">O detalhe por custo não está disponível neste fechamento antigo; o total guardado foi preservado.</p>}
    </div>
  );
}
