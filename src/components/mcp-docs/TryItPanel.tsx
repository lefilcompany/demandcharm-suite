import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SchemaField } from "./SchemaField";
import { exampleFromSchema } from "@/lib/mcp-docs/exampleFromSchema";
import { toast } from "sonner";
import { Play, ShieldAlert, Copy } from "lucide-react";
import { buildCurl } from "@/lib/mcp-docs/curlBuilder";

interface Props {
  toolName: string;
  inputSchema: any;
  endpointReal: string;
  endpointDisplay: string;
  showEndpoint: boolean;
}

export function TryItPanel({ toolName, inputSchema, endpointReal, endpointDisplay, showEndpoint }: Props) {
  const initial = useMemo(() => exampleFromSchema(inputSchema), [inputSchema]);
  const [values, setValues] = useState<Record<string, unknown>>(initial);
  const properties: Record<string, any> = inputSchema?.properties ?? {};
  const required: string[] = inputSchema?.required ?? [];

  function copyCurl() {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(values)) if (v !== undefined && v !== "" && v !== null) cleaned[k] = v;
    const curl = buildCurl({
      endpoint: showEndpoint ? endpointReal : "{MCP_ENDPOINT}",
      toolName,
      body: cleaned,
    });
    navigator.clipboard.writeText(curl);
    toast.success("cURL copiado.");
  }

  return (
    <div className="rounded-xl border bg-card p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold text-sm flex items-center gap-2">
          <Play className="w-4 h-4 text-[#F28705]" /> Preparar chamada
        </h4>
        <Button size="sm" variant="ghost" onClick={copyCurl}><Copy className="w-3.5 h-3.5 mr-1" /> cURL</Button>
      </div>

      {Object.keys(properties).length > 0 ? (
        <div className="space-y-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Parâmetros</div>
          {Object.entries(properties).map(([name, schema]) => (
            <SchemaField
              key={name}
              name={name}
              schema={schema}
              required={required.includes(name)}
              value={values[name]}
              onChange={(v) => setValues((prev) => ({ ...prev, [name]: v }))}
            />
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Este endpoint não requer parâmetros.</p>
      )}

      <Alert>
        <ShieldAlert className="h-4 w-4" />
        <AlertDescription className="text-xs">
          Os parâmetros acima são exemplos; nenhuma chamada é executada nesta página.
          Para testar esta ferramenta, use o assistente após concluir a conexão OAuth com o SoMA+.
        </AlertDescription>
      </Alert>
    </div>
  );
}
