// DRE do projeto: linhas da tela e arquivo exportado (CSV/PDF) saem daqui, então tela e arquivo conferem.
// Sem finance.view_employee_costs o backend oculta o detalhe de pessoal; aqui só exibimos o que chegou.
import { formatBRL, formatPct } from "./engine";
import { computeDre, otherDirectCosts, type Deductions, type Dre, type DreMonth } from "./dre";
import { fmtHours } from "./timeSlices";
import type { DirectCategory } from "./directCosts";
import type { ProjectAdjustment } from "./projectRollup";
import { allocGapText, allocNote, allocSummary, allocValueText } from "./allocStatus";
import { directValueText, revenuePresence, revenueValueText, staffValueText } from "./dataPresence";

export type DreRow = { l: string; v: number; h: string; sign: "+" | "−" | "="; total?: boolean; cat?: DirectCategory; margin?: number | null; detail?: boolean; alloc?: boolean; restricted?: boolean; /** Visible caption under the label. */ note?: string; /** Offers the per-person calculation shortcut. */ people?: boolean; /** Shown instead of the money value (e.g. "Não configurado"). */ valueText?: string; /** `valueText` that needs no attention (e.g. no direct cost launched): shown muted. */ quiet?: boolean };

export const SRC_LABEL = (k: string, since: string | null) =>
  k === "closed" ? "alíquota do fechamento" : k === "missing" ? "sem alíquota definida"
  : `alíquota da equipe${since ? ` desde ${since.split("-").reverse().join("/")}` : ""}`;

export function deductionHint(d: Deductions): string {
  const lines = d.months.filter((m) => m.gross > 0).map((m) =>
    `${m.competence.split("-").reverse().join("/")}: ${m.rate == null ? "—" : formatPct(m.rate)} (${SRC_LABEL(m.source.kind, m.source.since)}) → ${formatBRL(m.tax)}`);
  return `Faturamento de cada mês × alíquota da equipe em vigor naquele mês, nunca o valor total do contrato. Tributos sobre o lucro não entram aqui.${d.distinctRates > 1 ? " Alíquotas diferentes no período: a % mostrada é a média ponderada." : ""}\n${lines.join("\n")}`;
}

export const ADJ_LABEL: Record<string, string> = {
  gross: "Faturamento", tax: "Impostos", direct_expenses: "Despesas diretas", allocated_expenses: "Rateios", team_cost: "Custo de pessoal",
};

