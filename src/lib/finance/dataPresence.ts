// Presença dos dados por projeto×mês (demanda 04, reunião de 16/12/2026 11h43): separa dado ausente de valor zerado.
// Lê as contagens de `_finance_project_month_live` (`revenue_entries`, `direct_entries`, `people_allocated`, `is_pro_bono`).
// Um R$ 0,00 só é mostrado como valor quando algo foi lançado; sem lançamento a tela diz que o dado está ausente.
// Fechamentos antigos não têm as contagens: ficam "unknown" e a tela mostra o valor como está — nada é estimado.

export type Presence = "present" | "zero" | "missing" | "not_applicable" | "unknown";

export interface PresenceMonth {
  competence: string;
  project_id?: string | null;
  project_name?: string | null;
  period_status?: string;
  gross?: number | string | null;
  tax?: number | string | null;
  team_cost?: number | string | null;
  direct_expenses?: number | string | null;
  revenue_entries?: number | string | null;
  direct_entries?: number | string | null;
  people_allocated?: number | string | null;
  is_pro_bono?: boolean | null;
  has_adjustments?: boolean;
}

const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const known = (v: unknown) => v !== null && v !== undefined;

/** Shared rule: any amount → present; entries without amount → zero; no entry at all → missing; counts not stored → unknown. */
function presence(months: PresenceMonth[], amount: (m: PresenceMonth) => unknown, count: (m: PresenceMonth) => unknown): Presence {
  if (!months.length) return "unknown";
  if (months.some((m) => cents(amount(m)) !== 0)) return "present";
  if (months.some((m) => known(count(m)) && Number(count(m)) > 0)) return "zero";
  return months.every((m) => known(count(m))) ? "missing" : "unknown";
}

const isProBono = (months: PresenceMonth[], proBono?: boolean) => proBono ?? (months.length > 0 && months.every((m) => m.is_pro_bono === true));

/** Faturamento do período: pró-bono não tem faturamento comercial, então nunca é "ausente". */
export function revenuePresence(months: PresenceMonth[], proBono?: boolean): Presence {
  if (isProBono(months, proBono)) return "not_applicable";
  return presence(months, (m) => m.gross, (m) => m.revenue_entries);
}

/** Equipe: "missing" = ninguém alocado no período (o custo zero é falta de alocação, não custo zero). */
export function staffPresence(months: PresenceMonth[]): Presence {
  return presence(months, (m) => m.team_cost, (m) => m.people_allocated);
}

/** Custos diretos lançados no projeto (tecnologia, terceiros, viagens…). */
export function directPresence(months: PresenceMonth[]): Presence {
  return presence(months, (m) => m.direct_expenses, (m) => m.direct_entries);
}

export const REVENUE_MISSING = "Sem lançamento";
export const STAFF_MISSING = "Sem equipe alocada";
export const DIRECT_MISSING = "Sem lançamento";
export const NOT_APPLICABLE = "Não se aplica";

/** Text shown instead of the money value; null = show the value (also for a real zero). */
export function revenueValueText(months: PresenceMonth[], proBono?: boolean): string | null {
  const p = revenuePresence(months, proBono);
  return p === "missing" ? REVENUE_MISSING : p === "not_applicable" ? NOT_APPLICABLE : null;
}
export const staffValueText = (months: PresenceMonth[]): string | null => (staffPresence(months) === "missing" ? STAFF_MISSING : null);
export const directValueText = (months: PresenceMonth[]): string | null => (directPresence(months) === "missing" ? DIRECT_MISSING : null);

export interface PresenceProject { id: string; name: string; proBono: boolean; revenue: Presence; staff: Presence; direct: Presence }
export interface PresenceSummary {
  projects: PresenceProject[];
  /** commercial projects with nothing billed in the period */
  noRevenue: PresenceProject[];
  /** projects with nobody allocated in the period */
  noStaff: PresenceProject[];
}

