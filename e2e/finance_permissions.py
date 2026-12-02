"""Finance permission matrix (1.0-14). Runs as ONE signed-in test user whose access
profile is switched between runs; checks the backend directly (Data API / RPC / Edge),
never only the UI. Usage: python3 e2e/finance_permissions.py <profile_key> <team_id>
profile_key in: none, finance_reader, finance_analyst, project_manager, finance_manager."""
import json, os, sys, requests
from pathlib import Path

PROFILE, TEAM = sys.argv[1], sys.argv[2]
env = dict(l.split("=", 1) for l in Path(".env").read_text().splitlines() if "=" in l)
URL = env["VITE_SUPABASE_URL"].strip('"'); KEY = env["VITE_SUPABASE_PUBLISHABLE_KEY"].strip('"')
sess = json.loads(Path.home().joinpath(".cache/lovable-auth/session.json").read_text())
tok = sess.get("access_token") or sess.get("session", {}).get("access_token")
H = {"apikey": KEY, "Authorization": f"Bearer {tok}", "Content-Type": "application/json"}

# Matrix (mirrors src/lib/finance/permissionMatrix.ts)
M = {
  "view_team":      {"finance_reader", "finance_analyst", "finance_manager"},
  "cost_details":   {"finance_analyst", "finance_manager"},
  "employee_costs": {"finance_manager"},
  "write":          {"finance_manager"},
}
def allowed(cap): return PROFILE in M[cap]

fails = []
def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + (f" — {detail}" if detail and not ok else ""))
    if not ok: fails.append(name)

def rows(table, q="select=*&limit=5"):
    r = requests.get(f"{URL}/rest/v1/{table}?team_id=eq.{TEAM}&{q}", headers=H)
    return r.status_code, (r.json() if r.ok else [])
def rpc(fn, body):
    r = requests.post(f"{URL}/rest/v1/rpc/{fn}", headers=H, json=body)
    return r.status_code, (r.json() if r.content else None)

# 1. Individual pay/cost tables: only finance manager reads rows
for t in ["finance_member_rate_versions", "finance_member_rates", "finance_employee_costs"]:
    s, d = rows(t)
    check(f"read {t}", (len(d) > 0) == allowed("employee_costs"), f"status {s}, {len(d)} rows")
# 2. Team-level finance data
for t in ["finance_team_costs", "finance_revenues"]:
    s, d = rows(t)
    check(f"read {t}", (len(d) > 0) == allowed("view_team"), f"status {s}, {len(d)} rows")
# 3. Writes: only manager (row tagged and removed)
r = requests.post(f"{URL}/rest/v1/finance_team_costs", headers={**H, "Prefer": "return=representation"},
    json={"team_id": TEAM, "cost_type": "fixa", "monthly_amount": 1, "valid_from": "2099-01-01"})
check("insert finance_team_costs", r.ok == allowed("write"), f"status {r.status_code}")
if r.ok:
    requests.delete(f"{URL}/rest/v1/finance_team_costs?team_id=eq.{TEAM}&valid_from=eq.2099-01-01", headers=H)
r = requests.post(f"{URL}/rest/v1/finance_member_rate_versions", headers=H,
    json={"team_id": TEAM, "user_id": sess.get("user_id"), "valid_from": "2099-01-01", "input_mode": "monthly", "salary": 1})
if not allowed("write"):
    check("insert finance_member_rate_versions denied", not r.ok, f"status {r.status_code}")
else:
    requests.delete(f"{URL}/rest/v1/finance_member_rate_versions?team_id=eq.{TEAM}&valid_from=eq.2099-01-01", headers=H)
# 4. RPCs returning per-person values
s, d = rpc("get_finance_people", {"_team_id": TEAM, "_from": "2026-01-01", "_to": "2026-12-01"})
d = d if isinstance(d, list) else []
named = [x for x in d if x.get("user_id") or x.get("monthly_cost") is not None]
check("get_finance_people per-person rows", (len(named) > 0) == allowed("employee_costs"), f"{len(named)} named rows")
if not allowed("cost_details"):
    check("get_finance_people no cost aggregates", all(x.get("cost") in (None, 0) for x in d), f"{len(d)} rows")
s, d = rpc("get_shared_staff_reconciliation", {"_team_id": TEAM, "_from": "2026-01-01", "_to": "2026-03-01"})
check("get_shared_staff_reconciliation", (s == 200) == allowed("employee_costs"), f"status {s}")
s, d = rpc("finance_team_hourly_cost", {"_team_id": TEAM, "_month": "2026-06-01"})
if s == 200 and not allowed("employee_costs"):
    check("hourly cost never reveals a single person", d.get("people", 0) >= 2 or d.get("hourly_cost") is None, json.dumps(d))
if not allowed("view_team"):
    check("finance_team_hourly_cost denied", s != 200 or d.get("hourly_cost") is None, f"status {s}")
# 5. Overview / project numbers
s, d = rpc("get_finance_overview", {"_team_id": TEAM, "_from": "2026-01-01", "_to": "2026-12-01"})
has = s == 200 and bool(d) and (d if isinstance(d, list) else d.get("boards") or d.get("rows") or d.get("projects") or [])
check("get_finance_overview", bool(has) == allowed("view_team"), f"status {s}")
# 6. Closing / adjustments: never for non-managers (manager not exercised: would close a real month)
if not allowed("write"):
    s, _ = rpc("finance_close_period", {"_team_id": TEAM, "_competence": "2026-11-01"})
    check("finance_close_period denied", s != 200 and s != 204, f"status {s}")
# 7. Export of scenarios: needs finance.export
ids = [x["id"] for x in rows("finance_scenarios", "select=id&limit=1")[1]]
if ids:
    s, _ = rpc("export_finance_scenarios", {"_team_id": TEAM, "_ids": ids})
    check("export_finance_scenarios", (s == 200) == allowed("cost_details"), f"status {s}")
# 8. External finance API without / with a bogus key
for k in [None, "sk_fin_invalid"]:
    r = requests.get(f"{URL}/functions/v1/finance-api-v1", headers={"apikey": KEY, **({"x-api-key": k} if k else {})})
    check(f"finance-api-v1 key={bool(k)} rejected", r.status_code in (401, 403), f"status {r.status_code}")

print(f"\n{PROFILE}: {len(fails)} falha(s)")
sys.exit(1 if fails else 0)
