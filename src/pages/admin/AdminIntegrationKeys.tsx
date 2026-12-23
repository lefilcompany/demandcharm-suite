import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { AlertTriangle, Copy, KeyRound, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { SEOHead } from "@/components/SEOHead";

export const INTEGRATION_API_BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/integration-api-v1`;

type PlatformKey = {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  expires_at: string | null;
  last_used_at: string | null;
  created_at: string;
  revoked_at: string | null;
};

const when = (iso: string | null, empty: string) => (iso ? format(new Date(iso), "dd/MM/yyyy HH:mm", { locale: ptBR }) : empty);

export default function AdminIntegrationKeys() {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<PlatformKey | null>(null);

  const keys = useQuery({
    queryKey: ["platform-api-keys"],
    queryFn: async () => {
      const { data, error } = await supabase.from("platform_api_keys")
        .select("id, name, key_prefix, is_active, expires_at, last_used_at, created_at, revoked_at")
        .order("created_at", { ascending: false }).order("id");
      if (error) throw error;
      return (data ?? []) as PlatformKey[];
    },
  });

  const create = useMutation({
    mutationFn: async (keyName: string) => {
      const { data, error } = await supabase.rpc("create_platform_api_key", { _name: keyName });
      if (error) throw error;
      return data as string;
    },
    onSuccess: (key) => {
      setCreated(key);
      setName("");
      qc.invalidateQueries({ queryKey: ["platform-api-keys"] });
    },
    onError: (e: Error) => toast.error(e.message.includes("FORBIDDEN") ? "Só administradores do sistema criam chaves de integração." : "Não foi possível criar a chave. Tente novamente."),
  });

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("revoke_platform_api_key", { _id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Chave revogada");
      setRevoking(null);
      qc.invalidateQueries({ queryKey: ["platform-api-keys"] });
    },
    onError: () => toast.error("Não foi possível revogar a chave. Tente novamente."),
  });

  const copy = (value: string) => navigator.clipboard.writeText(value).then(() => toast.success("Copiado"));
  const trimmed = name.trim();

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <SEOHead title="Chaves de integração | SoMA Admin" description="Chaves de plataforma para integrações entre sistemas." />
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><KeyRound className="h-6 w-6 text-primary" />Chaves de integração</h1>
        <p className="text-sm text-muted-foreground">Uma chave permite que outro sistema leia a lista de <strong>todas as equipes</strong> e de <strong>todos os projetos</strong> do SoMA+. Somente leitura; cada acesso fica registrado.</p>
      </header>

      <section aria-label="Nova chave" className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); if (trimmed) create.mutate(trimmed); }}>
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="integration-key-name">Nome da chave</Label>
            <Input id="integration-key-name" value={name} maxLength={80} placeholder="Ex.: Sistema de pedidos" onChange={(e) => setName(e.target.value)} />
          </div>
          <Button type="submit" disabled={!trimmed || create.isPending} className="w-full sm:w-auto"><Plus className="mr-1 h-4 w-4" />{create.isPending ? "Criando…" : "Criar chave"}</Button>
        </form>

        {created && (
          <div role="status" className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
            <p className="font-medium text-primary">Copie agora: a chave não será mostrada de novo.</p>
            <div className="flex gap-2">
              <Input readOnly value={created} aria-label="Chave criada" className="font-mono text-xs" />
              <Button type="button" variant="outline" size="icon" aria-label="Copiar chave" onClick={() => copy(created)}><Copy className="h-4 w-4" /></Button>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => setCreated(null)}>Já copiei</Button>
          </div>
        )}

        <div className="space-y-1.5 text-sm">
          <p className="text-muted-foreground">Endereço da integração</p>
          <div className="flex gap-2">
            <Input readOnly value={INTEGRATION_API_BASE} aria-label="Endereço da integração" className="font-mono text-xs" />
            <Button type="button" variant="outline" size="icon" aria-label="Copiar endereço" onClick={() => copy(INTEGRATION_API_BASE)}><Copy className="h-4 w-4" /></Button>
          </div>
          <p className="text-xs text-muted-foreground">Listas disponíveis: <code>/teams</code> e <code>/projects</code>.</p>
        </div>
      </section>

      <section aria-label="Chaves criadas" className="rounded-xl border bg-card">
        <h2 className="border-b px-4 py-3 text-sm font-semibold sm:px-5">Chaves criadas</h2>
        {keys.isLoading ? (
          <div className="space-y-2 p-4"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>
        ) : keys.isError ? (
          <div role="alert" className="flex flex-col items-start gap-3 p-4 text-sm sm:p-5">
            <p className="flex items-center gap-2 text-destructive"><AlertTriangle className="h-4 w-4" />Não foi possível carregar as chaves.</p>
            <Button variant="outline" size="sm" onClick={() => keys.refetch()}><RefreshCw className="mr-1 h-4 w-4" />Tentar novamente</Button>
          </div>
        ) : keys.data!.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground sm:p-5">Nenhuma chave criada ainda.</p>
        ) : (
          <ul className="divide-y">
            {keys.data!.map((k) => (
              <li key={k.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div className="min-w-0 space-y-0.5">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="truncate">{k.name}</span>
                    <span className={k.is_active ? "rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary" : "rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"}>{k.is_active ? "Ativa" : "Revogada"}</span>
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">{k.key_prefix}…</p>
                  <p className="text-xs text-muted-foreground">
                    Criada em {when(k.created_at, "-")} · Último uso: {when(k.last_used_at, "nunca usada")}
                    {k.revoked_at ? ` · Revogada em ${when(k.revoked_at, "-")}` : ""}
                  </p>
                </div>
                {k.is_active && <Button variant="outline" size="sm" className="w-full shrink-0 sm:w-auto" aria-label={`Revogar ${k.name}`} onClick={() => setRevoking(k)}>Revogar</Button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <AlertDialog open={!!revoking} onOpenChange={(open) => { if (!open) setRevoking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revogar esta chave?</AlertDialogTitle>
            <AlertDialogDescription>O sistema que usa “{revoking?.name}” perde o acesso imediatamente. Não é possível reativar: será preciso criar outra chave.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={revoke.isPending} onClick={(e) => { e.preventDefault(); if (revoking) revoke.mutate(revoking.id); }}>{revoke.isPending ? "Revogando…" : "Revogar chave"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
