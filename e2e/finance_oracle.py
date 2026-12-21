"""Oráculo independente do módulo financeiro.

Recalcula, só a partir das tabelas de origem (lançamentos, vigências, alocações), os números que
`_finance_project_month_live` e as divisões de custos devolvem. Nada aqui chama as funções de cálculo
do banco: quando o oráculo e o painel discordam, um dos dois está errado.

Regras espelhadas (src/lib/finance/AGENTS.md): início do projeto, dias ativos, alíquotas e meta,
rateio dos custos gerais por dias ativos (pró-bono fora), custos por performance (partes iguais entre
performances, dias ativos dentro de cada uma, pró-bono dentro), pessoal por partes iguais ou exclusivo,
margens sobre a receita líquida. Valores em Decimal, arredondamento "meio para cima" como o numeric do Postgres.
"""
from __future__ import annotations

import calendar
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP, getcontext
from zoneinfo import ZoneInfo

getcontext().prec = 40
SP = ZoneInfo("America/Sao_Paulo")
CENT = Decimal("0.01")
TEAM_COST_TYPES = ("fixa", "operacional", "administrativa")
TEAM_COST_FIELD = {"fixa": "alloc_fixed", "operacional": "alloc_operational", "administrativa": "alloc_admin"}


def D(v) -> Decimal:
    return Decimal(str(v if v is not None else 0))


def r2(v: Decimal) -> Decimal:
    return v.quantize(CENT, rounding=ROUND_HALF_UP)


def month_start(d: date | str) -> date:
    if isinstance(d, str):
        d = date.fromisoformat(d[:10])
    return d.replace(day=1)


def next_month(m: date) -> date:
    return (m.replace(day=28) + timedelta(days=4)).replace(day=1)


def add_months(m: date, n: int) -> date:
    y, mo = divmod(m.year * 12 + m.month - 1 + n, 12)
    return date(y, mo + 1, 1)


def days_in_month(m: date) -> int:
    return calendar.monthrange(m.year, m.month)[1]


def sp_midnight(d: date) -> datetime:
    """00:00 de São Paulo desse dia, como instante."""
    return datetime(d.year, d.month, d.day, tzinfo=SP)


def ts(v: str) -> datetime:
    """timestamptz do PostgREST → instante com fuso."""
    s = v.replace("Z", "+00:00").replace(" ", "T")
    if "." in s:  # normaliza frações com menos de 6 casas
        head, rest = s.split(".", 1)
        frac = "".join(c for c in rest if c.isdigit())
        tz = rest[len(frac):]
        s = f"{head}.{(frac + '000000')[:6]}{tz}"
    d = datetime.fromisoformat(s)
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


@dataclass
class Snapshot:
    """Linhas cruas da equipe, lidas pela API de dados com a sessão de quem roda o teste."""
    team_id: str
    projects: list = field(default_factory=list)
    status_history: list = field(default_factory=list)
    revenues: list = field(default_factory=list)
    expenses: list = field(default_factory=list)
    team_costs: list = field(default_factory=list)
    team_defaults: list = field(default_factory=list)
    finance_settings: list = field(default_factory=list)
    project_settings: list = field(default_factory=list)
    project_targets: list = field(default_factory=list)
    contract_type_targets: list = field(default_factory=list)
    project_members: list = field(default_factory=list)
    member_exits: list = field(default_factory=list)
    team_members: list = field(default_factory=list)
    member_profiles: list = field(default_factory=list)
    rate_versions: list = field(default_factory=list)
    employee_costs: list = field(default_factory=list)
    periods: list = field(default_factory=list)
    performance_costs: list = field(default_factory=list)  # com versions[].targets[]
    performances: list = field(default_factory=list)
    project_boards: list = field(default_factory=list)
    boards: list = field(default_factory=list)


