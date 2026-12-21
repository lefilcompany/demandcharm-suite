#!/usr/bin/env python3
"""E2E do caminho feliz do módulo financeiro, pela tela, com conferência independente dos cálculos.

Roteiro (cada passo é feito na interface e conferido contra o oráculo de `finance_oracle.py`):
  1. cria uma performance de teste              6. lança um custo direto
  2. adiciona pessoas a ela                     7. lança custos por performance (recorrente e de um mês só)
  3. cria um projeto inativo com essa performance, confere que nada conta e o ativa
                                               8. rateio: confere a divisão e liga/desliga o pró-bono
  4. vincula um quadro já existente             9. configura os custos gerais do mês
  5. lança o faturamento (contrato mensal)     10. configura a meta de margem do projeto
 11. percorre as telas (projeto, Sumário, Por projeto, Por performance, Custos) comparando os números e simula a
     noite do último dia do mês, quando o UTC já virou e o mês do financeiro (São Paulo) ainda não
 12. remove tudo o que criou, pela tela (custos, performance ainda em uso — com aviso —, projeto) e confere que a
     equipe voltou exatamente ao estado anterior

Onde roda: só em equipe de testes (padrão LIMA TESTES). O teste altera custos gerais e recebe parte do rateio
enquanto existe, então recusa qualquer outra equipe, a menos que E2E_FIN_TEAM a nomeie de propósito.

Pré-requisitos: dev server em http://localhost:8080 e uma sessão (`lovable auth-session`) de alguém que seja
dono da equipe de testes (cria performances) com perfil Gestor financeiro, e que não esteja em nenhuma performance.

Uso:  python3 e2e/finance_happy_path.py            roteiro completo + limpeza
      python3 e2e/finance_happy_path.py --cleanup-only   só remove o que uma execução interrompida deixou
Variáveis: E2E_FIN_TEAM, E2E_FIN_PEOPLE ("Nome A,Nome B"), E2E_FIN_BOARD (nome do quadro), E2E_BASE_URL.
Saída: /tmp/browser/finance-happy-path/ (capturas, state.json, report.md, report.json). Código de saída 1 se houver falha.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
import time
import traceback
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from playwright.async_api import async_playwright, expect  # noqa: E402

from finance_api import Api, ApiError, diff_month, load_snapshot  # noqa: E402
from finance_oracle import (CENT, D, SP, TEAM_COST_TYPES, Oracle, add_months, brl, margin_band, month_start, next_month, pct, r2,  # noqa: E402
                            result_of)

try:
    from lovable_playwright_defaults import signed_in_context
except ImportError:  # fora do sandbox: a sessão é injetada à mão
    signed_in_context = None

BASE = os.environ.get("E2E_BASE_URL", "http://localhost:8080")
TEAM_NAME = os.environ.get("E2E_FIN_TEAM", "LIMA TESTES")
OUT = Path("/tmp/browser/finance-happy-path")
SHOTS = OUT / "screenshots"
STATE_FILE = OUT / "state.json"
SHOTS.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=25_000)

# Valores do roteiro: centavos "quebrados" de propósito, para exercitar arredondamentos e resíduos.
MONTHLY_FEE = Decimal("30000.00")
CONTRACT_MONTHS = 2
DIRECT_COST = Decimal("1234.56")
PERF_COST_RECURRING = Decimal("1000.01")
PERF_COST_ONCE = Decimal("333.33")
TEAM_COSTS = {"fixa": Decimal("16000.01"), "operacional": Decimal("9999.99"), "administrativa": Decimal("5432.10")}
TEAM_COST_LABEL = {"fixa": "Custo fixo", "operacional": "Custo operacional", "administrativa": "Custo administrativo"}
TARGET = Decimal("0.45")

digits = lambda v: f"{r2(D(v)):.2f}".replace(".", "")  # campo de moeda: os dígitos entram pelos centavos
plain = lambda s: " ".join(str(s).replace("\xa0", " ").replace("\u202f", " ").split())


def money_re(v) -> re.Pattern:
    """Valor em reais como a tela escreve, aceitando espaço não separável; o sinal faz parte da busca."""
    t = brl(v)
    neg = t.startswith("-")
    body = re.escape(t.lstrip("-").replace("R$ ", ""))
    return re.compile((r"-" if neg else r"(?<!-)") + r"R\$\s*" + body + r"(?![\d])")


def money_in(text: str) -> list[Decimal]:
    out = []
    for sign, num in re.findall(r"(-?)R\$\s*([\d.]+,\d{2})", text.replace("\xa0", " ").replace("\u2212", "-")):
        out.append(D(num.replace(".", "").replace(",", ".")) * (-1 if sign else 1))
    return out


class Report:
    def __init__(self):
        self.items: list[dict] = []
        self.step_name = "preparo"
        self.started = time.time()

    def step(self, name: str):
        self.step_name = name
        print(f"\n== {name}", flush=True)

    def _add(self, status: str, name: str, detail: str = "", kind: str = ""):
        self.items.append({"step": self.step_name, "status": status, "name": name, "detail": detail, "kind": kind})
        mark = {"ok": "ok   ", "fail": "FALHA", "warn": "AVISO", "info": "info "}[status]
        print(f"  {mark} {name}{' — ' + detail if detail else ''}", flush=True)

    def ok(self, name, detail=""): self._add("ok", name, detail)
    def info(self, name, detail=""): self._add("info", name, detail)
    def warn(self, name, detail="", kind="inconsistência"): self._add("warn", name, detail, kind)
    def fail(self, name, detail="", kind="cálculo"): self._add("fail", name, detail, kind)

    def check(self, cond: bool, name: str, detail: str = "", kind: str = "cálculo") -> bool:
        (self.ok(name) if cond else self.fail(name, detail, kind))
        return bool(cond)

    def eq(self, actual, expected, name: str, kind: str = "cálculo") -> bool:
        return self.check(actual == expected, name, f"obtido {actual} × esperado {expected}", kind)

    @property
    def failures(self): return [i for i in self.items if i["status"] == "fail"]
    @property
    def warnings(self): return [i for i in self.items if i["status"] == "warn"]

    def write(self, state: dict, crashed: str | None):
        counts = {s: sum(1 for i in self.items if i["status"] == s) for s in ("ok", "fail", "warn", "info")}
        (OUT / "report.json").write_text(json.dumps({"state": state, "counts": counts, "crashed": crashed, "items": self.items}, ensure_ascii=False, indent=1, default=str))
        lines = [f"# E2E do financeiro — caminho feliz ({state.get('tag')})", "",
                 f"- Equipe: {TEAM_NAME} · mês do teste: {state.get('m0')} · duração: {int(time.time() - self.started)} s",
                 f"- Verificações: {counts['ok']} ok, {counts['fail']} falhas, {counts['warn']} avisos", ""]
        if crashed:
            lines += ["## Roteiro interrompido", "", f"```\n{crashed}\n```", ""]
        for title, status in (("Falhas", "fail"), ("Avisos", "warn")):
            rows = [i for i in self.items if i["status"] == status]
            if rows:
                lines += [f"## {title}", ""] + [f"- **{i['step']}** · {i['name']}{' — ' + i['detail'] if i['detail'] else ''}" for i in rows] + [""]
        lines += ["## Passos", ""]
        last = None
        for i in self.items:
            if i["step"] != last:
                last = i["step"]; lines.append(f"### {last}")
            lines.append(f"- [{i['status']}] {i['name']}{' — ' + i['detail'] if i['detail'] and i['status'] != 'ok' else ''}")
        (OUT / "report.md").write_text("\n".join(lines) + "\n")


class Run:
    """Estado de uma execução: ids do que foi criado (para a limpeza), oráculo e navegador."""

    def __init__(self, api: Api, rep: Report):
        self.api, self.rep = api, rep
        self.tag = f"E2E-FIN-HP-{int(time.time())}"
        self.perf_name = f"{self.tag} Performance"
        self.project_name = f"{self.tag} Projeto"
        self.cost_names = {"recurring": f"{self.tag} licenças", "once": f"{self.tag} evento pontual"}
        self.direct_desc = f"{self.tag} custo direto"
        today = datetime.now(SP).date()
        self.today = today
        self.m0 = month_start(today)
        self.months = [add_months(self.m0, i) for i in (-1, 0, 1, 2)]
        self.state: dict = {"tag": self.tag, "m0": self.m0.isoformat(), "team_name": TEAM_NAME}
        self.page = None
        self.emails: list[dict] = []
        self.page_errors: list[str] = []
        self.console_errors: list[str] = []

    # ---------- estado para a limpeza ----------
    def save(self, **kv):
        self.state.update(kv)
        STATE_FILE.write_text(json.dumps(self.state, ensure_ascii=False, indent=1, default=str))

    # ---------- preparo ----------
    def preflight(self):
        rep, api = self.rep, self.api
        rep.step("0. Preparo e guarda da equipe de testes")
        mine = api.rows("team_members", f"user_id=eq.{api.user_id}&select=id,team_id,role,member_kind,team:teams(id,name)&order=id")
        team = next((m for m in mine if (m.get("team") or {}).get("name") == TEAM_NAME), None)
        if not team:
            raise SystemExit(f"A sessão atual não participa da equipe de testes '{TEAM_NAME}'. O teste não roda em outra equipe.")
        if len(mine) > 1:
            rep.info("sessão em mais de uma equipe", "a equipe de testes é escolhida no navegador pelo seletor salvo")
        self.team_id = team["team_id"]
        self.save(team_id=self.team_id, user_id=api.user_id)
        rep.check(team["role"] == "admin", "quem roda é dono da equipe de testes", f"papel {team['role']}", "preparo")
        can = api.rpc("has_finance_permission", {"_user_id": api.user_id, "_permission": "finance.manage_settings", "_team_id": self.team_id, "_board_id": None})
        rep.check(can is True, "quem roda é gestor financeiro", f"has_finance_permission = {can}", "preparo")
        if team["role"] != "admin" or can is not True:
            raise SystemExit("Sessão sem as permissões do roteiro (dono + gestor financeiro).")
        leftovers = api.rows("projects", f"team_id=eq.{self.team_id}&name=like.E2E-FIN-HP-*&select=id,name&order=id")
        rep.check(not leftovers, "nenhum projeto de execução anterior ficou para trás", ", ".join(p["name"] for p in leftovers), "limpeza")
        snap = load_snapshot(api, self.team_id)
        closed = [p for p in snap.periods if month_start(p["competence"]) in self.months and p.get("status") != "open"]
        if closed:
            raise SystemExit("Há mês fechado no período do teste; o roteiro não altera meses fechados.")
        self.baseline = self.capture()
        self.save(team_costs_before=self.baseline["team_costs"])
        self.verify("antes de começar")

    def capture(self) -> dict:
        """Tudo o que precisa estar idêntico depois da limpeza."""
        api, t = self.api, self.team_id
        f, to = self.months[0].isoformat(), self.months[-1].isoformat()
        panel = api.rpc("get_team_projects_finance", {"_team_id": t, "_from": f, "_to": to})
        return {
            "panel": {p["project_id"]: {m["competence"][:10]: m for m in p["months"]} for p in panel},
            "team_costs": api.rows("finance_team_costs", f"team_id=eq.{t}&select=id,cost_type,monthly_amount,valid_from,updated_at,updated_by,created_by&order=id"),
            "performances": api.rows("team_performances", f"team_id=eq.{t}&select=id,name&order=id"),
            "performance_members": api.rows("team_performance_members", "select=performance_id,team_member_id&order=performance_id,team_member_id"),
            "performance_costs": api.rows("finance_performance_costs", f"team_id=eq.{t}&select=id,name&order=id"),
            "project_boards": api.rows("project_boards", f"team_id=eq.{t}&select=project_id,board_id&order=project_id,board_id"),
            "project_members": api.rows("project_members", f"team_id=eq.{t}&select=project_id,user_id&order=project_id,user_id"),
            "attributions": api.rows("finance_demand_attributions", f"team_id=eq.{t}&select=demand_id,competence,project_id,status&order=demand_id,competence"),
            "hours": api.rpc("get_team_projects_hours", {"_team_id": t, "_from": f, "_to": to}),
            "revenues": len(api.rows("finance_revenues", f"team_id=eq.{t}&select=id&order=id")),
            "expenses": len(api.rows("finance_expenses", f"team_id=eq.{t}&select=id&order=id")),
            "targets": len(api.rows("finance_project_targets", f"team_id=eq.{t}&select=id&order=id")),
        }

    # ---------- conferência dos cálculos ----------
    def verify(self, stage: str) -> dict:
        """Recalcula a equipe inteira a partir das tabelas e compara com o que o painel devolve."""
        rep, api, t = self.rep, self.api, self.team_id
        snap = load_snapshot(api, t)
        o = Oracle(snap)
        self.oracle = o
        expected = o.team_months(self.months)
        panel = api.rpc("get_team_projects_finance", {"_team_id": t, "_from": self.months[0].isoformat(), "_to": self.months[-1].isoformat()})
        actual = {p["project_id"]: {m["competence"][:10]: m for m in p["months"]} for p in panel}
        names = {p["id"]: p["name"] for p in snap.projects}
        n = bad = 0
        skipped = {m.isoformat(): o.unmodelled(m) for m in self.months}
        for pid, months in expected.items():
            for comp, exp in months.items():
                if skipped[comp]:
                    continue
                n += 1
                act = actual.get(pid, {}).get(comp)
                diffs = ["projeto ausente no painel"] if act is None else diff_month(exp, act)
                if diffs:
                    bad += 1
                    rep.fail(f"[{stage}] {names[pid]} {comp[:7]}", "; ".join(diffs))
        extra = sorted(set(actual) - set(expected))
        if extra:
            rep.fail(f"[{stage}] painel lista projeto sem financeiro ligado", ", ".join(extra))
        if not bad:
            rep.ok(f"[{stage}] {n} valores projeto×mês do painel iguais ao recálculo independente")
        for comp, why in skipped.items():
            if why:
                rep.info(f"[{stage}] {comp[:7]} fora da comparação", "; ".join(why))

        # projeto do teste: a tela do projeto e a visão da equipe devolvem a mesma linha
        pid = self.state.get("project_id")
        if pid and pid in actual:
            own = api.rpc("get_project_finance_overview", {"_project_id": pid, "_from": self.months[0].isoformat(), "_to": self.months[-1].isoformat()})
            same = all(json.dumps(m, sort_keys=True) == json.dumps(actual[pid][m["competence"][:10]], sort_keys=True) for m in own)
            rep.check(same and len(own) == len(self.months), f"[{stage}] tela do projeto e visão da equipe devolvem os mesmos meses",
                      "get_project_finance_overview difere de get_team_projects_finance", "inconsistência")

        # painel por quadro (Sumário filtrado por quadro, exportação de rentabilidade e fechamento):
        # os mesmos valores dos projetos, divididos igualmente entre os quadros de cada projeto
        last = next_month(self.months[-1]) - timedelta(days=1)
        got = {(r["board_id"], r["competence"][:10]): r
               for r in api.rpc("get_finance_overview", {"_team_id": t, "_from": self.months[0].isoformat(), "_to": last.isoformat()})}
        board_name = {b["id"]: b["name"] for b in o.s.boards}
        bad_b = n_b = 0
        for m in self.months:
            comp = m.isoformat()
            why = o.board_unmodelled(m)
            if why:
                rep.info(f"[{stage}] {comp[:7]} painel por quadro fora da comparação", "; ".join(why))
                continue
            exp_b = o.board_overview(m)
            for bid, e in exp_b.items():
                a = got.get((bid, comp))
                if a is None:
                    bad_b += 1
                    rep.fail(f"[{stage}] painel por quadro sem a linha de {board_name[bid]} em {comp[:7]}", "quadro autorizado ausente", "inconsistência")
                    continue
                tol = CENT * max(1, len(e["projects"])) + e["slack"]
                diffs = [f"{label}: painel {r2(D(a[k]))} × esperado {r2(e[ke])}"
                         for label, k, ke in (("faturamento", "gross", "gross"), ("impostos", "tax", "tax"), ("custos diretos + variáveis", "direct_expenses", "direct_expenses"),
                                              ("rateio", "allocated_expenses", "allocated"), ("pessoal", "team_cost", "team_cost"))
                         if abs(D(a[k]) - e[ke]) > tol]
                if abs(D(a["margin_target"]) - e["margin_target"]) > Decimal("1e-9"):
                    diffs.append(f"meta: painel {pct(a['margin_target'])} × esperado {pct(e['margin_target'])} ({e['target_source']})")
                n_b += 6
                if diffs:
                    bad_b += 1
                    rep.fail(f"[{stage}] painel por quadro · {board_name[bid]} {comp[:7]}", "; ".join(diffs), "inconsistência")
            # nada some nem duplica: a soma dos quadros é a soma dos projetos que têm quadro
            linked = [actual[p][comp] for p in actual if comp in actual[p] and o.boards_in_month(p, m)]
            for label, k, fields in (("faturamento", "gross", ("gross",)), ("pessoal", "team_cost", ("team_cost",)),
                                     ("rateio", "allocated_expenses", ("alloc_fixed", "alloc_operational", "alloc_admin", "alloc_performance"))):
                in_boards = sum((D(got[(bid, comp)][k]) for bid in exp_b if (bid, comp) in got), D(0))
                in_projects = sum((r2(D(r.get(f))) for r in linked for f in fields), D(0))
                if abs(in_boards - in_projects) > CENT * max(1, len(linked)):
                    bad_b += 1
                    rep.fail(f"[{stage}] {comp[:7]} {label} do painel por quadro difere da soma dos projetos com quadro",
                             f"quadros {r2(in_boards)} × projetos {in_projects}", "inconsistência")
        if n_b and not bad_b:
            rep.ok(f"[{stage}] {n_b} valores quadro×mês do painel por quadro iguais ao recálculo independente e à soma dos projetos")

        for m in self.months:
            if skipped[m.isoformat()]:
                continue
            comp = m.isoformat()
            rows = [actual[p][comp] for p in actual if comp in actual[p]]
            # custos gerais: origem = distribuído + não distribuído, e a soma dos projetos é a mesma em toda consulta
            share = api.rpc("get_team_cost_share", {"_team_id": t, "_competence": comp})
            osh = o.team_cost_share(m)
            for ct, field in (("fixa", "alloc_fixed"), ("operacional", "alloc_operational"), ("administrativa", "alloc_admin")):
                src = r2(D(share[ct]))
                dist = sum((r2(D(p[ct])) for p in share["projects"]), D(0))
                unalloc = r2(D((share.get("unallocated") or {}).get(ct)))
                in_rows = sum((r2(D(r[field])) for r in rows), D(0))
                if src != osh["costs"][ct]:
                    rep.fail(f"[{stage}] {comp[:7]} custo geral '{ct}' em vigor", f"painel {src} × cadastro {osh['costs'][ct]}")
                if dist + unalloc != src:
                    rep.fail(f"[{stage}] {comp[:7]} rateio '{ct}' não fecha com a origem", f"origem {src} × distribuído {dist} + não distribuído {unalloc}")
                if in_rows != dist:
                    rep.fail(f"[{stage}] {comp[:7]} rateio '{ct}' nos projetos difere da conferência de Custos", f"projetos {in_rows} × conferência {dist}", "inconsistência")
            days = {p["id"]: p["days"] for p in share["projects"]}
            exp_days = {k: v["days"] for k, v in osh["projects"].items()}
            if days != exp_days:
                rep.fail(f"[{stage}] {comp[:7]} dias ativos do rateio", f"painel {days} × esperado {exp_days}")
            # custos por performance
            ps = api.rpc("get_performance_cost_share", {"_team_id": t, "_competence": comp})
            ops = o.performance_amounts(m)
            tot, dist, un = r2(D(ps["total"])), r2(D(ps["distributed"])), r2(D(ps["unallocated"]))
            in_rows = sum((r2(D(r.get("alloc_performance"))) for r in rows), D(0))
            if tot != r2(ops["total"]) or tot != dist + un:
                rep.fail(f"[{stage}] {comp[:7]} custos por performance não fecham", f"origem {tot} (cadastro {r2(ops['total'])}) × distribuído {dist} + não distribuído {un}")
            if in_rows != dist:
                rep.fail(f"[{stage}] {comp[:7]} custo por performance nos projetos difere da conferência", f"projetos {in_rows} × conferência {dist}", "inconsistência")
            # pessoas alocadas (base do resultado por cabeça): cada pessoa uma vez
            staff = o.staffing(m)
            heads = {s["user_id"] for s in staff if o.active_in_month(s["project_id"], m)}
            ap = api.rpc("get_team_allocated_people", {"_team_id": t, "_from": comp, "_to": comp})[0]
            if ap["total"] != len(heads):
                rep.fail(f"[{stage}] {comp[:7]} pessoas alocadas (resultado por cabeça)", f"painel {ap['total']} × esperado {len(heads)}")
            # pessoal: as partes de cada pessoa somam 100% do custo dela, nem mais nem menos
            by_user: dict[str, Decimal] = {}
            for s in staff:
                by_user[s["user_id"]] = by_user.get(s["user_id"], D(0)) + s["share"]
            off = {u: v for u, v in by_user.items() if abs(v - 1) > Decimal("1e-9")}
            if off:
                rep.fail(f"[{stage}] {comp[:7]} partes de pessoal não somam 100%", str(off))
            rec = api.rpc("get_shared_staff_reconciliation", {"_team_id": t, "_from": comp, "_to": comp})
            for person in rec:
                mine = [s for s in staff if s["user_id"] == person["user_id"]]
                if len(person["projects"]) != len(mine):
                    rep.fail(f"[{stage}] {comp[:7]} projetos de {person['name']} na conferência de pessoal", f"painel {len(person['projects'])} × esperado {len(mine)}", "inconsistência")
            # faturamento geral da equipe = soma dos projetos (pró-bono fora), sem duplicar
            rs = api.rpc("get_team_revenue_summary_range", {"_team_id": t, "_from": comp, "_to": comp})
            g_rows = sum((r2(D(r["gross"])) for r in rows), D(0))
            t_rows = sum((r2(D(r["tax"])) for r in rows), D(0))
            if r2(D(rs["gross"])) != g_rows or r2(D(rs["tax"])) != t_rows:
                rep.fail(f"[{stage}] {comp[:7]} faturamento geral difere da soma dos projetos",
                         f"geral {rs['gross']} / imposto {rs['tax']} × projetos {g_rows} / {t_rows}", "inconsistência")
            out = api.rpc("get_team_unattributed_summary", {"_team_id": t, "_from": comp, "_to": comp})[0]["outside"] or {}
            loose = {k: v for k, v in out.items() if k != "sources" and D(v) != 0}
            # custo por performance sem nenhum projeto ativo no mês (ex.: único projeto inativado) fica fora dos projetos, com origem identificada
            idle = r2(o.performance_amounts(date.fromisoformat(comp))["unallocated"])
            named = sum((D(x["amount"]) for x in (out.get("sources") or []) if x.get("kind") == "performance_cost"), D(0))
            if idle and r2(D(loose.get("allocated_expenses", 0))) == idle == r2(named):
                loose.pop("allocated_expenses")
            if loose:
                rep.fail(f"[{stage}] {comp[:7]} valores 'fora dos projetos' sem lançamento de origem", str(loose), "inconsistência")
        self.expected, self.actual = expected, actual
        return expected

    def mine(self, m: date) -> dict:
        return self.expected[self.state["project_id"]][m.isoformat()]

    # ---------- navegador ----------
    async def shot(self, name: str):
        await self.page.screenshot(path=str(SHOTS / f"{name}.png"))

    async def toast(self, text: str):
        await expect(self.page.get_by_text(text, exact=True).first).to_be_visible()

    def region(self, name: str):
        return self.page.get_by_role("region", name=name, exact=True)

    async def open_project_finance(self):
        page = self.page
        await page.goto(f"{BASE}/app/projects/{self.state['project_id']}/finance", wait_until="domcontentloaded")
        await expect(page.get_by_role("heading", name=re.compile(re.escape(f"Gestão financeira · {self.project_name}")))).to_be_visible()

    async def nav(self, label: str):
        """Abas laterais da gestão financeira do projeto (rolam até a seção)."""
        await self.page.get_by_role("navigation", name="Seções financeiras").get_by_role("button", name=re.compile(rf"^{re.escape(label)}")).click()

    async def open_finance(self, query: str, tab: str):
        page = self.page
        await page.goto(f"{BASE}/app/finance?{query}", wait_until="domcontentloaded")
        await expect(page.get_by_role("tab", name=tab, exact=True)).to_have_attribute("aria-selected", "true")

    async def result_rows(self) -> dict[str, str]:
        """Linhas da DRE do projeto: rótulo → texto do valor."""
        region = self.region("Resultado do projeto")
        out = {}
        for row in await region.locator("dl > div").all():
            label = plain(await row.locator(":scope > dt").inner_text())
            out[label] = plain(await row.locator(":scope > dd").inner_text())
        return out

    async def check_result_panel(self, stage: str, m: date):
        """A tela 'Resultado' do projeto mostra, sem recarregar, os números esperados do mês."""
        rep, page = self.rep, self.page
        exp = self.mine(m)
        res = result_of([exp])
        region = self.region("Resultado do projeto")
        await self.nav("Resultado")
        try:
            await expect(region).to_contain_text(money_re(res["managerial_result"]))
        except AssertionError:
            got = money_in(plain(await region.inner_text()))[:1]
            rep.fail(f"[{stage}] Resultado gerencial na tela do projeto", f"esperado {brl(res['managerial_result'])}; a tela mostra {brl(got[0]) if got else 'outro valor'} sem recarregar", "tela")
            return
        rows = await self.result_rows()
        find = lambda prefix: next((v for k, v in rows.items() if prefix in k), None)
        staff = exp["team_cost"]
        other = exp["variable_costs"] + exp["direct_expenses"]  # o custo direto do roteiro é da categoria "Outros"
        wanted = [("Faturamento bruto", res["gross"]), ("Impostos", res["tax"]), ("Receita após impostos", res["net"]),
                  ("Pessoal compartilhado", staff), ("Outros custos diretos", other), ("Resultado direto", res["direct_result"]),
                  ("Rateio indireto", res["indirect"]), ("Resultado gerencial", res["managerial_result"])]
        bad = []
        for label, value in wanted:
            text = find(label)
            vals = [abs(v) for v in money_in(text or "")]
            if exp["is_pro_bono"] and label in ("Faturamento bruto",) and not vals:
                continue  # pró-bono: a linha diz "não se aplica" em vez de R$ 0,00
            if r2(abs(D(value))) not in vals:
                bad.append(f"{label}: tela '{text}' × esperado {brl(value)}")
        rep.check(not bad, f"[{stage}] DRE do projeto na tela confere linha a linha ({m.isoformat()[:7]})", "; ".join(bad), "tela")
        if not exp["is_pro_bono"]:
            mm = res["managerial_margin"]
            text = find("Margem gerencial")
            want = "Indisponível" if mm is None else pct(mm)
            rep.check(text is not None and want in text, f"[{stage}] margem gerencial na tela", f"tela '{text}' × esperado {want}", "tela")
            band = margin_band(res["managerial_result"], mm, exp["margin_target"])
            badge = region.get_by_role("status").filter(has_text=re.compile("meta|Prejuízo|Sem dados", re.I)).first
            got = await badge.get_attribute("data-band")
            label = await badge.get_attribute("aria-label")
            rep.check(got == band, f"[{stage}] selo de margem '{band}' frente à meta de {pct(exp['margin_target'])}", f"tela '{got}' ({label})", "tela")
            if mm is not None:
                rep.check(f"meta de {pct(exp['margin_target'])}" in (label or ""), f"[{stage}] selo cita a meta em vigor", f"aria-label: {label}", "tela")


# ====================== passos do roteiro ======================

async def step_performance(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("1. Criar a performance de teste")
    await page.goto(f"{BASE}/app/teams/{run.team_id}", wait_until="domcontentloaded")
    await page.get_by_role("button", name="Criar performance").click()
    dialog = page.get_by_role("dialog", name="Criar performance")
    await dialog.get_by_label("Nome *").fill(run.perf_name)
    await dialog.get_by_label("Descrição").fill("Criada pelo teste E2E do financeiro; removida ao final.")
    await dialog.get_by_role("button", name="Criar performance", exact=True).click()
    await run.toast("Performance criada")
    rows = api.rows("team_performances", f"team_id=eq.{run.team_id}&name=eq.{run.perf_name}&select=id,name&order=id")
    rep.check(len(rows) == 1, "performance gravada uma única vez", f"{len(rows)} linhas", "gravação")
    run.save(performance_id=rows[0]["id"])
    await expect(page.get_by_role("button", name=re.compile(re.escape(run.perf_name) + r".*0 pessoas"))).to_be_visible()
    rep.ok("performance aparece na lista com 0 pessoas")
    await run.shot("01_performance")


async def step_people(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("2. Adicionar pessoas à performance")
    await page.get_by_role("button", name=re.compile(re.escape(run.perf_name))).click()
    sheet = page.get_by_role("dialog", name=run.perf_name)
    await expect(sheet.get_by_placeholder("Buscar membro interno...")).to_be_visible()
    labels = sheet.locator("ul label")
    await expect(labels.first).to_be_visible()
    available = [plain(t) for t in await labels.locator("span.text-sm").all_inner_texts()]
    wanted = [n.strip() for n in os.environ.get("E2E_FIN_PEOPLE", "").split(",") if n.strip()] or available[:2]
    missing = [n for n in wanted if n not in available]
    if len(wanted) < 2 or missing:
        raise AssertionError(f"pessoas para a performance: pedidas {wanted}, disponíveis {available}")
    for name in wanted:
        await labels.filter(has=page.get_by_text(name, exact=True)).get_by_role("checkbox").click()
    await expect(sheet.get_by_text(f"{len(wanted)} alterações pendentes")).to_be_visible()
    await sheet.get_by_role("button", name="Confirmar seleção").click()
    await run.toast("Seleção confirmada")
    await expect(sheet.get_by_text("Nenhuma alteração pendente")).to_be_visible()
    members = api.rows("team_performance_members", f"performance_id=eq.{run.state['performance_id']}&select=team_member_id,member:team_members(user_id,member_kind,role)&order=team_member_id")
    rep.eq(len(members), len(wanted), "pessoas gravadas na performance", "gravação")
    rep.check(all(m["member"]["member_kind"] == "internal" and m["member"]["role"] != "admin" for m in members),
              "só internos que não são donos entram na performance", str(members), "regra")
    run.save(people=wanted, people_ids=[m["member"]["user_id"] for m in members])
    await expect(sheet.get_by_text(f"{len(wanted)} pessoas")).to_be_visible()
    await run.shot("02_pessoas")
    await page.keyboard.press("Escape")
    await expect(sheet).to_have_count(0)
    rep.ok(f"selecionadas: {', '.join(wanted)}")
    run.verify("pessoas na performance")  # ainda sem projeto: nada pode mudar nos números


async def step_project(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("3. Criar o projeto com a performance de teste")
    await page.goto(f"{BASE}/app/projects", wait_until="domcontentloaded")
    await page.get_by_role("button", name="Novo projeto").first.click()
    dialog = page.get_by_role("dialog", name="Novo projeto")
    status_switch = dialog.get_by_role("switch", name="Projeto ativo", exact=True)
    await expect(status_switch).to_have_attribute("aria-checked", "true")
    rep.ok("situação inicial vem marcada como Ativo")
    await status_switch.click()
    await expect(status_switch).to_have_attribute("aria-checked", "false")
    await expect(dialog.get_by_text("Inativo", exact=True)).to_be_visible()
    rep.ok("controle da criação permite escolher Inativo")
    await dialog.locator("#folder-name").fill(run.project_name)
    await dialog.get_by_role("combobox", name="Performance").click()
    await page.get_by_role("option", name=run.perf_name, exact=True).click()
    for name in run.state["people"]:
        await dialog.locator("ul label").filter(has_text=name).get_by_role("checkbox").click()
    await expect(dialog.get_by_text(f"{len(run.state['people'])} selecionado(s)")).to_be_visible()
    create = dialog.get_by_role("button", name="Criar", exact=True)
    await expect(create).to_be_enabled()
    await create.click()
    await expect(dialog).to_have_count(0)
    await expect(page.get_by_role("heading", name=run.project_name, exact=True)).to_be_visible()
    rows = api.rows("projects", f"team_id=eq.{run.team_id}&name=eq.{run.project_name}&select=id,finance_enabled,is_pro_bono,performance_id,status,finance_preset_id,created_by&order=id")
    rep.check(len(rows) == 1, "projeto gravado uma única vez", f"{len(rows)} linhas", "gravação")
    p = rows[0]
    run.save(project_id=p["id"])
    rep.check(p["finance_enabled"] and not p["is_pro_bono"] and p["status"] == "inactive", "projeto nasce inativo, comercial e com a chave única coerente", str(p), "regra")
    rep.eq(p["performance_id"], run.state["performance_id"], "projeto ligado à performance de teste", "gravação")
    staff = sorted(m["user_id"] for m in api.rows("project_members", f"project_id=eq.{p['id']}&select=user_id&order=user_id"))
    rep.eq(staff, sorted(run.state["people_ids"]), "integrantes do projeto = pessoas escolhidas", "gravação")
    history = api.rows("project_status_history", f"project_id=eq.{p['id']}&select=status,effective_at,changed_at,reason&order=effective_at")
    rep.check(len(history) == 1 and history[0]["status"] == "inactive" and history[0]["reason"] == "Criação do projeto",
              "situação Inativo da criação fica registrada no histórico", str(history), "gravação")
    card_content = page.get_by_role("heading", name=run.project_name, exact=True).locator("..")
    await expect(card_content.get_by_role("status", name="Projeto inativo", exact=True)).to_be_visible()
    run.verify("projeto criado inativo")
    inactive_month = run.mine(run.m0)
    zero_keys = ("gross", "tax", "variable_costs", "direct_expenses", "alloc_fixed", "alloc_operational", "alloc_admin", "alloc_performance", "team_cost")
    rep.check(not inactive_month["active_in_month"] and all(D(inactive_month[k]) == 0 for k in zero_keys),
              "projeto que nasce inativo não conta pessoal, faturamento, custos nem rateio no mês", str({k: inactive_month[k] for k in (*zero_keys, "active_in_month")}))

    await run.open_project_finance()
    await page.get_by_role("switch", name="Projeto ativo", exact=True).click()
    await page.get_by_role("alertdialog").get_by_role("button", name="Ativar projeto", exact=True).click()
    await run.toast("Projeto ativado")
    current = api.rows("projects", f"id=eq.{p['id']}&select=status")[0]
    rep.eq(current["status"], "active", "projeto criado inativo pode ser ativado", "regra")
    await run.shot("03_projeto")
    exp = run.verify("projeto ativado após nascer inativo")
    row = run.mine(run.m0)
    days_left = (add_months(run.m0, 1) - run.today).days
    rep.eq(row["active_days"], days_left, f"ao ativar hoje, o projeto conta {days_left} dias ativos no mês (rateio proporcional)")
    rep.check(row["team_cost"] > 0 and row["people_allocated"] == len(staff), "pessoal do projeto entra pelo custo hora/homem das pessoas escolhidas", str(row["team_cost"]))
    rep.check(run.mine(run.months[0])["team_cost"] == 0 and run.mine(run.months[0])["alloc_status"] == "not_applicable",
              "mês anterior à criação não recebe pessoal nem rateio", str(run.mine(run.months[0])))
    return exp


async def step_board(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("4. Vincular um quadro já existente ao projeto")
    await run.open_project_finance()
    await run.nav("Horas e custos")
    await run.region("Horas e custos").get_by_role("button", name=re.compile(r"^Quadros")).click()
    dialog = page.get_by_role("dialog", name="Quadros do projeto")
    await dialog.get_by_role("combobox", name="Quadro", exact=True).click()
    options = page.get_by_role("option")
    await expect(options.first).to_be_visible()
    names = [plain(t) for t in await options.all_inner_texts()]
    wanted = os.environ.get("E2E_FIN_BOARD") or names[0]
    await page.get_by_role("option", name=wanted, exact=True).click()
    await dialog.get_by_role("button", name="Vincular", exact=True).click()
    await run.toast("Quadro vinculado")
    links = api.rows("project_boards", f"project_id=eq.{run.state['project_id']}&select=board_id,valid_from,valid_to,board:boards(name)&order=board_id")
    rep.check(len(links) == 1 and links[0]["board"]["name"] == wanted, "vínculo gravado com o quadro escolhido", str(links), "gravação")
    rep.check(links[0]["valid_from"] == "2000-01-01" and links[0]["valid_to"] is None, "vínculo sem mês de início (vale para todo o histórico)", str(links), "regra")
    run.save(board_id=links[0]["board_id"], board_name=wanted)
    await expect(dialog.get_by_role("region", name="Quadros vinculados")).to_contain_text(wanted)
    await run.shot("04_quadro")
    await page.keyboard.press("Escape")
    await expect(run.region("Horas e custos").get_by_role("button", name="Quadros (1)")).to_be_visible()
    rep.ok(f"quadro '{wanted}' vinculado e contado no botão Quadros (1)")
    others = [b for b in run.baseline["project_boards"] if b["board_id"] == links[0]["board_id"]]
    rep.info("quadro compartilhado com outro projeto" if others else "quadro exclusivo do projeto de teste",
             "as horas das demandas dele ficam aguardando destino até alguém escolher" if others else "")
    run.verify("quadro vinculado")
    # horas: registradas = deste projeto + aguardando destino + de outros projetos (nada contado duas vezes)
    d = api.rpc("get_project_hours_diagnostics", {"_project_id": run.state["project_id"]})
    tot = d["totals"]
    parts = D(tot["project_hours"]) + D(tot["pending_hours"]) + D(tot["other_hours"])
    rep.check(abs(parts - D(tot["counted_hours"])) <= Decimal("0.02"), "horas do quadro: contadas = deste projeto + aguardando + outros projetos",
              f"contadas {tot['counted_hours']} × partes {parts}")
    before = {h["project_id"]: D(h["hours_registered"]) for h in run.baseline["hours"]}
    now = {h["project_id"]: D(h["hours_registered"]) for h in api.rpc("get_team_projects_hours", {"_team_id": run.team_id, "_from": run.months[0].isoformat(), "_to": run.months[-1].isoformat()})}
    grew = {k: (before.get(k), v) for k, v in now.items() if k in before and v > before[k]}
    rep.check(not grew, "vincular o quadro não aumenta as horas de nenhum outro projeto", str(grew))


async def step_revenue(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("5. Lançar o faturamento (contrato mensal)")
    await run.nav("Faturamento")
    sec = run.region("Faturamento")
    await sec.get_by_role("radio", name="Contrato mensal (fee)", exact=True).click()
    await sec.get_by_label("Faturamento bruto mensal", exact=True).fill(digits(MONTHLY_FEE))
    await sec.get_by_label("Duração", exact=True).fill(str(CONTRACT_MONTHS))
    await expect(sec.get_by_label("Início", exact=True)).to_have_value(run.today.isoformat())
    await sec.get_by_label("Descrição").fill(f"{run.tag} contrato")
    tax_rate = run.mine(run.m0)["tax_rate"]
    await expect(sec).to_contain_text(money_re(MONTHLY_FEE * CONTRACT_MONTHS))  # prévia: total do contrato
    await expect(sec).to_contain_text(money_re(MONTHLY_FEE * tax_rate))          # prévia: imposto por mês
    rep.ok(f"prévia mostra total {brl(MONTHLY_FEE * CONTRACT_MONTHS)} e imposto mensal {brl(MONTHLY_FEE * tax_rate)} ({pct(tax_rate)})")
    await sec.get_by_role("button", name="Lançar contrato", exact=True).click()
    await run.toast("Contrato lançado")
    await expect(sec.get_by_text(re.compile("Previsto no contrato"))).to_contain_text(money_re(MONTHLY_FEE * CONTRACT_MONTHS))
    rows = api.rows("finance_revenues", f"project_id=eq.{run.state['project_id']}&select=id,competence,gross_amount,billing_model,contract_id,contract_total,contract_start,status&order=competence")
    want = [(add_months(run.m0, i).isoformat(), MONTHLY_FEE) for i in range(CONTRACT_MONTHS)]
    rep.eq([(r["competence"][:10], r2(D(r["gross_amount"]))) for r in rows], want, "uma parcela por mês, com o valor mensal em cada uma", "gravação")
    rep.check(len({r["contract_id"] for r in rows}) == 1 and all(r["billing_model"] == "monthly" for r in rows), "parcelas do mesmo contrato mensal", str(rows), "gravação")
    rep.check(all(r2(D(r["contract_total"])) == MONTHLY_FEE * CONTRACT_MONTHS for r in rows), "total do contrato é só a soma dos meses", str(rows), "gravação")
    run.save(contract_id=rows[0]["contract_id"])
    await run.shot("05_faturamento")
    run.verify("faturamento lançado")
    for i in range(CONTRACT_MONTHS):
        m = add_months(run.m0, i)
        row = run.actual[run.state["project_id"]][m.isoformat()]
        rep.eq(r2(D(row["gross"])), MONTHLY_FEE, f"faturamento de {m.isoformat()[:7]} = valor mensal, nunca o total do contrato")
        rep.eq(r2(D(row["tax"])), r2(MONTHLY_FEE * tax_rate), f"imposto de {m.isoformat()[:7]} = {pct(tax_rate)} do mês")
    after = run.actual[run.state["project_id"]][run.months[-1].isoformat()]
    rep.eq(r2(D(after["gross"])), D(0), "mês depois do contrato fica sem faturamento")
    rep.eq(after["revenue_entries"], 0, "mês depois do contrato aparece como 'sem lançamento', não como zero lançado")
    await run.check_result_panel("faturamento lançado", run.m0)


async def step_direct_cost(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("6. Lançar um custo direto")
    await run.nav("Custos diretos")
    sec = run.region("Custos diretos")
    await sec.get_by_role("button", name="Novo custo", exact=True).click()
    sheet = page.get_by_role("dialog", name="Novo custo direto")
    await sheet.get_by_label("Categoria").click()
    await page.get_by_role("option", name="Outros", exact=True).click()
    await sheet.get_by_label("Descrição").fill(run.direct_desc)
    await sheet.get_by_label("Valor").fill(digits(DIRECT_COST))
    await expect(sheet.get_by_label("Competência")).to_have_value(run.m0.isoformat()[:7])
    await sheet.get_by_role("button", name="Salvar custo", exact=True).click()
    await run.toast("Custo salvo")
    await expect(sec.get_by_text(run.direct_desc, exact=True)).to_be_visible()
    rows = api.rows("finance_expenses", f"project_id=eq.{run.state['project_id']}&select=id,competence,amount,direct_category,allocation_method,board_id&order=id")
    rep.check(len(rows) == 1 and r2(D(rows[0]["amount"])) == DIRECT_COST and rows[0]["competence"][:10] == run.m0.isoformat()
              and rows[0]["direct_category"] == "outros" and rows[0]["allocation_method"] is None, "custo direto gravado no projeto e no mês", str(rows), "gravação")
    run.save(expense_id=rows[0]["id"])
    await expect(sec.get_by_role("button", name=re.compile(r"^Todas"))).to_contain_text(money_re(DIRECT_COST))
    await run.shot("06_custo_direto")
    run.verify("custo direto lançado")
    rep.eq(r2(D(run.actual[run.state["project_id"]][run.m0.isoformat()]["direct_expenses"])), DIRECT_COST, "custo direto conta só no mês lançado")
    rep.eq(r2(D(run.actual[run.state["project_id"]][add_months(run.m0, 1).isoformat()]["direct_expenses"])), D(0), "custo direto não se repete no mês seguinte")
    await run.check_result_panel("custo direto lançado", run.m0)


async def step_performance_costs(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("7. Lançar custos por performance")
    await run.open_finance("aba=manage&custos=performance", "Custos")
    panel = page.get_by_role("tabpanel", name="Custos por performance")
    for key, amount, recurring in (("recurring", PERF_COST_RECURRING, True), ("once", PERF_COST_ONCE, False)):
        await panel.get_by_role("button", name="Novo custo", exact=True).click()
        dialog = page.get_by_role("dialog", name="Novo custo por performance")
        await dialog.get_by_label("Nome do custo").fill(run.cost_names[key])
        await dialog.locator("#performance-cost-amount").fill(digits(amount))
        await expect(dialog.get_by_label("Mês de início")).to_have_value(run.m0.isoformat()[:7])
        if not recurring:
            await dialog.get_by_role("switch", name="Custo recorrente").click()
            await expect(dialog.get_by_text("Conta somente no mês de início desta vigência")).to_be_visible()
        await dialog.get_by_label(run.perf_name, exact=True).check()
        await expect(dialog).to_contain_text(money_re(amount))
        await dialog.get_by_role("button", name="Cadastrar custo", exact=True).click()
        await run.toast("Custo por performance cadastrado")
        await expect(dialog).to_have_count(0)
        await expect(panel.get_by_role("heading", name=run.cost_names[key], exact=True)).to_be_visible()
    costs = api.rows("finance_performance_costs", f"team_id=eq.{run.team_id}&name=like.{run.tag}*&select=id,name,valid_to,versions:finance_performance_cost_versions(monthly_amount,valid_from,recurring,targets:finance_performance_cost_targets(performance_id))&order=name")
    rep.eq(len(costs), 2, "dois custos por performance gravados", "gravação")
    run.save(performance_cost_ids={c["name"]: c["id"] for c in costs})
    ok = all(len(c["versions"]) == 1 and [t["performance_id"] for t in c["versions"][0]["targets"]] == [run.state["performance_id"]] for c in costs)
    rep.check(ok, "cada custo tem uma vigência, direcionada só à performance de teste", str(costs), "gravação")
    total = PERF_COST_RECURRING + PERF_COST_ONCE
    conf = panel.get_by_role("region", name="Conferência do rateio por performance")
    await expect(conf).to_contain_text(money_re(total))
    text = plain(await conf.inner_text())
    rep.check("A soma confere com a origem." in text, "conferência de Custos por performance fecha com a origem", text[:200], "tela")
    await run.shot("07_custos_performance")
    run.verify("custos por performance")
    pid = run.state["project_id"]
    rep.eq(r2(D(run.actual[pid][run.m0.isoformat()]["alloc_performance"])), total, "mês inicial: projeto recebe o custo recorrente + o de um mês só")
    rep.eq(r2(D(run.actual[pid][add_months(run.m0, 1).isoformat()]["alloc_performance"])), PERF_COST_RECURRING, "mês seguinte: só o custo recorrente continua")
    rep.eq(r2(D(run.actual[pid][run.months[0].isoformat()]["alloc_performance"])), D(0), "mês anterior ao início não recebe custo por performance")
    others = {p: r for p, months in run.actual.items() if p != pid for r in [months[run.m0.isoformat()]] if D(r["alloc_performance"]) != 0}
    rep.check(not others, "nenhum projeto de outra performance recebe parte desse custo", str(list(others)))


async def step_allocation(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("8. Rateio: divisão por dias ativos e pró-bono")
    pid = run.state["project_id"]

    async def check_conference(stage: str, in_split: bool):
        await run.open_finance("aba=manage", "Custos")
        conf = page.get_by_role("region", name="Conferência do rateio", exact=True)
        await expect(conf).to_contain_text("Custo de origem")
        osh = run.oracle.team_cost_share(run.m0)
        source = sum(osh["costs"].values(), D(0))
        await expect(conf).to_contain_text(money_re(source))
        text = plain(await conf.inner_text())
        rep.check("Soma confere com a origem" in text, f"[{stage}] conferência de Custos gerais fecha com a origem ({brl(source)})", text[:160], "tela")
        row = conf.get_by_role("row").filter(has_text=run.project_name)
        if in_split:
            exp = run.mine(run.m0)
            await expect(row).to_have_count(1)
            cells = [plain(t) for t in await row.get_by_role("cell").all_inner_texts()]
            total = exp["alloc_fixed"] + exp["alloc_operational"] + exp["alloc_admin"]
            rep.check(cells[1] == f"{exp['active_days']}/{osh['days_in_month']}", f"[{stage}] dias ativos do projeto na conferência", f"tela {cells[1]} × esperado {exp['active_days']}/{osh['days_in_month']}", "tela")
            got = [money_in(c)[0] for c in cells[2:]]
            want = [exp["alloc_fixed"], exp["alloc_operational"], exp["alloc_admin"], total]
            rep.check(got == want, f"[{stage}] parte do projeto nos custos fixo, operacional e administrativo", f"tela {got} × esperado {want}", "tela")
        else:
            await expect(row).to_have_count(0)
            low = text.lower()  # o rótulo é exibido em maiúsculas
            rep.check("pró-bono (fora do rateio)" in low and run.project_name.lower() in low.split("pró-bono (fora do rateio)")[-1],
                      f"[{stage}] projeto aparece em 'Pró-bono (fora do rateio)' e sai da tabela", text[-200:], "tela")

    await check_conference("comercial", True)
    await run.shot("08a_rateio_comercial")
    before = {p: dict(months) for p, months in run.actual.items()}

    # pró-bono: sai do rateio geral, perde a receita, continua com pessoal e custo por performance
    await run.open_project_finance()
    await page.get_by_role("button", name="Marcar pró-bono", exact=True).click()
    dialog = page.get_by_role("dialog")
    await dialog.get_by_label("Justificativa (investimento estratégico)").fill(f"{run.tag}: conferência do rateio")
    await dialog.get_by_role("button", name="Marcar pró-bono", exact=True).click()
    await run.toast("Projeto marcado como pró-bono")
    await expect(page.get_by_role("heading", name="Investimento e custos do projeto")).to_be_visible()
    run.verify("pró-bono ligado")
    m0 = run.m0.isoformat()
    pb = run.actual[pid][m0]
    rep.check(D(pb["gross"]) == 0 and D(pb["tax"]) == 0 and D(pb["variable_costs"]) == 0, "pró-bono: faturamento, imposto e custo variável deixam de contar", str({k: pb[k] for k in ("gross", "tax", "variable_costs")}))
    rep.check(D(pb["alloc_fixed"]) + D(pb["alloc_operational"]) + D(pb["alloc_admin"]) == 0 and pb["alloc_status"] == "not_applicable", "pró-bono: fica fora do rateio dos custos gerais", str(pb["alloc_status"]))
    rep.eq(r2(D(pb["alloc_performance"])), r2(D(before[pid][m0]["alloc_performance"])), "pró-bono: continua recebendo o custo da própria performance")
    rep.eq(r2(D(pb["team_cost"])), r2(D(before[pid][m0]["team_cost"])), "pró-bono: custo de pessoal não muda")
    rep.eq(r2(D(pb["direct_expenses"])), DIRECT_COST, "pró-bono: custo direto não muda")
    stored = api.rows("finance_revenues", f"project_id=eq.{pid}&select=id&order=id")
    rep.eq(len(stored), CONTRACT_MONTHS, "pró-bono: as parcelas do contrato continuam guardadas", "gravação")
    gain = sum((D(run.actual[p][m0][k]) - D(before[p][m0][k]) for p in run.actual if p != pid for k in ("alloc_fixed", "alloc_operational", "alloc_admin")), D(0))
    lost = sum((D(before[pid][m0][k]) for k in ("alloc_fixed", "alloc_operational", "alloc_admin")), D(0))
    rep.eq(r2(gain), r2(lost), "o que o pró-bono deixa de receber é redistribuído aos demais, centavo a centavo")
    await run.check_result_panel("pró-bono ligado", run.m0)
    await run.shot("08b_pro_bono")
    await check_conference("pró-bono", False)

    await run.open_project_finance()
    await page.get_by_role("button", name="Pró-bono", exact=True).click()
    await page.get_by_role("dialog").get_by_role("button", name="Tirar pró-bono", exact=True).click()
    await run.toast("Projeto deixou de ser pró-bono")
    await expect(page.get_by_role("heading", name="Resultado do projeto")).to_be_visible()
    run.verify("pró-bono desligado")
    money = ("gross", "tax", "variable_costs", "direct_expenses", "alloc_fixed", "alloc_operational", "alloc_admin", "alloc_performance", "team_cost")
    back = all(r2(D(run.actual[p][c][k])) == r2(D(before[p][c][k])) for p in before for c in before[p] for k in money)
    rep.check(back, "ao desligar o pró-bono, todos os projetos voltam exatamente aos valores de antes", "algum valor ficou diferente depois de ligar e desligar")
    await run.check_result_panel("pró-bono desligado", run.m0)


async def step_status(run: Run):
    """Chave única: inativar tira o projeto dos painéis a partir da data; os meses anteriores não mudam."""
    rep, page = run.rep, run.page
    rep.step("10b. Inativar e ativar o projeto (chave única do financeiro)")
    pid = run.state["project_id"]
    money = ("gross", "tax", "variable_costs", "direct_expenses", "alloc_fixed", "alloc_operational", "alloc_admin", "alloc_performance", "team_cost")
    run.verify("antes de inativar")
    before = {p: dict(months) for p, months in run.actual.items()}

    await run.open_finance(f"aba=projects&busca={run.project_name}", "Por projeto")
    row = page.get_by_test_id("project-setup-row").filter(has_text=run.project_name)
    await expect(row).to_have_count(1)
    await expect(row.get_by_role("status", name="Projeto ativo", exact=True)).to_be_visible()
    old = await page.get_by_role("button", name=re.compile(r"^(Ligar financeiro|Desligar)$")).count()
    rep.check(old == 0, "Por projeto não tem mais o botão separado de ligar/desligar o financeiro", f"{old} botões antigos", "tela")
    await row.get_by_role("button", name=f"Ações de {run.project_name}", exact=True).click()
    await page.get_by_role("menuitem", name="Inativar", exact=True).click()
    await page.get_by_role("alertdialog").get_by_role("button", name="Inativar projeto", exact=True).click()
    await run.toast("Projeto inativado")
    await expect(row.get_by_role("status", name="Projeto inativo", exact=True)).to_be_visible()
    run.verify("projeto inativo")
    past, cur, nxt = run.months[0].isoformat(), run.m0.isoformat(), run.months[2].isoformat()
    same = all(r2(D(run.actual[pid][past][k])) == r2(D(before[pid][past][k])) for k in money)
    rep.check(same, "inativo: o mês anterior à inativação continua igual", str({k: (before[pid][past][k], run.actual[pid][past][k]) for k in money}))
    c = run.actual[pid][cur]
    rep.check(all(r2(D(c[k])) == r2(D(before[pid][cur][k])) for k in ("gross", "tax", "direct_expenses", "team_cost")),
              "inativo: no mês da inativação, faturamento, custo direto e pessoal continuam contando", str({k: (before[pid][cur][k], c[k]) for k in ("gross", "team_cost")}))
    n = run.actual[pid][nxt]
    rep.check(D(before[pid][nxt]["gross"]) > 0, "o mês seguinte tinha faturamento antes de inativar (senão a conferência não prova nada)", str(before[pid][nxt]["gross"]))
    rep.check(all(D(n[k]) == 0 for k in money), "inativo: do mês seguinte em diante o projeto não soma faturamento, imposto, custos, pessoal nem rateio", str({k: n[k] for k in money}))
    summary = run.api.rpc("get_team_revenue_summary_range", {"_team_id": run.team_id, "_from": nxt, "_to": nxt})
    listed = [x for x in summary["projects"] if x["project_id"] == pid]
    rep.check(not listed, "inativo: o faturamento do mês seguinte sai do total da equipe", str(listed))
    stored = run.api.rows("finance_revenues", f"project_id=eq.{pid}&select=id&order=id")
    rep.eq(len(stored), CONTRACT_MONTHS, "inativo: as parcelas do contrato continuam guardadas", "gravação")
    await run.shot("10b_inativo")

    await run.open_project_finance()
    await page.get_by_role("switch", name="Projeto ativo", exact=True).click()
    await page.get_by_role("alertdialog").get_by_role("button", name="Ativar projeto", exact=True).click()
    await run.toast("Projeto ativado")
    run.verify("projeto reativado")
    back = all(r2(D(run.actual[p][c][k])) == r2(D(before[p][c][k])) for p in before for c in before[p] for k in money)
    rep.check(back, "ao reativar no mesmo dia, todos os projetos voltam exatamente aos valores de antes", "algum valor ficou diferente depois de inativar e ativar")


async def step_team_costs(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("9. Configurar os custos gerais do mês")
    await run.open_finance("aba=manage", "Custos")
    panel = page.get_by_role("tabpanel", name="Custos gerais")
    await expect(panel.get_by_label("Mês dos custos")).to_have_value(run.m0.isoformat()[:7])
    for ct in TEAM_COST_TYPES:
        label = TEAM_COST_LABEL[ct]
        await panel.get_by_role("button", name=f"Editar {label}", exact=True).click()
        await panel.get_by_label(f"Valor mensal de {label}", exact=True).fill(digits(TEAM_COSTS[ct]))
        await panel.get_by_role("button", name="Salvar", exact=True).click()
        await run.toast(f"{label} atualizado")
        await expect(panel.get_by_role("article").filter(has_text=label)).to_contain_text(money_re(TEAM_COSTS[ct]))
    rows = api.rows("finance_team_costs", f"team_id=eq.{run.team_id}&valid_from=eq.{run.m0.isoformat()}&select=id,cost_type,monthly_amount,valid_from&order=cost_type")
    rep.eq({r["cost_type"]: r2(D(r["monthly_amount"])) for r in rows}, TEAM_COSTS, "três custos gerais gravados com vigência a partir do mês", "gravação")
    run.save(team_cost_ids=[r["id"] for r in rows])
    total = sum(TEAM_COSTS.values(), D(0))
    conf = page.get_by_role("region", name="Conferência do rateio", exact=True)
    await expect(conf).to_contain_text(money_re(total))
    await run.shot("09_custos_gerais")
    run.verify("custos gerais configurados")
    for m in (run.m0, add_months(run.m0, 1)):
        rows_m = [run.actual[p][m.isoformat()] for p in run.actual]
        dist = sum((D(r[k]) for r in rows_m for k in ("alloc_fixed", "alloc_operational", "alloc_admin")), D(0))
        rep.eq(r2(dist), total, f"{m.isoformat()[:7]}: os projetos recebem exatamente {brl(total)} (vale até a próxima alteração)")
    prev = [run.actual[p][run.months[0].isoformat()] for p in run.actual]
    base = [run.baseline["panel"][p][run.months[0].isoformat()] for p in run.baseline["panel"]]
    same = sum((D(r[k]) for r in prev for k in ("alloc_fixed", "alloc_operational", "alloc_admin")), D(0)) == \
        sum((D(r[k]) for r in base for k in ("alloc_fixed", "alloc_operational", "alloc_admin")), D(0))
    rep.check(same, "mês anterior não é reescrito pela nova vigência", "o total rateado do mês anterior mudou")
    exp = run.mine(run.m0)
    osh = run.oracle.team_cost_share(run.m0)
    for ct, field in (("fixa", "alloc_fixed"), ("operacional", "alloc_operational"), ("administrativa", "alloc_admin")):
        by_hand = r2(TEAM_COSTS[ct] * exp["active_days"] / osh["total_days"])
        got = r2(D(run.actual[run.state["project_id"]][run.m0.isoformat()][field]))
        rep.check(abs(got - by_hand) <= abs(osh["residue"][ct]), f"{TEAM_COST_LABEL[ct]}: parte do projeto = valor × {exp['active_days']} ÷ {osh['total_days']} dias",
                  f"painel {got} × conta {by_hand}")
    await run.open_project_finance()
    await run.check_result_panel("custos gerais configurados", run.m0)


async def step_target(run: Run):
    rep, page, api = run.rep, run.page, run.api
    rep.step("10. Configurar a meta de margem do projeto")
    pid = run.state["project_id"]
    before = run.mine(run.m0)
    await run.open_project_finance()
    await run.nav("Meta")
    sec = run.region("Meta")
    await expect(sec).to_contain_text("Meta de margem em vigor")
    await expect(sec).to_contain_text(pct(before["margin_target"]))
    source_before = {"preset": "Perfil copiado", "team": "Padrão da equipe", "contract_type": "Tipo:", "project": "Ajuste do projeto"}[before["target_source"]]
    rep.check(source_before in plain(await sec.inner_text()), f"antes do ajuste a meta é {pct(before['margin_target'])} ({source_before})", plain(await sec.inner_text())[:160], "tela")
    # No projeto a meta é só informativa: a edição fica em Configurações Gerais, aberta pelo botão já no projeto certo.
    await expect(sec.get_by_role("button", name="Salvar ajuste", exact=True)).to_have_count(0)
    await expect(sec.get_by_label("Ajuste de meta %")).to_have_count(0)
    rep.ok("no painel do projeto a meta é só informativa (sem campos de edição)")
    await sec.get_by_role("link", name="Editar meta em Configurações Gerais", exact=True).click()
    sec = page.get_by_role("region", name="Meta por projeto", exact=True)
    await expect(sec.get_by_label("Projeto da meta")).to_have_value(pid)
    await expect(sec).to_contain_text(pct(before["margin_target"]))
    rep.ok("o botão do projeto abre Configurações Gerais com o projeto já escolhido")
    # Primeiro um valor provisório; depois a meta é alterada no mesmo mês (antes isso falhava na unicidade projeto+mês).
    interim = TARGET + D("0.05")
    await sec.get_by_label("Ajuste de meta %").fill(f"{interim * 100:.0f}")
    await sec.get_by_role("button", name="Salvar ajuste", exact=True).click()
    await expect(sec.get_by_text(pct(interim), exact=True).first).to_be_visible()
    await sec.get_by_label("Ajuste de meta %").fill(f"{TARGET * 100:.0f}")
    await expect(sec.get_by_label("Vigência do ajuste")).to_have_value(run.m0.isoformat()[:7])
    await sec.get_by_label("Motivo do ajuste").fill(f"{run.tag} meta")
    await sec.get_by_role("button", name="Salvar ajuste", exact=True).click()
    await expect(sec).to_contain_text(re.compile(r"Origem:\s*Ajuste do projeto"))
    await expect(sec.get_by_text(pct(TARGET), exact=True).first).to_be_visible()
    rows = api.rows("finance_project_targets", f"project_id=eq.{pid}&select=id,margin_target,valid_from,reason&order=id")
    rep.check(len(rows) == 1 and D(rows[0]["margin_target"]) == TARGET and rows[0]["valid_from"] == run.m0.isoformat(), "alterar a meta no mesmo mês substitui o ajuste anterior (uma linha só, com o valor novo)", str(rows), "gravação")
    run.save(target_id=rows[0]["id"])
    await run.open_project_finance()
    await run.nav("Meta")
    info = run.region("Meta")
    await expect(info).to_contain_text(re.compile(r"Origem:\s*Ajuste do projeto"))
    await expect(info.get_by_text(pct(TARGET), exact=True).first).to_be_visible()
    rep.ok("o painel do projeto mostra a meta nova como informativo")
    await run.shot("10_meta")
    run.verify("meta configurada")
    for m in (run.m0, add_months(run.m0, 1)):
        rep.eq(D(run.actual[pid][m.isoformat()]["margin_target"]), TARGET, f"{m.isoformat()[:7]}: meta do projeto passa a {pct(TARGET)}")
    rep.eq(D(run.actual[pid][run.months[0].isoformat()]["margin_target"]), before["margin_target"], "mês anterior ao ajuste mantém a meta antiga")
    others = [p for p in run.actual if p != pid and D(run.actual[p][run.m0.isoformat()]["margin_target"]) != D(run.baseline["panel"][p][run.m0.isoformat()]["margin_target"])]
    rep.check(not others, "a meta dos outros projetos não muda", str(others))
    label = api.rpc("get_project_margin_target", {"_project_id": pid, "_comp": run.m0.isoformat()})
    rep.check(label["source"] == "project" and D(label["margin_target"]) == TARGET, "origem da meta informada como 'Ajuste do projeto'", str(label), "inconsistência")
    await run.check_result_panel("meta configurada", run.m0)


async def step_screens(run: Run):
    """Com tudo configurado, as outras telas mostram os mesmos números (navegando dentro do app)."""
    rep, page, api = run.rep, run.page, run.api
    rep.step("11. Mesmos números em todas as telas")
    pid = run.state["project_id"]
    exp = run.mine(run.m0)
    res = result_of([exp])

    # Horas e custos do projeto
    await run.nav("Horas e custos")
    hc = run.region("Horas e custos")
    await expect(hc).to_contain_text("Despesas do mês")
    box = hc.locator("div.rounded-lg.border").filter(has_text="Despesas do mês").last
    await expect(box).to_contain_text(money_re(exp["team_cost"]))
    text = plain(await box.inner_text())
    rep.check("Custo hora/homem do projeto " + brl(exp["team_cost"]) in text, "Horas e custos: custo hora/homem do projeto", text[:200], "tela")
    total_shown = money_in(text.split("Total de despesas do projeto")[-1])
    total_dre = res["tax"] + res["team_cost"] + res["variable_costs"] + res["direct_expenses"] + res["indirect"]
    rep.check(bool(total_shown) and total_shown[0] == r2(total_dre), "Horas e custos: 'Total de despesas do projeto' = impostos + todos os custos da DRE",
              f"tela {brl(total_shown[0]) if total_shown else '—'} × DRE {brl(total_dre)} (diferença {brl(total_dre - (total_shown[0] if total_shown else 0))}: "
              f"custo por performance {brl(exp['alloc_performance'])}, custos variáveis {brl(exp['variable_costs'])})", "inconsistência")
    people = api.rpc("get_project_hours_costs", {"_project_id": pid, "_competence": run.m0.isoformat()})
    parts = sum((r2(D(p["cost"])) for p in people["people"]), D(0))
    rep.check(abs(parts - exp["team_cost"]) <= Decimal("0.01") * len(people["people"]), "Horas e custos: soma das pessoas = pessoal da DRE", f"pessoas {parts} × DRE {exp['team_cost']}", "inconsistência")
    for p in people["people"]:
        want = r2(D(p["monthly_cost"]) / p["projects_count"])
        rep.check(abs(r2(D(p["cost"])) - want) <= Decimal("0.01"), f"{p['name']}: {brl(p['monthly_cost'])} ÷ {p['projects_count']} projetos = {brl(want)}", f"painel {p['cost']}")
        await expect(hc).to_contain_text(p["name"])
    await run.shot("11a_horas_custos")

    # Por projeto (todos os projetos, só o mês do teste): composição do cartão fecha com o faturamento
    m = run.m0.isoformat()[:7]
    await page.goto(f"{BASE}/app/finance/projetos?de={m}&ate={m}", wait_until="domcontentloaded")
    card = page.get_by_role("article").filter(has=page.get_by_role("heading", name=run.project_name, exact=True))
    await expect(card).to_contain_text(money_re(res["managerial_result"]))
    bar = card.get_by_role("img", name="Composição do faturamento")
    titles = {t.split(":")[0]: money_in(t)[0] for t in [await s.get_attribute("title") for s in await bar.locator("div").all()] if t}
    rep.check(titles.get("Rateio") == r2(res["indirect"]), "Por projeto: 'Rateio' do cartão = rateio indireto da DRE (gerais + performance)",
              f"cartão {brl(titles.get('Rateio', 0))} × DRE {brl(res['indirect'])}", "inconsistência")
    rep.check(sum(titles.values(), D(0)) == r2(res["gross"]), "Por projeto: as fatias do cartão somam o faturamento",
              f"fatias {brl(sum(titles.values(), D(0)))} × faturamento {brl(res['gross'])} ({ {k: str(v) for k, v in titles.items()} })", "inconsistência")
    await run.shot("11b_por_projeto")

    # Painel da equipe, período padrão (jan–dez do ano corrente)
    year = [date(run.m0.year, i, 1) for i in range(1, 13)]
    if any(run.oracle.unmodelled(m) for m in year):
        rep.info("Sumário do ano fora da comparação", "há meses fechados ou lançamentos antigos sem projeto no ano")
        return
    rows_year = [r for months in run.oracle.team_months(year).values() for r in months.values()]
    team = result_of(rows_year)
    await run.open_finance("aba=overview", "Sumário")
    dre = page.get_by_role("region", name="DRE consolidada")
    await expect(dre).to_contain_text(money_re(team["managerial_result"]))
    text = plain(await dre.inner_text())
    bad = [f"{label} {brl(v)}" for label, v in (("Faturamento bruto", team["gross"]), ("Receita após impostos", team["net"]),
           ("Resultado direto", team["direct_result"]), ("Resultado gerencial dos projetos", team["managerial_result"])) if brl(v) not in text]
    rep.check(not bad, f"Sumário {run.m0.year}: DRE consolidada = soma recalculada de todos os projetos", "não encontrado na tela: " + "; ".join(bad), "tela")
    outside = "Fora dos projetos" in text
    rep.check(not outside, "Sumário: nada 'fora dos projetos' gerado pelo roteiro", "a linha 'Fora dos projetos' apareceu", "inconsistência")
    await run.shot("11c_sumario")

    # Por performance: a linha da performance de teste é o projeto de teste
    await page.get_by_role("tab", name="Por performance", exact=True).click()
    mine_year = result_of([r for r in run.oracle.team_months(year)[pid].values()])
    row = page.get_by_role("row").filter(has_text=run.perf_name)
    await expect(row).to_contain_text(money_re(mine_year["managerial_result"]))
    cells = plain(await row.inner_text())
    rep.check(brl(mine_year["gross"]) in cells and brl(mine_year["net"]) in cells, "Por performance: receita bruta e líquida da performance de teste", cells, "tela")
    foot = plain(await page.get_by_role("row").filter(has_text="Total da equipe").inner_text())
    rep.check(brl(team["gross"]) in foot and brl(team["managerial_result"]) in foot, "Por performance: total da equipe = Sumário", foot, "inconsistência")
    await run.shot("11d_por_performance")

    # Custos › Por performance, vindo de dentro do app
    await page.get_by_role("tab", name="Custos", exact=True).click()
    await page.get_by_role("tablist", name="Tipos de custo").get_by_role("tab", name="Por performance", exact=True).click()
    conf = page.get_by_role("region", name="Conferência do rateio por performance")
    await expect(conf).to_contain_text(money_re(PERF_COST_RECURRING + PERF_COST_ONCE))
    rep.ok("Custos › Por performance mantém a origem do mês depois das outras alterações")


async def step_month_boundary(run: Run):
    """Às 22h30 do último dia do mês o UTC já virou, mas o mês do financeiro (São Paulo) não: as telas não podem adiantar."""
    rep = run.rep
    rep.step("11b. Virada do mês: as telas seguem o mês de São Paulo")
    last_day = run.m0 - timedelta(days=1)
    fixed = datetime(last_day.year, last_day.month, last_day.day, 22, 30, tzinfo=SP)  # no passado: a sessão continua válida
    month = last_day.isoformat()[:7]
    label = f"{['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][last_day.month - 1]}/{last_day.year}"
    page = await run.page.context.new_page()
    await page.clock.set_fixed_time(fixed)
    page.on("pageerror", lambda e: run.page_errors.append(str(e)))

    async def value(name: str, locator):
        await expect(locator).to_be_visible()
        got = await locator.input_value()
        rep.check(got == month, f"{name} abre em {month} às 22h30 de {last_day.strftime('%d/%m')}", f"a tela abre em {got} (mês do UTC)", "virada do mês")

    async def text(name: str, locator):
        await expect(locator).to_be_visible()
        got = plain(await locator.inner_text())
        rep.check(got == label, f"{name} abre em {label} às 22h30 de {last_day.strftime('%d/%m')}", f"a tela abre em {got} (mês do UTC)", "virada do mês")

    try:
        await page.goto(f"{BASE}/app/finance?aba=manage", wait_until="domcontentloaded")
        await value("Custos gerais › Mês dos custos", page.get_by_label("Mês dos custos"))
        await page.goto(f"{BASE}/app/finance?aba=manage&custos=performance", wait_until="domcontentloaded")
        await value("Custos por performance › Mês da distribuição", page.get_by_label("Mês da distribuição"))
        await page.goto(f"{BASE}/app/projects/{run.state['project_id']}/finance", wait_until="domcontentloaded")
        await text("Resultado do projeto › início do período", page.get_by_role("button", name="Mês inicial do período"))
        await text("Resultado do projeto › fim do período", page.get_by_role("button", name="Mês final do período"))
        hours = page.get_by_role("region", name="Horas e custos", exact=True)
        await text("Horas e custos › mês", hours.get_by_role("button", name="Mês", exact=True))
        meta = page.get_by_role("region", name="Meta", exact=True)
        await value("Meta › competência", meta.get_by_label("Competência da meta"))
        await page.get_by_role("region", name="Custos diretos", exact=True).get_by_role("button", name="Novo custo", exact=True).click()
        sheet = page.get_by_role("dialog", name="Novo custo direto")
        await value("Novo custo direto › competência", sheet.get_by_label("Competência"))
        await sheet.get_by_role("button", name="Cancelar").click()
        # A edição da meta do projeto fica em Configurações Gerais.
        await page.goto(f"{BASE}/app/finance?aba=settings&projeto={run.state['project_id']}", wait_until="domcontentloaded")
        await value("Meta por projeto › vigência do ajuste", page.get_by_role("region", name="Meta por projeto", exact=True).get_by_label("Vigência do ajuste"))
        await page.screenshot(path=str(SHOTS / "11e_virada_do_mes.png"))
    finally:
        await page.close()


async def step_remove(run: Run):
    """Remove pela tela tudo o que o roteiro criou, na ordem em que um usuário faria."""
    rep, page, api = run.rep, run.page, run.api
    rep.step("12. Remover o que o teste criou")
    # sondagem 1: a performance ainda recebe custos → a exclusão tem de ser recusada dizendo o motivo real
    async def open_performance():
        await page.goto(f"{BASE}/app/teams/{run.team_id}", wait_until="domcontentloaded")
        await page.get_by_role("button", name=re.compile(re.escape(run.perf_name))).click()
        sheet = page.get_by_role("dialog", name=run.perf_name)
        await sheet.get_by_role("button", name="Excluir", exact=True).click()
        return page.get_by_role("alertdialog", name="Excluir performance?")

    confirm = await open_performance()
    await confirm.get_by_role("button", name="Excluir", exact=True).click()
    answer = page.locator("[data-sonner-toast]").last
    await expect(answer).to_be_visible()
    msg = plain(await answer.inner_text())
    still = api.rows("team_performances", f"id=eq.{run.state['performance_id']}&select=id")
    if rep.check(len(still) == 1, "performance que ainda recebe custos não é excluída", "a performance foi apagada mesmo em uso", "regra"):
        rep.check("custos" in msg.lower(), "a recusa explica o motivo real (custos direcionados à performance)", f"mensagem mostrada ao dono da equipe: '{msg}'", "tela")
    await run.shot("12a_performance_em_uso")

    # custos por performance: encerrar e excluir do histórico
    await run.open_finance("aba=manage&custos=performance", "Custos")
    panel = page.get_by_role("tabpanel", name="Custos por performance")
    for name in run.cost_names.values():
        item = panel.get_by_role("article").filter(has=page.get_by_role("heading", name=name, exact=True))
        await item.get_by_role("button", name="Encerrar").click()
        ending = page.get_by_role("dialog")
        await ending.get_by_role("button", name="Encerrar custo", exact=True).click()
        await expect(ending).to_have_count(0)  # só fecha quando o encerramento foi gravado
        await item.get_by_role("button", name=f"Excluir {name}", exact=True).click()
        deleting = page.get_by_role("alertdialog")
        await deleting.get_by_role("button", name="Excluir custo", exact=True).click()
        await expect(deleting).to_have_count(0)  # idem para a exclusão
        await expect(panel.get_by_role("heading", name=name, exact=True)).to_have_count(0)
    left = api.rows("finance_performance_costs", f"team_id=eq.{run.team_id}&name=like.{run.tag}*&select=id")
    rep.check(not left, "custos por performance encerrados e excluídos do histórico", f"{len(left)} restantes", "limpeza")
    conf = panel.get_by_role("region", name="Conferência do rateio por performance")
    await expect(conf).to_contain_text("Nenhum custo de performance vigente neste mês." if not run.baseline["performance_costs"] else "Custo de origem")
    rep.ok("conferência de Custos por performance volta ao que era antes dos custos de teste")

    # performance ainda usada pelo projeto: a exclusão é permitida, mas a confirmação avisa quantos projetos ficam sem ela
    pid = run.state["project_id"]
    confirm = await open_performance()
    warning = confirm.get_by_role("alert")
    await expect(warning).to_be_visible()
    text = plain(await warning.inner_text())
    rep.check("1 projeto usa esta performance e vai ficar sem performance" in text and run.project_name in text,
              "excluir performance com projeto: a confirmação avisa quantos projetos ficam sem performance e quais", f"aviso: '{text}'", "tela")
    await run.shot("12b_aviso_performance")
    await confirm.get_by_role("button", name="Excluir", exact=True).click()
    await run.toast("Performance excluída")
    rep.check(not api.rows("team_performances", f"id=eq.{run.state['performance_id']}&select=id"), "performance de teste excluída", "a performance continua cadastrada", "limpeza")
    row = api.rows("projects", f"id=eq.{pid}&select=id,performance_id,finance_enabled,status")
    rep.check(len(row) == 1 and row[0]["performance_id"] is None and row[0]["finance_enabled"], "o projeto continua existindo, agora sem performance", str(row), "regra")
    staff = sorted(m["user_id"] for m in api.rows("project_members", f"project_id=eq.{pid}&select=user_id&order=user_id"))
    rep.eq(staff, sorted(run.state["people_ids"]), "os integrantes do projeto não mudam quando a performance é excluída", "regra")
    before = run.actual[pid][run.m0.isoformat()]
    run.verify("performance excluída com projeto")
    after = run.actual[pid][run.m0.isoformat()]
    money = ("gross", "tax", "variable_costs", "direct_expenses", "alloc_fixed", "alloc_operational", "alloc_admin", "team_cost")
    rep.check(all(r2(D(after[k])) == r2(D(before[k])) for k in money), "faturamento, pessoal, custos e rateio geral do projeto não mudam sem a performance",
              str({k: (before[k], after[k]) for k in money if r2(D(after[k])) != r2(D(before[k]))}))
    await run.open_finance("aba=byPerformance", "Por performance")
    lost = page.get_by_role("region", name="Projetos sem performance")
    await expect(lost).to_contain_text(run.project_name)
    rep.ok("Por performance mostra o projeto em 'Projetos sem performance', para alguém escolher outra")
    await run.shot("12c_sem_performance")

    # projeto
    await page.goto(f"{BASE}/app/projects", wait_until="domcontentloaded")
    card = page.locator("div.group").filter(has=page.get_by_role("heading", name=run.project_name, exact=True))
    await card.hover()
    await card.locator("button[aria-haspopup='menu']").click()
    await page.get_by_role("menuitem", name="Excluir").click()
    confirm = page.get_by_role("alertdialog", name="Excluir projeto")
    await expect(confirm).to_contain_text(run.project_name)
    await confirm.get_by_role("button", name="Excluir", exact=True).click()
    await expect(page.get_by_role("heading", name=run.project_name, exact=True)).to_have_count(0)
    left = {t: len(api.rows(t, f"project_id=eq.{pid}&select=project_id")) for t in
            ("finance_revenues", "finance_expenses", "project_boards", "project_members", "finance_project_targets", "finance_project_settings", "finance_demand_attributions")}
    gone = not api.rows("projects", f"id=eq.{pid}&select=id")
    rep.check(gone and not any(left.values()), "projeto excluído com faturamento, custos, integrantes, vínculo e meta", f"projeto apagado={gone}, restos={left}", "limpeza")
    rep.ok("projeto de teste excluído pela tela Projetos")

    # custos gerais: volta exatamente ao cadastro anterior (valor e data da última atualização)
    restore_team_costs(api, run.state)
    now = api.rows("finance_team_costs", f"team_id=eq.{run.team_id}&select=id,cost_type,monthly_amount,valid_from,updated_at,updated_by,created_by&order=id")
    rep.check(now == run.baseline["team_costs"], "custos gerais de volta ao cadastro anterior", "o cadastro de custos gerais ficou diferente do inicial", "limpeza")

    await run.shot("12_removido")


def restore_team_costs(api: Api, state: dict):
    """Custos gerais: regrava as linhas que existiam e apaga as que o teste criou."""
    before = {r["id"]: r for r in state.get("team_costs_before") or []}
    if not state.get("team_id") or "team_costs_before" not in state:
        return
    now = api.rows("finance_team_costs", f"team_id=eq.{state['team_id']}&select=id,cost_type,monthly_amount,valid_from,updated_at,updated_by,created_by&order=id")
    for r in now:
        if r["id"] not in before:
            api.delete("finance_team_costs", f"id=eq.{r['id']}")
        elif r != before[r["id"]]:
            api.upsert("finance_team_costs", {**before[r["id"]], "team_id": state["team_id"]}, "id")


def cleanup(api: Api, state: dict, rep: Report | None = None) -> list[str]:
    """Rede de segurança: remove pelos ids gravados o que a tela não removeu. Devolve o que precisou apagar."""
    did = []
    team = state.get("team_id")
    pid = state.get("project_id")
    if pid and api.rows("projects", f"id=eq.{pid}&select=id"):
        api.rpc("delete_project", {"_project_id": pid}); did.append("projeto")
    for name, cid in (state.get("performance_cost_ids") or {}).items():
        row = api.rows("finance_performance_costs", f"id=eq.{cid}&select=id,valid_to")
        if row:
            if not row[0]["valid_to"]:
                api.rpc("finance_end_performance_cost", {"_cost_id": cid, "_end_from": state["m0"]})
            api.rpc("finance_delete_ended_performance_cost", {"_cost_id": cid}); did.append(f"custo por performance {name}")
    if team and state.get("tag"):
        for c in api.rows("finance_performance_costs", f"team_id=eq.{team}&name=like.{state['tag']}*&select=id,valid_to"):
            if not c["valid_to"]:
                api.rpc("finance_end_performance_cost", {"_cost_id": c["id"], "_end_from": state["m0"]})
            api.rpc("finance_delete_ended_performance_cost", {"_cost_id": c["id"]}); did.append("custo por performance sem id gravado")
        for p in api.rows("projects", f"team_id=eq.{team}&name=like.{state['tag']}*&select=id"):
            api.rpc("delete_project", {"_project_id": p["id"]}); did.append("projeto sem id gravado")
    if "team_costs_before" in state:
        before = api.rows("finance_team_costs", f"team_id=eq.{team}&select=id&order=id")
        restore_team_costs(api, state)
        if [r["id"] for r in before] != [r["id"] for r in state["team_costs_before"]]:
            did.append("custos gerais")
    perf = state.get("performance_id")
    if perf and api.rows("team_performances", f"id=eq.{perf}&select=id"):
        api.delete("team_performances", f"id=eq.{perf}"); did.append("performance")
    if team and state.get("tag"):
        for p in api.rows("team_performances", f"team_id=eq.{team}&name=like.{state['tag']}*&select=id"):
            api.delete("team_performances", f"id=eq.{p['id']}"); did.append("performance sem id gravado")
    return did


def check_restored(run: Run):
    rep = run.rep
    rep.step("13. A equipe voltou ao estado anterior")
    after = run.capture()
    labels = {"panel": "números de todos os projetos (4 meses)", "team_costs": "custos gerais", "performances": "performances",
              "performance_members": "integrantes das performances", "performance_costs": "custos por performance",
              "project_boards": "vínculos de quadros", "project_members": "integrantes dos projetos",
              "attributions": "destino das horas das demandas", "hours": "horas por projeto",
              "revenues": "quantidade de lançamentos de faturamento", "expenses": "quantidade de despesas", "targets": "ajustes de meta"}
    for key, label in labels.items():
        same = json.dumps(after[key], sort_keys=True) == json.dumps(run.baseline[key], sort_keys=True)
        detail = ""
        if not same and key == "panel":
            diffs = [f"{pid[:8]} {c[:7]} {k}: {run.baseline[key][pid][c].get(k)} → {after[key].get(pid, {}).get(c, {}).get(k)}"
                     for pid in run.baseline[key] for c in run.baseline[key][pid] for k in run.baseline[key][pid][c]
                     if after[key].get(pid, {}).get(c, {}).get(k) != run.baseline[key][pid][c].get(k)]
            detail = "; ".join(diffs[:8])
        rep.check(same, f"{label} idênticos aos de antes do teste", detail or "ficou diferente do estado inicial", "limpeza")
    run.verify("depois da limpeza")


# ====================== execução ======================

async def new_context(browser):
    if signed_in_context:
        return await signed_in_context(browser, viewport={"width": 1280, "height": 1800})
    ctx = await browser.new_context(viewport={"width": 1280, "height": 1800})
    saved = json.loads((Path.home() / ".cache/lovable-auth/session.json").read_text())
    page = await ctx.new_page()
    await page.goto(BASE)
    await page.evaluate("([k, v]) => localStorage.setItem(k, v)", [saved["storage_key"], json.dumps(saved["session"])])
    await page.close()
    return ctx


async def flow(run: Run):
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        context = await new_context(browser)

        async def no_email(route):  # o aviso de projeto criado é registrado, nunca enviado de verdade
            run.emails.append(json.loads(route.request.post_data or "{}"))
            await route.fulfill(status=200, content_type="application/json", body='{"success":true}')
        await context.route("**/functions/v1/send-email", no_email)
        page = await context.new_page()
        run.page = page
        page.on("pageerror", lambda e: run.page_errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and run.console_errors.append(m.text))
        await page.goto(BASE, wait_until="domcontentloaded")
        await page.evaluate("id => localStorage.setItem('selectedTeamId', id)", run.team_id)
        try:
            for step in (step_performance, step_people, step_project, step_board, step_revenue, step_direct_cost,
                         step_performance_costs, step_allocation, step_team_costs, step_target, step_status, step_screens, step_month_boundary, step_remove):
                await step(run)
        except Exception:
            print("FALHOU em", page.url)
            try:
                print((await page.locator("body").aria_snapshot())[:6000])
                await page.screenshot(path=str(SHOTS / "failure.png"))
            except Exception as e:  # a página pode ter fechado
                print("(sem captura:", e, ")")
            raise
        finally:
            await browser.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cleanup-only", action="store_true")
    args = ap.parse_args()
    api = Api()
    rep = Report()
    if args.cleanup_only:
        state = json.loads(STATE_FILE.read_text())
        print("removido:", cleanup(api, state) or "nada a remover")
        return 0
    run = Run(api, rep)
    crashed = None
    try:
        run.preflight()
        asyncio.run(flow(run))
    except SystemExit as e:
        crashed = str(e)
        print(crashed)
    except Exception:
        crashed = traceback.format_exc()
        print(crashed)
    finally:
        try:
            if hasattr(run, "team_id"):
                extra = cleanup(api, run.state)
                if extra:
                    (rep.info if crashed else rep.fail)("limpeza pela rede de segurança", ", ".join(extra), *([] if crashed else ["limpeza"]))
                if hasattr(run, "baseline"):
                    check_restored(run)
        except Exception:
            crashed = (crashed or "") + "\nLIMPEZA FALHOU:\n" + traceback.format_exc()
            print(crashed)
        if run.emails:
            rep.step("Avisos")
            rep.info("aviso por e-mail de projeto criado", f"{len(run.emails)} envio(s) interceptado(s), nenhum e-mail saiu")
        if run.page_errors:
            rep.step("Erros de execução nas telas")
            for e in sorted(set(run.page_errors)):
                rep.fail("erro de execução na página", e[:300], "tela")
        rep.write(run.state, crashed)
    print(f"\nRESULTADO: {len(rep.failures)} falha(s), {len(rep.warnings)} aviso(s), {sum(1 for i in rep.items if i['status'] == 'ok')} ok"
          f"{' — ROTEIRO INTERROMPIDO' if crashed else ''}\nrelatório: {OUT / 'report.md'}")
    return 1 if (crashed or rep.failures) else 0


if __name__ == "__main__":
    sys.exit(main())