export function dreRows(d: Dre, ded: Deductions, hours: number, months: DreMonth[]): DreRow[] {
  const x = d.values;
  const contracts = months.reduce((a, m) => a + (Number(m.gross) > 0 ? 1 : 0), 0);
  const alloc = allocSummary(months);
  const active = months.length ? Number(months[months.length - 1].active_projects ?? 0) : 0;
  // Dado ausente × valor zerado (demanda 04): sem lançamento/alocação a linha diz isso em vez de "R$ 0,00".
  const revenue = revenuePresence(months);
  const noStaff = staffValueText(months) ?? undefined;
  const noDirect = directValueText(months) ?? undefined;
  const absent = (v: number): Pick<DreRow, "valueText" | "quiet"> => (noDirect && v === 0 ? { valueText: noDirect, quiet: true } : {});
  const staff: DreRow[] = d.staffMasked
    ? [{ l: "Pessoal", v: x.staffDedicated + x.staffShared, sign: "−", restricted: d.staffRestricted, valueText: noStaff,
        h: d.staffRestricted ? "Base de uma pessoa só: o valor fica restrito a quem pode ver custos de pessoas. O resultado já o considera." : `Custo das pessoas do projeto. O detalhe por dedicação fica restrito a quem pode ver custos de pessoas. Total de ${fmtHours(hours)} contratadas.` }]
    : [
      { l: `Pessoal dedicado · ${d.peopleDedicated} ${d.peopleDedicated === 1 ? "pessoa" : "pessoas"}`, v: x.staffDedicated, sign: "−", valueText: noStaff, h: "Custo mensal de quem está alocado só neste projeto." },
      { l: `Pessoal compartilhado · ${d.peopleShared} ${d.peopleShared === 1 ? "pessoa" : "pessoas"}`, v: x.staffShared, sign: "−", valueText: noStaff, note: noStaff ? "Ninguém alocado no período: o zero é falta de alocação, não custo zero" : "Custo de cada pessoa ÷ projetos em que atua", people: true, h: `Parcela de quem atua em vários projetos (custo dividido igualmente entre eles). Total de ${fmtHours(hours)} contratadas.` },
    ];
  return [
    { l: "Faturamento bruto", v: x.gross, sign: "+", valueText: revenueValueText(months) ?? undefined, quiet: revenue === "not_applicable",
      note: revenue === "missing" ? "Nenhuma nota lançada no período: dado ausente, não faturamento zero" : revenue === "zero" ? "Lançado com valor R$ 0,00" : undefined,
      h: `Contratos do projeto distribuídos por mês (${contracts} ${contracts === 1 ? "mês com receita" : "meses com receita"}).` },
    { l: `Impostos (${ded.weightedRate == null ? "—" : formatPct(ded.weightedRate)}${ded.distinctRates > 1 ? ", média" : ""})`, v: x.tax, sign: "−", h: deductionHint(ded) },
    { l: "Receita após impostos", v: x.net, sign: "=", total: true, h: "Faturamento bruto do período menos os impostos. É a receita líquida, base de todas as margens." },
    ...staff,
    { l: "Tecnologia", v: x.tech, sign: "−", cat: "tecnologia", ...absent(x.tech), h: "APIs, infraestrutura e licenças. Desenvolvimento da equipe já está no pessoal." },
    { l: "Terceiros", v: x.third, sign: "−", cat: "terceiros", ...absent(x.third), h: "Fornecedores externos contratados para o projeto." },
    { l: "Outros custos diretos", v: otherDirectCosts(d), sign: "−", detail: true, ...absent(otherDirectCosts(d)), h: "Custos variáveis, viagens, eventos, materiais e demais despesas diretas. Pessoal, tecnologia e terceiros não entram novamente." },
    { l: "Resultado direto", v: x.directResult, sign: "=", total: true, h: "Receita líquida menos os custos diretos." },
    { l: "Margem direta", v: 0, sign: "=", margin: d.directMargin, h: "Resultado direto dividido pela receita líquida. Indisponível quando a receita líquida é zero ou negativa." },
    { l: "Rateio indireto", v: x.indirect, sign: "−", alloc: true, valueText: allocValueText(alloc) ?? undefined, note: allocNote(alloc) ?? undefined, h: `Custos gerais da equipe e custos por performance divididos entre ${active || "os"} projetos ativos. Abra a linha para ver cada origem.` },
    { l: "Resultado gerencial", v: x.managerialResult, sign: "=", total: true, h: "Resultado direto menos o rateio indireto." },
    { l: "Margem gerencial", v: 0, sign: "=", margin: d.managerialMargin, h: "Resultado gerencial dividido pela receita líquida. Indisponível quando a receita líquida é zero ou negativa." },
  ];
}

/** Valor como aparece na tela: custos com sinal negativo, "Restrito" e margens com "Indisponível". */
export function rowValue(r: DreRow, proBono = false): string {
  if ("margin" in r && r.margin !== undefined) return proBono ? "Não se aplica · pró-bono" : r.margin == null ? "Indisponível" : formatPct(r.margin);
  if (r.restricted) return "Restrito";
  if (r.valueText) return r.valueText;
  return formatBRL(r.sign === "−" ? -r.v : r.v);
}

const noStaffNote = (months: DreMonth[]) => staffValueText(months) !== null;
const STATUS = (m: DreMonth) => m.period_status === "open" ? "Aberto" : m.has_adjustments || (m.adjustments?.length ?? 0) > 0 ? "Fechado + ajustes" : "Fechado";
const br = (iso: string) => iso.substring(0, 10).split("-").reverse().join("/");
const mm = (iso: string) => `${iso.substring(5, 7)}/${iso.substring(0, 4)}`;

export type DreExportMeta = { project: string; client?: string | null; performance?: string | null; from: string; to: string; generatedBy?: string | null; generatedAt?: Date; marginTarget?: number | null; proBono?: boolean };

const q = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const line = (cells: string[]) => cells.map(q).join(";");