class Oracle:
    def __init__(self, snap: Snapshot):
        self.s = snap
        self.projects = {p["id"]: p for p in snap.projects}
        self._hist = defaultdict(list)
        for h in snap.status_history:
            self._hist[h["project_id"]].append((ts(h["effective_at"]), ts(h["changed_at"]), h["status"]))
        for rows in self._hist.values():
            rows.sort()
        self._rev_start: dict[str, date] = {}
        for r in snap.revenues:
            pid = r.get("project_id")
            if not pid:
                continue
            d = date.fromisoformat((r.get("contract_start") or r["competence"])[:10])
            if pid not in self._rev_start or d < self._rev_start[pid]:
                self._rev_start[pid] = d
        self.perf_name = {p["id"]: p["name"] for p in snap.performances}
        self._team_member_kind = {m["user_id"]: m.get("member_kind") for m in snap.team_members}

    # ---- o que o oráculo não modela (linhas antigas presas ao quadro, meses fechados) ----
    def unmodelled(self, month: date) -> list[str]:
        out = []
        m = month_start(month)
        if any(month_start(p["competence"]) == m and p.get("status") != "open" for p in self.s.periods):
            out.append("mês fechado: os números vêm da fotografia do fechamento")
        if any(not r.get("project_id") and month_start(r["competence"]) == m for r in self.s.revenues):
            out.append("faturamento antigo sem projeto (resolvido pelo quadro)")
        if any(not e.get("project_id") and not e.get("allocation_method") and month_start(e["competence"]) == m for e in self.s.expenses):
            out.append("despesa direta antiga sem projeto (resolvida pelo quadro)")
        return out

    # ---- vigência do projeto ----
    def project_start(self, pid: str) -> datetime:
        p = self.projects[pid]
        cands = [ts(p["created_at"])]
        if pid in self._rev_start:
            cands.append(sp_midnight(self._rev_start[pid]))
        if p.get("validity_start"):
            cands.append(sp_midnight(date.fromisoformat(p["validity_start"][:10])))
        return min(cands)

    def _status_before(self, pid: str, instant: datetime) -> str:
        """Situação em um instante. O registro da criação vale desde o início do projeto: com contrato retroativo,
        os dias anteriores ao cadastro seguem a escolha Ativo/Inativo feita ao criar (espelho de `_finance_project_active_days`)."""
        created = ts(self.projects[pid]["created_at"])
        st = "active"
        for eff, _chg, status in self._hist.get(pid, []):
            if eff < instant or eff <= created:
                st = status
        return st

    def active_days(self, pid: str, month: date) -> int:
        m = month_start(month)
        start = self.project_start(pid)
        n = 0
        for i in range(days_in_month(m)):
            end = sp_midnight(m + timedelta(days=i + 1))
            if start < end and self._status_before(pid, end) == "active":
                n += 1
        return n

    def _status_at_month_entry(self, pid: str, instant: datetime) -> str:
        """Situação no início do mês; para cadastro no próprio mês, inclui o registro inicial."""
        return self._status_before(pid, instant)

    def active_in_month(self, pid: str, month: date) -> bool:
        m = month_start(month)
        b_s, b_e = sp_midnight(m), sp_midnight(next_month(m))
        if not self.project_start(pid) < b_e:
            return False
        if self._status_at_month_entry(pid, b_s) == "active":
            return True
        return any(st == "active" and b_s <= eff < b_e for eff, _c, st in self._hist.get(pid, []))

    def off(self, pid: str, month: date) -> bool:
        """Chave única: projeto já iniciado e inativo durante o mês inteiro não conta em nada (espelho de `_finance_project_off`)."""
        m = month_start(month)
        return self.project_start(pid) < sp_midnight(next_month(m)) and not self.active_in_month(pid, m)

    def _has_inactive_history(self, pid: str) -> bool:
        return any(st == "inactive" for _e, _c, st in self._hist.get(pid, []))

    # ---- alíquotas e meta ----
    @staticmethod
    def _in_force(rows, month: date, key="valid_from"):
        ok = [r for r in rows if date.fromisoformat(r[key][:10]) <= month]
        return max(ok, key=lambda r: r[key]) if ok else None

    def team_rates(self, month: date) -> dict:
        m = month_start(month)
        d = self._in_force(self.s.team_defaults, m)
        s = next((x for x in self.s.finance_settings if x.get("board_id") is None), None)
        pick = lambda k, default: D(d[k]) if d and d.get(k) is not None else (D(s[k]) if s and s.get(k) is not None else D(default))
        return {
            "tax_rate": pick("tax_rate", "0.21"),
            "variable_rate": D(d["variable_rate"]) if d and d.get("variable_rate") is not None else D(0),
            "margin_target": pick("margin_target", "0.40"),
        }

    def project_rates(self, pid: str, month: date) -> dict:
        m = month_start(month)
        p = self.projects[pid]
        tr = self.team_rates(m)
        ps = None
        if p.get("finance_preset_id"):
            rows = [r for r in self.s.project_settings if r["project_id"] == pid]
            ps = self._in_force(rows, m) or (min(rows, key=lambda r: r["valid_from"]) if rows else None)
        pt = self._in_force([r for r in self.s.project_targets if r["project_id"] == pid], m)
        ct = None
        if p.get("contract_type_id"):
            ct = self._in_force([r for r in self.s.contract_type_targets if r["contract_type_id"] == p["contract_type_id"]], m)
        target, source = tr["margin_target"], "team"
        if ps and ps.get("margin_target") is not None:
            target, source = D(ps["margin_target"]), "preset"
        if ct:
            target, source = D(ct["margin_target"]), "contract_type"
        if pt:
            target, source = D(pt["margin_target"]), "project"
        return {
            "tax_rate": tr["tax_rate"],
            "variable_rate": D(ps["variable_rate"]) if ps and ps.get("variable_rate") is not None else tr["variable_rate"],
            "margin_target": target, "target_source": source,
        }

    # ---- rateio dos custos gerais ----
    def team_cost_share(self, month: date) -> dict:
        m = month_start(month)
        costs, configured = {}, []
        for t in TEAM_COST_TYPES:
            row = self._in_force([c for c in self.s.team_costs if c["cost_type"] == t], m)
            costs[t] = D(row["monthly_amount"]) if row else D(0)
            if row:
                configured.append(t)
        elig = []
        for p in self.s.projects:
            if p.get("is_pro_bono"):
                continue
            if not (p.get("finance_enabled") or self._has_inactive_history(p["id"])):
                continue
            d = self.active_days(p["id"], m)
            if d > 0:
                elig.append({"id": p["id"], "name": p["name"], "days": d})
        tot = sum(e["days"] for e in elig)
        top = max((e["days"] for e in elig), default=0)
        holders = [e["id"] for e in elig if e["days"] == top]  # empatados: qualquer um pode receber o centavo de resíduo
        first = min(elig, key=lambda e: (-e["days"], e["name"].casefold(), e["id"]))["id"] if elig else None
        projects = {e["id"]: {"days": e["days"], "name": e["name"]} for e in elig}
        residue = {}
        for t in TEAM_COST_TYPES:
            raws = {e["id"]: r2(costs[t] * e["days"] / tot) for e in elig} if tot else {}
            residue[t] = costs[t] - sum(raws.values(), D(0)) if tot else D(0)
            for pid, v in raws.items():
                projects[pid][t] = v + (residue[t] if pid == first else D(0))
        return {
            "configured": bool(configured), "configured_types": sorted(configured), "costs": costs,
            "total_days": tot, "days_in_month": days_in_month(m), "active_projects": len(elig),
            "projects": projects, "residue": residue, "residue_holders": holders, "residue_first": first,
            "unallocated": {t: (costs[t] if tot == 0 else D(0)) for t in TEAM_COST_TYPES},
        }

    # ---- custos por performance ----
    def performance_cost_share(self, month: date) -> dict:
        m = month_start(month)
        active = []
        for c in self.s.performance_costs:
            if c.get("valid_to") and date.fromisoformat(c["valid_to"][:10]) < m:
                continue
            v = self._in_force(c.get("versions") or [], m)
            if not v:
                continue
            if not (v.get("recurring", True) or month_start(v["valid_from"]) == m):
                continue
            targets = [t["performance_id"] for t in (v.get("targets") or []) if t["performance_id"] in self.perf_name]
            active.append({"cost_id": c["id"], "name": c["name"], "amount": D(v["monthly_amount"]), "targets": targets})
        elig = defaultdict(list)
        for p in self.s.projects:
            if not p.get("performance_id"):
                continue
            if not (p.get("finance_enabled") or self._has_inactive_history(p["id"])):
                continue
            d = self.active_days(p["id"], m)
            if d > 0:
                elig[p["performance_id"]].append({"id": p["id"], "name": p["name"], "days": d})
        slices = []  # uma por custo × performance
        for a in active:
            n = len(a["targets"])
            if not n:
                continue
            raw = r2(a["amount"] / n)
            perf_residue = a["amount"] - raw * n
            ordered = sorted(a["targets"], key=lambda pid: (self.perf_name[pid].casefold(), pid))
            perf_tied = len({self.perf_name[x].casefold() for x in ordered}) < len(ordered)
            for i, perf_id in enumerate(ordered):
                projs = elig.get(perf_id, [])
                tot = sum(e["days"] for e in projs)
                top = max((e["days"] for e in projs), default=0)
                slices.append({
                    "cost_id": a["cost_id"], "cost_name": a["name"], "source": a["amount"], "performance_id": perf_id,
                    "amount_base": raw, "perf_residue": perf_residue, "perf_residue_here": i == 0, "perf_order_ambiguous": perf_tied,
                    "projects": projs, "total_days": tot, "holders": [e["id"] for e in projs if e["days"] == top],
                })
        return {"configured": bool(active), "total": sum((a["amount"] for a in active), D(0)), "slices": slices}

    def performance_amounts(self, month: date) -> dict:
        """Parte de cada projeto, assumindo a ordem de nomes do banco quando não há empate (uso: valor esperado principal)."""
        out = defaultdict(lambda: D(0))
        share = self.performance_cost_share(month)
        unallocated = D(0)
        for s in share["slices"]:
            amount = s["amount_base"] + (s["perf_residue"] if s["perf_residue_here"] else D(0))
            if not s["total_days"]:
                unallocated += amount
                continue
            raws = {e["id"]: r2(amount * e["days"] / s["total_days"]) for e in s["projects"]}
            res = amount - sum(raws.values(), D(0))
            first = sorted(s["projects"], key=lambda e: (-e["days"], e["name"].casefold(), e["id"]))[0]["id"]
            raws[first] += res
            for pid, v in raws.items():
                out[pid] += v
        return {"projects": dict(out), "unallocated": unallocated, "total": share["total"],
                "ambiguous": any(s["perf_order_ambiguous"] and s["perf_residue"] for s in share["slices"])}

    # ---- pessoal ----
    def member_kind(self, user_id: str, month: date) -> str | None:
        m = month_start(month)
        end = next_month(m) - timedelta(days=1)
        rows = [p for p in self.s.member_profiles if p["user_id"] == user_id
                and date.fromisoformat(p["valid_from"][:10]) <= end
                and (not p.get("valid_to") or date.fromisoformat(p["valid_to"][:10]) >= m)]
        if rows:
            return max(rows, key=lambda p: p["valid_from"])["kind"]
        return self._team_member_kind.get(user_id)

    def member_cost(self, user_id: str, month: date):
        m = month_start(month)
        v = self._in_force([r for r in self.s.rate_versions if r["user_id"] == user_id], m)
        if v:
            return D(v["monthly_cost"]), D(v["productive_hours"])
        rec = next((r for r in self.s.employee_costs if r["user_id"] == user_id and month_start(r["competence"]) == m and D(r["productive_hours"]) > 0), None)
        return (D(rec["monthly_cost"]), D(rec["productive_hours"])) if rec else (None, None)

    def staffing(self, month: date) -> list[dict]:
        m = month_start(month)
        end = next_month(m) - timedelta(days=1)
        ets = sp_midnight(next_month(m))
        proj = {p["id"] for p in self.s.projects if p.get("finance_enabled") and self.project_start(p["id"]) < ets and not self.off(p["id"], m)}
        raw = {(pm["project_id"], pm["user_id"]) for pm in self.s.project_members if pm["project_id"] in proj}
        raw |= {(pe["project_id"], pe["user_id"]) for pe in self.s.member_exits
                if pe["project_id"] in proj and month_start(pe["left_on"]) >= m}
        mem = sorted((pid, uid) for pid, uid in raw if uid in self._team_member_kind and self.member_kind(uid, m) == "internal")
        excl: dict[str, str] = {}
        for pm in self.s.project_members:
            if (pm["project_id"], pm["user_id"]) in set(mem) and pm.get("is_exclusive") and pm.get("exclusive_from") \
                    and date.fromisoformat(pm["exclusive_from"][:10]) <= end:
                excl[pm["user_id"]] = pm["project_id"]
        for pe in self.s.member_exits:
            if (pe["project_id"], pe["user_id"]) in set(mem) and pe.get("was_exclusive") and pe.get("exclusive_from") \
                    and date.fromisoformat(pe["exclusive_from"][:10]) <= end and pe["user_id"] not in excl:
                excl[pe["user_id"]] = pe["project_id"]
        count = defaultdict(int)
        for _pid, uid in mem:
            count[uid] += 1
        out = []
        for pid, uid in mem:
            if uid in excl:
                share = D(1) if excl[uid] == pid else D(0)
            else:
                share = (D(1) / D(count[uid])).quantize(Decimal("1e-20"), rounding=ROUND_HALF_UP)
            cost, hours = self.member_cost(uid, m)
            out.append({"project_id": pid, "user_id": uid, "share": share, "monthly_cost": cost,
                        "productive_hours": hours, "dedicated": excl.get(uid) == pid, "projects_count": count[uid]})
        return out

    # ---- projeto × mês ----
    def project_month(self, pid: str, month: date, _share=None, _perf=None, _staff=None) -> dict:
        m = month_start(month)
        p = self.projects[pid]
        rates = self.project_rates(pid, m)
        rev = [r for r in self.s.revenues if r.get("project_id") == pid and month_start(r["competence"]) == m]
        gross = sum((D(r["gross_amount"]) for r in rev), D(0))
        if p.get("is_pro_bono"):
            gross = D(0)
        exp = [e for e in self.s.expenses if e.get("project_id") == pid and not e.get("allocation_method") and month_start(e["competence"]) == m]
        direct = sum((D(e["amount"]) for e in exp), D(0))
        if self.off(pid, m):  # inativo o mês inteiro: sem receita nem custos diretos; pessoal e rateio já saem pelos dias ativos
            gross = direct = D(0)
        share = _share or self.team_cost_share(m)
        perf = _perf or self.performance_amounts(m)
        staff = [s for s in (_staff if _staff is not None else self.staffing(m)) if s["project_id"] == pid]
        mine = share["projects"].get(pid)
        alloc = {t: (mine[t] if mine and share["configured"] and not p.get("is_pro_bono") else D(0)) for t in TEAM_COST_TYPES}
        # empate de dias: a ordem de nomes do banco decide quem recebe o centavo de resíduo; aceita as duas leituras
        tied = bool(mine) and not p.get("is_pro_bono") and pid in share["residue_holders"] and len(share["residue_holders"]) > 1
        sign = -1 if pid == share["residue_first"] else 1
        alt = {t: ([alloc[t] + sign * share["residue"][t]] if tied and share["residue"][t] else []) for t in TEAM_COST_TYPES}
        missing = [t for t in TEAM_COST_TYPES if t not in share["configured_types"]]
        total_alloc = sum(alloc.values(), D(0))
        if p.get("is_pro_bono"):
            status = "not_applicable"
        elif not share["configured"]:
            status = "not_configured"
        elif not mine:
            status = "not_applicable"
        elif missing:
            status = "partial"
        elif total_alloc == 0 and not any(alt.values()):
            status = "zero"
        else:
            status = "allocated"
        team_cost = sum((s["monthly_cost"] * s["share"] for s in staff if s["monthly_cost"] is not None), D(0))
        hours = sum((s["productive_hours"] * s["share"] for s in staff if s["monthly_cost"] is not None), D(0))
        ded = sum((s["monthly_cost"] * s["share"] for s in staff if s["monthly_cost"] is not None and s["dedicated"]), D(0))
        return {
            "project_id": pid, "competence": m.isoformat(), "is_pro_bono": bool(p.get("is_pro_bono")),
            "tax_rate": rates["tax_rate"], "variable_rate": rates["variable_rate"], "margin_target": rates["margin_target"],
            "target_source": rates["target_source"],
            "gross": r2(gross), "tax": r2(gross * rates["tax_rate"]), "variable_costs": r2(gross * rates["variable_rate"]),
            "direct_expenses": r2(direct),
            "alloc_fixed": alloc["fixa"], "alloc_operational": alloc["operacional"], "alloc_admin": alloc["administrativa"],
            "alloc_alternatives": {TEAM_COST_FIELD[t]: alt[t] for t in TEAM_COST_TYPES},
            "alloc_performance": r2(perf["projects"].get(pid, D(0))),
            "alloc_status": status, "active_days": mine["days"] if mine else None,
            "active_in_month": self.active_in_month(pid, m),
            "team_cost": r2(team_cost), "team_cost_dedicated": r2(ded), "team_cost_shared": r2(r2(team_cost) - r2(ded)),
            "hours": r2(hours),
            "people_allocated": sum(1 for s in staff if s["share"] > 0),
            "people_without_cost": sum(1 for s in staff if s["monthly_cost"] is None),
            "revenue_entries": len(rev), "direct_entries": len(exp),
            "board_ids": sorted({b["board_id"] for b in self.s.project_boards if b["project_id"] == pid}),
        }

    # ---- painel por quadro (filtro de quadro, exportação de rentabilidade e fechamento) ----
    def boards_in_month(self, pid: str, month: date) -> list[str]:
        """Quadros vinculados ao projeto em algum dia do mês."""
        m = month_start(month)
        last = next_month(m) - timedelta(days=1)
        return sorted({b["board_id"] for b in self.s.project_boards if b["project_id"] == pid
                       and date.fromisoformat((b.get("valid_from") or "2000-01-01")[:10]) <= last
                       and (not b.get("valid_to") or date.fromisoformat(b["valid_to"][:10]) >= m)})

    def board_unmodelled(self, month: date) -> list[str]:
        out = self.unmodelled(month)
        m = month_start(month)
        if not self.team_cost_share(m)["configured"] and any(e.get("allocation_method") and month_start(e["competence"]) == m for e in self.s.expenses):
            out.append("despesas compartilhadas antigas (sem custos gerais cadastrados)")
        return out

    def board_overview(self, month: date) -> dict:
        """{board_id: linha esperada}: cada valor do projeto dividido igualmente entre os quadros dele no mês.

        Regras conferidas: faturamento, imposto e custo variável só de projetos com o financeiro ligado e fora do
        pró-bono; custos diretos de qualquer projeto; rateio geral (pró-bono fora) e por performance; pessoal; e a
        meta do projeto financeiro único do quadro (sem projeto único, a meta padrão da equipe em vigor)."""
        m = month_start(month)
        share, perf, staff = self.team_cost_share(m), self.performance_amounts(m), self.staffing(m)
        zero = lambda: {"gross": D(0), "tax": D(0), "var": D(0), "direct": D(0), "allocated": D(0), "team_cost": D(0), "projects": [], "finance_projects": []}
        out = {b["id"]: zero() for b in self.s.boards}
        for p in self.s.projects:
            pid = p["id"]
            boards = [b for b in self.boards_in_month(pid, m) if b in out]
            if not boards or self.off(pid, m):
                continue
            n = D(len(boards))
            rates = self.project_rates(pid, m)
            counts_revenue = bool(p.get("finance_enabled")) and not p.get("is_pro_bono")
            gross = sum((D(r["gross_amount"]) for r in self.s.revenues if r.get("project_id") == pid and month_start(r["competence"]) == m), D(0)) if counts_revenue else D(0)
            direct = sum((D(e["amount"]) for e in self.s.expenses if e.get("project_id") == pid and not e.get("allocation_method") and month_start(e["competence"]) == m), D(0))
            mine = share["projects"].get(pid)
            general = sum((mine[t] for t in TEAM_COST_TYPES), D(0)) if mine and share["configured"] else D(0)
            performance = perf["projects"].get(pid, D(0))
            people = sum((x["monthly_cost"] * x["share"] for x in staff if x["project_id"] == pid and x["monthly_cost"] is not None), D(0))
            for b in boards:
                row = out[b]
                row["gross"] += gross / n
                row["tax"] += gross / n * rates["tax_rate"]
                row["var"] += gross / n * rates["variable_rate"]
                row["direct"] += direct / n
                row["allocated"] += (general + performance) / n
                row["team_cost"] += people / n
                row["projects"].append(pid)
                if p.get("finance_enabled"):
                    row["finance_projects"].append(pid)
        settings = {x["board_id"]: x for x in self.s.finance_settings if x.get("board_id")}
        team_target = self.team_rates(m)["margin_target"]
        # empate de dias: o centavo de resíduo pode cair em outro projeto; a soma dos quadros aceita essa folga
        slack = sum((abs(v) for v in share["residue"].values()), D(0)) if len(share["residue_holders"]) > 1 else D(0)
        if perf.get("ambiguous"):
            slack += CENT * len(self.performance_cost_share(m)["slices"])
        for b, row in out.items():
            row["direct_expenses"] = row.pop("direct") + r2(row.pop("var"))
            only = row["finance_projects"][0] if len(row["finance_projects"]) == 1 else None
            if b in settings and settings[b].get("margin_target") is not None:
                row["margin_target"], row["target_source"] = D(settings[b]["margin_target"]), "quadro"
            elif only:
                row["margin_target"], row["target_source"] = self.project_rates(only, m)["margin_target"], "projeto único do quadro"
            else:
                row["margin_target"], row["target_source"] = team_target, "padrão da equipe"
            row["slack"] = slack
        return out

    def team_months(self, months: list[date]) -> dict:
        """{project_id: {mês: linha esperada}} para todos os projetos com financeiro ligado."""
        out = defaultdict(dict)
        for m in months:
            share, perf, staff = self.team_cost_share(m), self.performance_amounts(m), self.staffing(m)
            for p in self.s.projects:
                if p.get("finance_enabled"):
                    out[p["id"]][m.isoformat()] = self.project_month(p["id"], m, share, perf, staff)
        return dict(out)


