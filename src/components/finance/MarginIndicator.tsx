import { AlertTriangle, CheckCircle2, Minus, TrendingDown, HeartHandshake } from "lucide-react";
import { cn } from "@/lib/utils";
import { marginBand, type MarginBand } from "@/lib/finance/engine";

const STYLE: Record<MarginBand, { cls: string; Icon: typeof Minus }> = {
  prejuizo: { cls: "border-destructive/40 bg-destructive/10 text-destructive", Icon: TrendingDown },
  abaixo_meta: { cls: "border-primary/50 bg-primary/10 text-[hsl(28_95%_32%)] dark:text-primary", Icon: AlertTriangle },
  meta_atingida: { cls: "border-success/40 bg-success/10 text-success", Icon: CheckCircle2 },
  sem_dados: { cls: "border-border bg-muted text-muted-foreground", Icon: Minus },
  pro_bono: { cls: "border-border bg-muted text-muted-foreground", Icon: HeartHandshake },
};

/** Selo de margem (1.1-03): cor + ícone + rótulo + desvio em p.p.; nunca só a cor. */
export function MarginIndicator({ result, margin, target, proBono, showText = true, className }: { result: number; margin: number | null; target: number; proBono?: boolean; showText?: boolean; className?: string }) {
  const b = marginBand(result, margin, target, proBono);
  const { cls, Icon } = STYLE[b.band];
  return <span role="status" aria-label={b.ariaLabel} title={b.ariaLabel} data-band={b.band}
    className={cn("inline-flex flex-wrap items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium", cls, className)}>
    <Icon className="size-3.5 shrink-0" aria-hidden />
    <span>{b.label}</span>
    {showText && <span className="font-normal tabular-nums opacity-90" aria-hidden>· {b.text}</span>}
  </span>;
}