/** One entry per project found in the months (rows without `project_id` count as a single project). */
export function presenceSummary(months: PresenceMonth[]): PresenceSummary {
  const by = new Map<string, PresenceMonth[]>();
  for (const m of months) {
    const k = m.project_id ?? "";
    const list = by.get(k);
    if (list) list.push(m); else by.set(k, [m]);
  }
  const projects = [...by.entries()].map(([id, list]) => ({
    id, name: list.find((m) => m.project_name)?.project_name ?? "Projeto", proBono: isProBono(list),
    revenue: revenuePresence(list), staff: staffPresence(list), direct: directPresence(list),
  })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { projects, noRevenue: projects.filter((p) => p.revenue === "missing"), noStaff: projects.filter((p) => p.staff === "missing") };
}

/** Revenue cell of a group (client, performance, team): text only when no commercial project of the group has billing. */
export function groupRevenueText(months: PresenceMonth[]): string | null {
  const s = presenceSummary(months);
  if (!s.projects.length) return null;
  if (s.projects.every((p) => p.revenue === "not_applicable")) return NOT_APPLICABLE;
  const commercial = s.projects.filter((p) => p.revenue !== "not_applicable");
  return commercial.every((p) => p.revenue === "missing") ? REVENUE_MISSING : null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Short flag beside a result; null when nothing is absent. */
export function presenceBadge(s: PresenceSummary): string | null {
  const single = s.projects.length <= 1;
  const out: string[] = [];
  if (s.noRevenue.length) out.push(single ? "sem faturamento lançado" : `${plural(s.noRevenue.length, "projeto", "projetos")} sem faturamento lançado`);
  if (s.noStaff.length) out.push(single ? "sem equipe alocada" : `${plural(s.noStaff.length, "projeto", "projetos")} sem equipe alocada`);
  return out.length ? out.join(" · ") : null;
}

export const projectNames = (list: PresenceProject[], max = 6) =>
  list.length <= max ? list.map((p) => p.name).join(", ") : `${list.slice(0, max).map((p) => p.name).join(", ")} e mais ${list.length - max}`;

// ---- Conferência "notas × resultado dos projetos" ----
// `notes` vem de get_team_revenue_summary_range (só projetos com financeiro ligado, sem pró-bono); `projects` são os meses
// do resultado (get_team_projects_finance). Cada nota elegível aparece uma única vez: em um projeto ou em "Sem projeto".
// Receita de projeto desligado não chega a esta conferência: fica somente no aviso específico, fora de todos os totais.

export interface NotesProject { project_id: string | null; name: string; gross: number | string; tax?: number | string | null; entries?: number | string | null; finance_enabled?: boolean | null }
export interface NotesSummary { gross: number | string; tax: number | string; entries?: number | string | null; projects?: NotesProject[] | null }
export interface NotesDiff { id: string | null; name: string; notesGross: number; panelGross: number; notesTax: number | null; panelTax: number; /** closed months answer from the closing snapshot (and its adjustments), so a difference there is expected */ closed: boolean }
export interface NotesCheck {
  entries: number | null;
  notesGross: number; notesTax: number;
  /** notes of projects that are in the results */
  insideGross: number; insideTax: number | null;
  panelGross: number; panelTax: number;
  /** notes without a project; projects with financial control off are excluded by the summary RPC */
  outside: { id: string | null; name: string; gross: number; entries: number | null }[];
  outsideGross: number;
  diffs: NotesDiff[];
  ok: boolean;
}

export function notesCheck(notes: NotesSummary, projects: { project_id: string; name: string; months: PresenceMonth[] }[]): NotesCheck {
  const panel = new Map(projects.map((p) => [p.project_id, {
    name: p.name,
    gross: p.months.reduce((a, m) => a + cents(m.gross), 0),
    tax: p.months.reduce((a, m) => a + cents(m.tax), 0),
    closed: p.months.some((m) => (m.period_status ?? "open") !== "open" || m.has_adjustments === true),
  }]));
  const rows = notes.projects ?? [];
  const seen = new Set<string>();
  const outside: NotesCheck["outside"] = [];
  const diffs: NotesDiff[] = [];
  let insideGross = 0, insideTax = 0, taxKnown = true;
  for (const r of rows) {
    const pp = r.project_id ? panel.get(r.project_id) : undefined;
    if (!pp) { outside.push({ id: r.project_id, name: r.name, gross: cents(r.gross) / 100, entries: known(r.entries) ? Number(r.entries) : null }); continue; }
    seen.add(r.project_id as string);
    const ng = cents(r.gross), nt = known(r.tax) ? cents(r.tax) : null;
    insideGross += ng;
    if (nt === null) taxKnown = false; else insideTax += nt;
    if (ng !== pp.gross || (nt !== null && nt !== pp.tax))
      diffs.push({ id: r.project_id, name: pp.name, notesGross: ng / 100, panelGross: pp.gross / 100, notesTax: nt === null ? null : nt / 100, panelTax: pp.tax / 100, closed: pp.closed });
  }
  for (const [id, pp] of panel) {
    if (seen.has(id) || (pp.gross === 0 && pp.tax === 0)) continue;
    diffs.push({ id, name: pp.name, notesGross: 0, panelGross: pp.gross / 100, notesTax: 0, panelTax: pp.tax / 100, closed: pp.closed });
  }
  const panelGross = [...panel.values()].reduce((a, p) => a + p.gross, 0), panelTax = [...panel.values()].reduce((a, p) => a + p.tax, 0);
  return {
    entries: known(notes.entries) ? Number(notes.entries) : null,
    notesGross: cents(notes.gross) / 100, notesTax: cents(notes.tax) / 100,
    insideGross: insideGross / 100, insideTax: taxKnown ? insideTax / 100 : null,
    panelGross: panelGross / 100, panelTax: panelTax / 100,
    outside, outsideGross: outside.reduce((a, o) => a + cents(o.gross), 0) / 100,
    diffs: diffs.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    ok: diffs.every((d) => d.closed),
  };
}
