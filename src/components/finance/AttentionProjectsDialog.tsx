import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCanManageFinance } from "@/hooks/useProjectFinance";
import { ProjectRevenue } from "./ProjectRevenue";

export interface AttentionProject { id: string; name: string; financeOff?: boolean; clientName?: string | null }

/** Uses the same billing editor and permission check as the project's financial panel. */
export function AttentionProjectsDialog({ projects, teamId }: { projects: AttentionProject[]; teamId: string | null }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<AttentionProject | null>(null);
  const access = useCanManageFinance(open ? teamId : null);
  return <>
    <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => { setSelected(null); setOpen(true); }}>Ver projetos</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-4xl max-h-[90dvh] overflow-y-auto rounded-xl shadow-xl">
        <DialogHeader>
          <DialogTitle>{selected ? `Faturamento · ${selected.name}` : "Projetos que precisam de atenção"}</DialogTitle>
          <DialogDescription>{selected ? "Confira os contratos e configure as parcelas nos meses corretos. Nenhum valor é lançado automaticamente." : "Projetos deste aviso. Escolha um para conferir ou configurar o faturamento sem sair do painel."}</DialogDescription>
        </DialogHeader>
        {selected ? <div className="space-y-4">
          <Button variant="ghost" size="sm" onClick={() => setSelected(null)}><ArrowLeft className="mr-2 h-4 w-4" />Voltar aos projetos</Button>
          {selected.financeOff && <p className="rounded-lg border bg-primary/5 p-3 text-sm"><strong>Controle financeiro desligado.</strong> Este projeto já tem faturamento, mas continua fora do resultado dos projetos e do rateio. Conferir ou editar os contratos não liga o controle financeiro.</p>}
          {access.isError ? <p role="alert" className="text-sm text-destructive">Não foi possível verificar sua permissão. <Button variant="link" onClick={() => access.refetch()}>Tentar novamente</Button></p> : access.isLoading ? <p role="status">Verificando permissão…</p> : <>
            {!access.data && <p className="text-sm text-muted-foreground">Somente consulta. Você não tem permissão para editar o faturamento.</p>}
            <ProjectRevenue key={selected.id} projectId={selected.id} teamId={teamId} canManage={!!access.data} />
          </>}
        </div> : <ul className="space-y-3">
          {projects.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
            <AlertTriangle className="h-5 w-5 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold break-words">{p.name}</h3>
              {p.clientName && <p className="text-xs text-muted-foreground">{p.clientName}</p>}
              <p className="mt-1 text-xs text-primary">{p.financeOff ? "Faturamento cadastrado · controle financeiro desligado" : "Sem faturamento lançado no período selecionado"}</p>
            </div>
            <Button size="sm" disabled={!p.id || !teamId} onClick={() => setSelected(p)} aria-label={`Abrir faturamento de ${p.name}`}><Receipt className="mr-2 h-4 w-4" />{p.financeOff ? "Conferir faturamento" : "Configurar faturamento"}</Button>
            {p.financeOff && <Button asChild size="sm" variant="outline"><Link to="/app/finance?aba=byProject" onClick={() => setOpen(false)}>Revisar controle financeiro</Link></Button>}
          </li>)}
          {!projects.length && <li className="text-sm text-muted-foreground">Nenhum projeto pendente neste aviso.</li>}
        </ul>}
      </DialogContent>
    </Dialog>
  </>;
}