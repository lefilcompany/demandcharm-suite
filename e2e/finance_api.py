"""Acesso do teste financeiro ao backend, sempre com a sessão de quem roda (as mesmas permissões das telas)."""
from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

import requests

from finance_oracle import D, Snapshot, r2

ROOT = Path(__file__).resolve().parent.parent
SESSION_FILE = Path.home() / ".cache/lovable-auth/session.json"


def _env() -> dict:
    env = {}
    for line in (ROOT / ".env").read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"')
    return env


class ApiError(RuntimeError):
    pass


class Api:
    def __init__(self):
        env = _env()
        saved = json.loads(SESSION_FILE.read_text())
        session = saved.get("session", saved)
        self.url = env["VITE_SUPABASE_URL"]
        self.user_id = (session.get("user") or {}).get("id") or saved.get("user_id")
        self._h = {"apikey": env["VITE_SUPABASE_PUBLISHABLE_KEY"], "Authorization": f"Bearer {session['access_token']}",
                   "Content-Type": "application/json"}
        self._http = requests.Session()  # uma conexão só: o roteiro faz centenas de leituras

    def rows(self, table: str, query: str, page: int = 1000) -> list:
        """Lê todas as linhas (pagina até acabar; a ordem precisa terminar numa chave única)."""
        out, offset = [], 0
        while True:
            r = self._http.get(f"{self.url}/rest/v1/{table}?{query}&limit={page}&offset={offset}", headers=self._h, timeout=60)
            if not r.ok:
                raise ApiError(f"{table}: {r.status_code} {r.text[:300]}")
            chunk = r.json()
            out += chunk
            if len(chunk) < page:
                return out
            offset += len(chunk)

    def rpc(self, fn: str, body: dict):
        r = self._http.post(f"{self.url}/rest/v1/rpc/{fn}", headers=self._h, json=body, timeout=120)
        if not r.ok:
            raise ApiError(f"{fn}: {r.status_code} {r.text[:300]}")
        return r.json() if r.content else None

    def rpc_status(self, fn: str, body: dict):
        r = self._http.post(f"{self.url}/rest/v1/rpc/{fn}", headers=self._h, json=body, timeout=120)
        return r.status_code, (r.text[:300] if not r.ok else (r.json() if r.content else None))

    def delete(self, table: str, query: str) -> list:
        r = self._http.delete(f"{self.url}/rest/v1/{table}?{query}", headers={**self._h, "Prefer": "return=representation"}, timeout=60)
        if not r.ok:
            raise ApiError(f"delete {table}: {r.status_code} {r.text[:300]}")
        return r.json() if r.content else []

    def upsert(self, table: str, row: dict, on_conflict: str) -> list:
        r = self._http.post(f"{self.url}/rest/v1/{table}?on_conflict={on_conflict}",
                          headers={**self._h, "Prefer": "resolution=merge-duplicates,return=representation"}, json=row, timeout=60)
        if not r.ok:
            raise ApiError(f"upsert {table}: {r.status_code} {r.text[:300]}")
        return r.json() if r.content else []