# ---- fórmulas do resultado (as mesmas de engine.ts/dre.ts, reescritas) ----
def result_of(rows: list[dict]) -> dict:
    """Soma meses de um ou mais projetos e devolve receita líquida, resultados e margens."""
    s = lambda k: sum((D(r.get(k)) for r in rows), D(0))
    gross, tax = s("gross"), s("tax")
    staff, variable, direct = s("team_cost"), s("variable_costs"), s("direct_expenses")
    indirect = s("alloc_fixed") + s("alloc_operational") + s("alloc_admin") + s("alloc_performance")
    net = gross - tax
    direct_result = net - staff - variable - direct
    managerial = direct_result - indirect
    ok = net > 0
    return {
        "gross": gross, "tax": tax, "net": net, "team_cost": staff, "variable_costs": variable, "direct_expenses": direct,
        "indirect": indirect, "general_indirect": indirect - s("alloc_performance"), "performance_indirect": s("alloc_performance"),
        "direct_result": direct_result, "managerial_result": managerial,
        "direct_margin": (direct_result / net) if ok else None,
        "managerial_margin": (managerial / net) if ok else None,
    }


def margin_band(result: Decimal, margin: Decimal | None, target: Decimal, pro_bono=False) -> str:
    if pro_bono:
        return "pro_bono"
    if margin is None:
        return "prejuizo" if result < 0 else "sem_dados"
    if result < 0 or margin < 0:
        return "prejuizo"
    return "meta_atingida" if margin >= target - Decimal("1e-9") else "abaixo_meta"


def brl(v) -> str:
    """Mesmo texto do Intl pt-BR (com espaço comum no lugar do espaço não separável)."""
    v = r2(D(v))
    body = f"{abs(v):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{'-' if v < 0 else ''}R$ {body}"


def pct(v, digits=1) -> str:
    """formatPct de engine.ts: até uma casa, sem zeros à direita."""
    q = (D(v) * 100).quantize(Decimal(10) ** -digits, rounding=ROUND_HALF_UP)
    body = f"{q:f}".rstrip("0").rstrip(".") if "." in f"{q:f}" else f"{q:f}"
    return body.replace(".", ",") + "%"
