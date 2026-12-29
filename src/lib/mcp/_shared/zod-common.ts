import { z } from "zod";

export const zUuid = z.string().uuid();
export const zIsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "ISO date YYYY-MM-DD");
/** Dia que existe no calendário (2026-02-30 e 2026-13-01 são recusados), entre 2000 e 2100. */
export function isCalendarDay(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 2000 || y > 2100) return false;
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}
export const zCalendarDate = zIsoDate.refine(isCalendarDay, "A real calendar date YYYY-MM-DD between 2000 and 2100");
export const zIsoDateTime = z.string().datetime({ offset: true });
export const zPriority = z.enum(["low", "medium", "high", "urgent"]);
/** Prioridade do contrato do MCP → valor gravado no banco. */
export const PRIORITY_DB: Record<z.infer<typeof zPriority>, string> = { low: "baixa", medium: "média", high: "alta", urgent: "urgente" };

/** Copia só os campos informados, mantendo o tipo: o que sobra continua conferido com o esquema na gravação. */
export function definedOnly<T extends object>(input: T): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(input) as (keyof T)[]) if (input[k] !== undefined) out[k] = input[k];
  return out;
}
export const zTeamRole = z.enum(["admin", "moderator", "member", "requester"]);
export const zBoardRole = z.enum(["admin", "moderator", "executor", "requester"]);
// Paginação das listas: ver ./pagination (limit + cursor). O par limit/offset não é usado: posição numérica perde e repete linhas quando a lista muda.
export const zAeiouOrigin = z
  .object({
    pillar: z.enum(["A", "E", "I", "O", "U"]),
    source_tool: z.string().max(80).optional(),
    source_ref: z.string().max(200).optional(),
    recommendation_id: z.string().max(200).optional(),
    marketing_os_project_id: z.string().uuid().optional(),
  })
  .describe("Origem AEIOU: qual pilar do Marketing OS gerou a demanda.");