def load_snapshot(api: Api, team_id: str) -> Snapshot:
    t = f"team_id=eq.{team_id}"
    s = Snapshot(team_id=team_id)
    s.projects = api.rows("projects", f"{t}&select=id,name,finance_enabled,is_pro_bono,created_at,validity_start,performance_id,status,finance_preset_id,contract_type_id&order=id")
    ids = ",".join(p["id"] for p in s.projects)
    s.status_history = api.rows("project_status_history", f"project_id=in.({ids})&select=id,project_id,status,effective_at,changed_at&order=id") if ids else []
    s.revenues = api.rows("finance_revenues", f"{t}&select=id,project_id,board_id,competence,gross_amount,contract_start,contract_id,status&order=id")
    s.expenses = api.rows("finance_expenses", f"{t}&select=id,project_id,board_id,competence,amount,allocation_method,direct_category,description&order=id")
    s.team_costs = api.rows("finance_team_costs", f"{t}&select=id,cost_type,monthly_amount,valid_from,updated_at&order=id")
    s.team_defaults = api.rows("finance_team_defaults", f"{t}&select=id,valid_from,tax_rate,variable_rate,margin_target,allocation_pct,max_discount&order=id")
    s.finance_settings = api.rows("finance_settings", f"{t}&select=*&order=id")
    s.project_settings = api.rows("finance_project_settings", f"{t}&select=id,project_id,valid_from,variable_rate,margin_target&order=id")
    s.project_targets = api.rows("finance_project_targets", f"{t}&select=id,project_id,margin_target,valid_from&order=id")
    s.contract_type_targets = api.rows("finance_contract_type_targets", "select=id,contract_type_id,margin_target,valid_from&order=id")
    s.project_members = api.rows("project_members", f"{t}&select=project_id,user_id,is_exclusive,exclusive_from&order=project_id,user_id")
    s.member_exits = api.rows("project_member_exits", f"{t}&select=project_id,user_id,left_on,was_exclusive,exclusive_from&order=project_id,user_id")
    s.team_members = api.rows("team_members", f"{t}&select=id,user_id,role,member_kind&order=id")
    s.member_profiles = api.rows("finance_member_profiles", f"{t}&select=id,user_id,kind,valid_from,valid_to&order=id")
    s.rate_versions = api.rows("finance_member_rate_versions", f"{t}&select=id,user_id,valid_from,monthly_cost,productive_hours&order=id")
    s.employee_costs = api.rows("finance_employee_costs", f"{t}&select=id,user_id,competence,monthly_cost,productive_hours&order=id")
    s.periods = api.rows("finance_periods", f"{t}&select=id,competence,status&order=id")
    s.performance_costs = api.rows("finance_performance_costs",
        f"{t}&select=id,name,valid_to,versions:finance_performance_cost_versions(id,monthly_amount,valid_from,recurring,targets:finance_performance_cost_targets(performance_id))&order=id")
    s.performances = api.rows("team_performances", f"{t}&select=id,name&order=id")
    s.project_boards = api.rows("project_boards", f"{t}&select=project_id,board_id,valid_from,valid_to&order=project_id,board_id")
    s.boards = api.rows("boards", f"{t}&select=id,name&order=id")
    return s


# Campos de cada projeto × mês conferidos contra o oráculo: (campo, é dinheiro)
MONEY_FIELDS = ["gross", "tax", "variable_costs", "direct_expenses", "alloc_fixed", "alloc_operational", "alloc_admin",
                "alloc_performance", "team_cost", "team_cost_dedicated", "team_cost_shared", "hours"]
RATE_FIELDS = ["tax_rate", "variable_rate", "margin_target"]
EXACT_FIELDS = ["alloc_status", "people_allocated", "people_without_cost", "revenue_entries", "direct_entries", "is_pro_bono", "active_in_month", "active_days"]


def diff_month(expected: dict, actual: dict) -> list[str]:
    """Diferenças entre a linha esperada (oráculo) e a devolvida pelo painel."""
    out = []
    for k in MONEY_FIELDS:
        a, e = r2(D(actual.get(k))), r2(D(expected[k]))
        alts = [r2(x) for x in expected.get("alloc_alternatives", {}).get(k, [])]
        if a != e and a not in alts:
            out.append(f"{k}: painel {a} × esperado {e}{' ou ' + ', '.join(map(str, alts)) if alts else ''}")
    for k in RATE_FIELDS:
        if abs(D(actual.get(k)) - D(expected[k])) > Decimal("1e-9"):
            out.append(f"{k}: painel {actual.get(k)} × esperado {expected[k]}")
    for k in EXACT_FIELDS:
        if actual.get(k) != expected[k]:
            out.append(f"{k}: painel {actual.get(k)!r} × esperado {expected[k]!r}")
    if sorted(actual.get("board_ids") or []) != expected["board_ids"]:
        out.append(f"board_ids: painel {sorted(actual.get('board_ids') or [])} × esperado {expected['board_ids']}")
    return out
