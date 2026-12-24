import { useMemo, useState } from "react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { AlertTriangle, Check, ChevronsUpDown, ExternalLink, Github, Loader2, Lock, RefreshCw, Unplug } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useBoardStatuses } from "@/hooks/useBoardStatuses";
import { useBoardFrozen } from "@/hooks/useBoardFrozen";
import {
  connectGithubAccount, useBoardGithubIssues, useBoardGithubLink, useGithubAccount, useLinkBoardToGithub,
  useSyncBoardGithub, useUnlinkBoardFromGithub, type GithubSyncCounts,
} from "@/hooks/useBoardGithubLink";
import { githubPendingLabel } from "@/lib/githubIssueSync";
import { cn } from "@/lib/utils";

const isDelivered = (name: string | undefined) => (name ?? "").trim().toLowerCase() === "entregue";

function summarize(c: GithubSyncCounts | undefined): string {
  if (!c) return "Sincronização concluída.";
  const parts = [
    c.created && `${c.created} criada(s)`,
    c.delivered && `${c.delivered} entregue(s)`,
    c.reopened && `${c.reopened} reaberta(s)`,
    c.removed && `${c.removed} na Lixeira`,
    c.updated && `${c.updated} com título atualizado`,
    c.pending && `${c.pending} pendente(s)`,
  ].filter(Boolean);
  const text = parts.length ? parts.join(", ") : "nada mudou";
  return `GitHub: ${text}.${c.truncated ? " Só as primeiras 1.000 issues abertas foram lidas." : ""}`;
}

const RULES = [
  ["Issue aberta ou reaberta", "vira demanda na etapa de entrada"],
  ["Issue fechada", "leva a demanda para Entregue"],
  ["Título da issue editado", "o título da demanda acompanha"],
  ["Issue apagada ou transferida", "a demanda vai para a Lixeira (30 dias)"],
];

