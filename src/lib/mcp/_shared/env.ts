/**
 * Leitura de variáveis do ambiente em que a função roda. O servidor publicado roda em Deno (Edge
 * Function); os testes e o build rodam em Node. A leitura é feita a cada chamada, nunca na carga do
 * módulo, para que a extração do manifesto funcione sem ambiente.
 */
type RuntimeGlobals = typeof globalThis & {
  Deno?: { env?: { get?: (name: string) => string | undefined } };
  process?: { env?: Record<string, string | undefined> };
};

export function runtimeEnv(name: string): string | undefined {
  const runtime = globalThis as RuntimeGlobals;
  try {
    const fromDeno = runtime.Deno?.env?.get?.(name);
    if (fromDeno !== undefined) return fromDeno;
  } catch {
    // Sem permissão de leitura no Deno: segue para o process.env.
  }
  return runtime.process?.env?.[name];
}

/** Primeiro valor não vazio entre os nomes informados. */
export function configuredEnv(names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = runtimeEnv(name)?.trim();
    if (value) return value;
  }
  return undefined;
}