/** CSV (separador ;) com cabeçalho, DRE, margens, competências, ajustes e avisos. Blocos separados por linha vazia. */
export function dreCsv(months: DreMonth[], ded: Deductions, hours: number, meta: DreExportMeta): string {
  const d = computeDre(months);
  const rows = dreRows(d, ded, hours, months);
  const closed = months.filter((m) => m.period_status !== "open").length;
  const out: string[] = [];
  out.push(line(["Projeto", meta.project]), line(["Cliente", meta.client || "Sem cliente"]), line(["Performance", meta.performance || "Sem performance"]),
    line(["Período", `${mm(meta.from)} a ${mm(meta.to)}`]), line(["Meses", `${months.length} (${closed} fechado${closed === 1 ? "" : "s"}, ${months.length - closed} aberto${months.length - closed === 1 ? "" : "s"})`]),
    line(["Gerado em", (meta.generatedAt ?? new Date()).toLocaleString("pt-BR")]), line(["Gerado por", meta.generatedBy || "—"]), "");
  out.push(line(["Sinal", "Linha", "Valor"]));
  rows.forEach((r) => out.push(line([r.sign, r.l, rowValue(r, meta.proBono)])));
  out.push(line(["", "  Custos variáveis", formatBRL(-d.values.variable)]), line(["", "  Viagens", formatBRL(-d.values.travel)]),
    line(["", "  Eventos", formatBRL(-d.values.events)]), line(["", "  Materiais", formatBRL(-d.values.materials)]), line(["", "  Demais despesas", formatBRL(-d.values.otherDirect)]), "");
  out.push(line(["Composição do rateio indireto"]),
    line(["", "Custo geral fixo", formatBRL(-d.generalBreakdown.fixed)]),
    line(["", "Custo geral operacional", formatBRL(-d.generalBreakdown.operational)]),
    line(["", "Custo geral administrativo", formatBRL(-d.generalBreakdown.admin)]),
    line(["", "Custos por performance", formatBRL(-d.performanceIndirect)]));
  d.performanceDetails.forEach((detail) => out.push(line(["", `${mm(detail.competence ?? "")} · ${detail.cost_name} · ${detail.performance_name} · ${detail.project_name} · ${detail.days}/${detail.total_days} dias`, formatBRL(-Number(detail.amount))])));
  out.push("");
  const tgt = meta.marginTarget;
  const dev = (m: number | null) => (m == null || tgt == null ? "—" : `${((m - tgt) * 100).toFixed(1).replace(".", ",")} p.p.`);
  out.push(line(["Margem", "Valor", "Meta", "Desvio"]));
  const mv = (m: number | null) => (meta.proBono ? "Não se aplica · pró-bono" : m == null ? "Indisponível" : formatPct(m));
  out.push(line(["Margem direta", mv(d.directMargin), tgt == null ? "—" : formatPct(tgt), meta.proBono ? "—" : dev(d.directMargin)]));
  out.push(line(["Margem gerencial", mv(d.managerialMargin), tgt == null ? "—" : formatPct(tgt), meta.proBono ? "—" : dev(d.managerialMargin)]), "");
  const perMonth = months.map((m) => ({ m, d: computeDre([m]) }));
  const labels = rows.filter((r) => !("margin" in r && r.margin !== undefined)).map((r) => r.l.split(" · ")[0]);
  out.push(line(["Competência", "Status", ...labels, "Margem gerencial"]));
  perMonth.forEach(({ m, d: md }) => {
    const mr = dreRows(md, { ...ded, weightedRate: null, distinctRates: 0 }, 0, [m]).filter((r) => !("margin" in r && r.margin !== undefined));
    out.push(line([mm(m.competence), STATUS(m), ...mr.map((r) => rowValue(r)), mv(md.managerialMargin)]));
  });
  const adj = months.flatMap((m) => (m.adjustments ?? []).map((a) => ({ a, comp: m.competence })));
  if (adj.length) {
    out.push("", line(["Ajuste", "Competência", "Alvo", "Valor", "Motivo", "Autor", "Data"]));
    adj.forEach(({ a, comp }: { a: ProjectAdjustment; comp: string }, i) => out.push(line([`#${i + 1}`, mm(comp), ADJ_LABEL[a.target] ?? a.target, formatBRL(Number(a.amount)), a.reason, a.author ?? "—", br(a.created_at)])));
  }
  const notes: string[] = [];
  if (d.undetailedMonths > 0) notes.push(`${d.undetailedMonths} ${d.undetailedMonths === 1 ? "mês fechado antes" : "meses fechados antes"} do detalhamento: pessoal aparece todo como dedicado e despesas como outros custos diretos.`);
  if (d.staffMasked) notes.push("Detalhe de pessoal restrito a quem pode ver custos de pessoas.");
  if (revenuePresence(months, meta.proBono) === "missing") notes.push("Nenhum faturamento lançado no período: o resultado mostra só os custos. É dado ausente, não faturamento zero.");
  if (noStaffNote(months)) notes.push("Nenhuma pessoa alocada no projeto no período: o custo de pessoal aparece zerado por falta de alocação, não por custo zero.");
  const gap = allocGapText(allocSummary(months));
  if (gap) notes.push(`Rateio indireto ${gap}: o resultado e a margem desses meses não incluem todos os custos gerais. Nenhum valor foi estimado.`);
  if (adj.length) notes.push(`Totais incluem ${adj.length} ajuste${adj.length === 1 ? "" : "s"} de mês fechado.`);
  if (notes.length) { out.push("", line(["Avisos"])); notes.forEach((n) => out.push(line([n]))); }
  return "\ufeff" + out.join("\n");
}