export function BoardGithubTab({ boardId, canManage = false }: { boardId: string; canManage?: boolean }) {
  const queryClient = useQueryClient();
  const linkQuery = useBoardGithubLink(boardId);
  const link = linkQuery.data ?? null;
  const issuesQuery = useBoardGithubIssues(link ? boardId : null);
  const { data: statuses } = useBoardStatuses(boardId);
  const frozen = useBoardFrozen(boardId);
  const account = useGithubAccount(boardId, canManage && linkQuery.isSuccess);
  const linkBoard = useLinkBoardToGithub(boardId);
  const unlinkBoard = useUnlinkBoardFromGithub(boardId);
  const syncNow = useSyncBoardGithub(boardId);

  const [connecting, setConnecting] = useState(false);
  const [repoOpen, setRepoOpen] = useState(false);
  const [repo, setRepo] = useState<string | null>(null);
  const [stageChoice, setStageChoice] = useState<string | null>(null);

  const stages = useMemo(
    () => (statuses ?? []).filter((s) => s.is_active && !isDelivered(s.status?.name)),
    [statuses],
  );
  const defaultStage = useMemo(
    () => stages.find((s) => (s.status?.name ?? "").trim().toLowerCase() === "a iniciar") ?? stages[0],
    [stages],
  );
  const stageId = stageChoice ?? defaultStage?.status_id ?? null;
  const stageName = (id: string | null) =>
    (statuses ?? []).find((s) => s.status_id === id)?.status?.name ?? defaultStage?.status?.name ?? "etapa de entrada do quadro";

  const connected = account.data?.connected === true;
  const repos = account.data?.repos ?? [];

  const handleConnect = async () => {
    if (!canManage) return;
    setConnecting(true);
    try {
      await connectGithubAccount();
      await queryClient.invalidateQueries({ queryKey: ["github-account"] });
      toast.success("Conta do GitHub conectada.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível conectar ao GitHub.");
    } finally {
      setConnecting(false);
    }
  };

  const handleLink = () => {
    if (!canManage || !repo) return;
    linkBoard.mutate(
      { repo_full_name: repo, open_status_id: stageId },
      {
        onSuccess: (data) => toast.success(`Quadro ligado a ${repo}. ${summarize(data.counts)}`),
        onError: (error) => toast.error(error.message),
      },
    );
  };

  const handleReconnect = async () => {
    if (!link) return;
    if (!canManage) return;
    setConnecting(true);
    try {
      if (!connected) {
        await connectGithubAccount();
        await queryClient.invalidateQueries({ queryKey: ["github-account"] });
      }
      const data = await linkBoard.mutateAsync({ repo_full_name: link.repo_full_name, open_status_id: link.open_status_id });
      toast.success(`Reconectado a ${link.repo_full_name}. ${summarize(data.counts)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível reconectar.");
    } finally {
      setConnecting(false);
    }
  };

  const handleSync = () =>
    canManage && syncNow.mutate(undefined, {
      onSuccess: (data) => {
        if (data.reconnectRequired) toast.warning("A ligação precisa ser reconectada por um administrador do repositório.");
        else toast.success(summarize(data.counts));
      },
      onError: (error) => toast.error(error.message),
    });

  const handleUnlink = () =>
    canManage && unlinkBoard.mutate(undefined, {
      onSuccess: (data) =>
        toast.success(
          data.hook_removed
            ? "Ligação desligada. As demandas foram mantidas."
            : "Ligação desligada. As demandas foram mantidas; remova o aviso (webhook) do SoMA nas configurações do repositório.",
        ),
      onError: (error) => toast.error(error.message),
    });

  if (linkQuery.isLoading) {
    return (
      <Card role="status" aria-label="Carregando ligação com o GitHub">
        <CardHeader><Skeleton className="h-6 w-48" /><Skeleton className="h-4 w-72" /></CardHeader>
        <CardContent><Skeleton className="h-24 w-full" /></CardContent>
      </Card>
    );
  }

  if (linkQuery.isError) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Não foi possível carregar a ligação com o GitHub</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>Isso não significa que a ligação foi removida. Tente novamente.</p>
          <Button variant="outline" size="sm" onClick={() => linkQuery.refetch()}>Tentar novamente</Button>
        </AlertDescription>
      </Alert>
    );
  }

  const rules = (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {RULES.map(([from, to]) => (
        <div key={from} className="flex flex-col border-l-2 border-primary/40 pl-3">
          <dt className="font-medium">{from}</dt>
          <dd className="text-muted-foreground">{to}</dd>
        </div>
      ))}
    </dl>
  );

  const readOnlyNotice = (
    <Alert>
      <Lock className="h-4 w-4" />
      <AlertTitle>Somente leitura</AlertTitle>
      <AlertDescription>Somente o dono e os administradores deste quadro podem escolher a conta e o repositório ou alterar a integração.</AlertDescription>
    </Alert>
  );

  if (!link && !canManage) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg"><Github className="h-5 w-5" aria-hidden /> GitHub</CardTitle>
          <CardDescription>Este quadro ainda não está ligado a um repositório do GitHub.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">{readOnlyNotice}{rules}</CardContent>
      </Card>
    );
  }

  // ---------- Not linked yet ----------
  if (!link) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg"><Github className="h-5 w-5" aria-hidden /> GitHub</CardTitle>
          <CardDescription>
            Ligue este quadro a um repositório: as issues entram como demandas e o estado de cada issue comanda a etapa da demanda.
            Mexer na demanda não altera a issue.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {rules}

          <section className="space-y-2" aria-labelledby="gh-step-account">
            <h3 id="gh-step-account" className="text-sm font-semibold">1. Sua conta do GitHub</h3>
            {account.isLoading ? (
              <Skeleton className="h-9 w-56" />
            ) : account.isError ? (
              <div className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                <span>{account.error.message}</span>
                <Button variant="outline" size="sm" onClick={() => account.refetch()}>Tentar novamente</Button>
              </div>
            ) : connected ? (
              <div className="flex max-w-2xl flex-wrap items-center gap-4 rounded-xl border border-primary/20 bg-primary/5 p-4 sm:flex-nowrap sm:p-5">
                <div className="relative shrink-0">
                  <Avatar className="h-14 w-14 rounded-xl border border-border bg-background shadow-sm">
                    {account.data?.login && (
                      <AvatarImage
                        src={`https://github.com/${encodeURIComponent(account.data.login)}.png?size=128`}
                        alt={`Foto de @${account.data.login} no GitHub`}
                        className="object-cover"
                        referrerPolicy="no-referrer"
                      />
                    )}
                    <AvatarFallback className="rounded-xl bg-background text-muted-foreground"><Github className="h-7 w-7" aria-hidden /></AvatarFallback>
                  </Avatar>
                  <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground">
                    <Check className="h-3 w-3" aria-hidden />
                  </span>
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Conta conectada</p>
                  <p className="break-all text-base font-semibold tracking-tight">@{account.data?.login ?? "GitHub"}</p>
                  <p className="text-xs text-muted-foreground">Pronta para escolher um repositório</p>
                </div>
                <Button variant="outline" size="sm" className="ml-auto w-full shrink-0 gap-2 bg-background sm:w-auto" onClick={handleConnect} disabled={connecting}>
                  {connecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden />}
                  Trocar conta
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {account.data?.reconnectRequired && (
                  <p className="text-sm text-muted-foreground">Seu acesso ao GitHub precisa ser renovado.</p>
                )}
                <Button onClick={handleConnect} disabled={connecting}>
                  {connecting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Github className="mr-2 h-4 w-4" />}
                  {account.data?.reconnectRequired ? "Reconectar GitHub" : "Conectar GitHub"}
                </Button>
                <p className="text-xs text-muted-foreground">Abre a autorização do GitHub em outra janela. Use uma conta que administre o repositório.</p>
              </div>
            )}
          </section>

          <section className={cn("space-y-2", !connected && "opacity-50")} aria-labelledby="gh-step-repo">
            <h3 id="gh-step-repo" className="text-sm font-semibold">2. Repositório</h3>
            <Popover open={repoOpen} onOpenChange={setRepoOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" aria-expanded={repoOpen} aria-label="Repositório" disabled={!connected} className="w-full max-w-md justify-between font-normal">
                  <span className="truncate">{repo ?? "Escolha um repositório"}</span>
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                <Command>
                  <CommandInput placeholder="Buscar repositório..." />
                  <CommandList>
                    <CommandEmpty>Nenhum repositório que você administra foi encontrado.</CommandEmpty>
                    <CommandGroup>
                      {repos.map((r) => (
                        <CommandItem
                          key={r.id}
                          value={r.full_name}
                          disabled={!r.has_issues}
                          onSelect={() => { setRepo(r.full_name); setRepoOpen(false); }}
                        >
                          <Check className={cn("mr-2 h-4 w-4", repo === r.full_name ? "opacity-100" : "opacity-0")} />
                          <span className="truncate">{r.full_name}</span>
                          {r.private && <Lock className="ml-2 h-3 w-3 text-muted-foreground" aria-label="Privado" />}
                          {!r.has_issues && <span className="ml-auto text-xs text-muted-foreground">issues desativadas</span>}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            <p className="text-xs text-muted-foreground">Lista privada da sua conta autorizada: aparecem apenas os repositórios que você administra no GitHub. A conta de outro administrador não é compartilhada.</p>
          </section>

          <section className={cn("space-y-3", !connected && "opacity-50")} aria-labelledby="gh-step-stage">
            <h3 id="gh-step-stage" className="text-sm font-semibold">3. Etapas</h3>
            <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="gh-open-stage">Issue aberta ou reaberta vai para</Label>
                <Select value={stageId ?? undefined} onValueChange={setStageChoice} disabled={!connected || stages.length === 0}>
                  <SelectTrigger id="gh-open-stage"><SelectValue placeholder="Etapa de entrada" /></SelectTrigger>
                  <SelectContent>
                    {stages.map((s) => <SelectItem key={s.status_id} value={s.status_id}>{s.status?.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <span className="text-sm font-medium leading-none">Issue fechada vai para</span>
                <p className="flex h-10 items-center rounded-md border border-dashed px-3 text-sm text-muted-foreground">Entregue (fixo)</p>
              </div>
            </div>
          </section>

          <div className="flex flex-wrap items-center gap-3 border-t pt-4">
            <Button onClick={handleLink} disabled={!connected || !repo || linkBoard.isPending}>
              {linkBoard.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {linkBoard.isPending ? "Ligando e importando…" : "Ligar e importar issues abertas"}
            </Button>
            <p className="text-xs text-muted-foreground">As issues abertas agora entram no quadro; limites mensais do plano e do quadro continuam valendo.</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  // ---------- Linked ----------
  const issues = issuesQuery.data ?? [];
  const fromGithub = issues.filter((i) => i.demand_id && !i.removed_at).length;
  const pending = issues.filter((i) => i.pending_reason);
  const needsReconnect = link.state === "needs_reconnect";

  return (
    <Card>
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
        <div className="min-w-0 space-y-1">
          <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
            <Github className="h-5 w-5 shrink-0" aria-hidden />
            {link.repo_html_url ? (
              <a href={link.repo_html_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 hover:text-primary">
                <span className="truncate">{link.repo_full_name}</span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
              </a>
            ) : (
              <span className="truncate">{link.repo_full_name}</span>
            )}
            <Badge variant={needsReconnect ? "destructive" : "secondary"}>
              {needsReconnect ? "Precisa reconectar" : frozen ? "Em pausa" : "Ativa"}
            </Badge>
          </CardTitle>
          <CardDescription>As issues deste repositório entram no quadro como demandas. Mexer na demanda não altera a issue.</CardDescription>
        </div>
        {canManage && <div className="flex shrink-0 flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={handleSync} disabled={syncNow.isPending || needsReconnect}>
            <RefreshCw className={cn("mr-2 h-4 w-4", syncNow.isPending && "animate-spin")} />
            {syncNow.isPending ? "Sincronizando…" : "Sincronizar agora"}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={unlinkBoard.isPending}>
                <Unplug className="mr-2 h-4 w-4" /> Desligar
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Desligar o GitHub deste quadro?</AlertDialogTitle>
                <AlertDialogDescription>
                  As demandas já criadas continuam no quadro, mas deixam de acompanhar as issues. Novas issues de {link.repo_full_name} não entram mais.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction onClick={handleUnlink}>Desligar</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>}
      </CardHeader>
      <CardContent className="space-y-5">
        {!canManage && readOnlyNotice}
        {needsReconnect && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>A ligação precisa ser reconectada</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>Quem conectou perdeu o acesso ao repositório ou saiu da equipe. Um administrador do repositório pode reconectar com a própria conta.</p>
              {canManage && <Button size="sm" onClick={handleReconnect} disabled={connecting || linkBoard.isPending}>
                {(connecting || linkBoard.isPending) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Reconectar com a minha conta
              </Button>}
            </AlertDescription>
          </Alert>
        )}

        {frozen && !needsReconnect && (
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Sincronização em pausa</AlertTitle>
            <AlertDescription>O projeto deste quadro está inativo. As issues voltam a entrar quando o projeto for reativado e você sincronizar.</AlertDescription>
          </Alert>
        )}

        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted-foreground">Conectado por</dt>
            <dd className="mt-1 font-medium">{link.connected_by_name ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted-foreground">Última sincronização</dt>
            <dd className="mt-1 font-medium">
              {link.last_synced_at ? format(new Date(link.last_synced_at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR }) : "Ainda não houve"}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted-foreground">Demandas vindas do GitHub</dt>
            <dd className="mt-1 font-medium">
              {issuesQuery.isLoading ? <Skeleton className="h-5 w-10" /> : issuesQuery.isError ? (
                <button type="button" className="text-destructive underline" onClick={() => issuesQuery.refetch()}>Erro ao contar — tentar de novo</button>
              ) : fromGithub}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted-foreground">Etapas</dt>
            <dd className="mt-1 font-medium">Aberta → {stageName(link.open_status_id)} · Fechada → Entregue</dd>
          </div>
        </dl>

        {link.last_error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Último erro</AlertTitle>
            <AlertDescription className="break-words">{link.last_error}</AlertDescription>
          </Alert>
        )}

        {pending.length > 0 && (
          <section aria-labelledby="gh-pending" className="space-y-2">
            <h3 id="gh-pending" className="text-sm font-semibold">Pendências ({pending.length})</h3>
            <ul className="max-h-64 divide-y overflow-y-auto rounded-md border">
              {pending.map((i) => (
                <li key={i.id} className="flex flex-col gap-0.5 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <span className="min-w-0 truncate">
                    {i.html_url ? (
                      <a href={i.html_url} target="_blank" rel="noopener noreferrer" className="font-mono text-muted-foreground hover:text-primary">#{i.issue_number}</a>
                    ) : (
                      <span className="font-mono text-muted-foreground">#{i.issue_number}</span>
                    )}{" "}
                    {i.issue_title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{githubPendingLabel(i.pending_reason)}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Resolvida a causa, use Sincronizar agora para aplicar.</p>
          </section>
        )}

        <div className="border-t pt-4">{rules}</div>
      </CardContent>
    </Card>
  );
}
