"""E2E do pró-bono sem faturamento (LIMA TESTES).

Pré-requisito: usuário temporário com perfil Gestor financeiro, membro da performance
Comunidade, e um quadro exclusivo informado em E2E_PRO_BONO_BOARD_NAME.
O teste grava o projeto criado em /tmp/browser/pro-bono-e2e/state.json para limpeza pelo ID.
"""
import asyncio
import json
import os
import re
import time
from pathlib import Path
import requests
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context

BASE = "http://localhost:8080"
OUT = Path("/tmp/browser/pro-bono-e2e")
OUT.mkdir(parents=True, exist_ok=True)
TAG = f"E2E-FIN-PROBONO-{int(time.time())}"
BOARD = os.environ.get("E2E_PRO_BONO_BOARD_NAME", "E2E-FIN-PROBONO-QUADRO")
expect.set_options(timeout=25_000)
plain = lambda s: " ".join(s.replace("\xa0", " ").split())


def create_person_cost(state):
    """Prépara o custo com a própria sessão do usuário temporário (auth.uid correto nos triggers)."""
    saved = json.loads(Path.home().joinpath(".cache/lovable-auth/session.json").read_text())
    session = saved["session"]
    env = {}
    for line in Path(".env").read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            env[k] = v.strip().strip('"')
    headers = {"apikey": env["VITE_SUPABASE_PUBLISHABLE_KEY"], "Authorization": f"Bearer {session['access_token']}", "Content-Type": "application/json", "Prefer": "return=representation"}
    row = {"team_id": "64e5ff4e-a070-4b8d-8694-fd583c7a378b", "user_id": session["user"]["id"], "valid_from": time.strftime("%Y-%m-01"), "input_mode": "monthly", "salary": 1000, "charges": 0, "benefits": 0, "hourly_rate": 0, "productive_hours": 160, "employment_kind": "pj", "created_by": session["user"]["id"], "notes": TAG}
    response = requests.post(f"{env['VITE_SUPABASE_URL']}/rest/v1/finance_member_rate_versions", headers=headers, json=row, timeout=30)
    assert response.status_code in (200, 201), f"custo temporário: {response.status_code} {response.text[:300]}"
    state["rate_version_id"] = response.json()[0]["id"]


async def dismiss_tour(page):
    tour = page.locator("div.fixed.inset-0.z-\\[100\\]")
    if await tour.count():
        await page.mouse.click(6, 6)
        await expect(tour).to_have_count(0)


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await signed_in_context(browser)
        page = await context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        state = {"tag": TAG, "board_name": BOARD}
        (OUT / "state.json").write_text(json.dumps(state))
        try:
            create_person_cost(state)
            (OUT / "state.json").write_text(json.dumps(state))
            print("1 ok: custo de pessoal criado com a sessão do usuário temporário")

            # Projeto comercial com uma pessoa da performance Comunidade.
            await page.goto(f"{BASE}/app/projects", wait_until="domcontentloaded")
            await page.get_by_role("button", name="Novo projeto").first.click()
            dialog = page.get_by_role("dialog")
            await dialog.locator("#folder-name").fill(TAG)
            await dialog.get_by_role("combobox", name="Performance").click()
            await page.get_by_role("option", name="Comunidade", exact=True).click()
            member = dialog.locator("label").filter(has_text="Usuário").last
            await member.get_by_role("checkbox").click()
            create = dialog.get_by_role("button", name="Criar", exact=True)
            await expect(create).to_be_enabled()
            await create.click()
            await expect(dialog).to_have_count(0)
            await dismiss_tour(page)
            await page.get_by_text(TAG, exact=True).first.click()
            await page.wait_for_url(re.compile(r"/app/projects/[0-9a-f-]+$"))
            project_id = page.url.rsplit("/", 1)[-1]
            state["project_id"] = project_id
            (OUT / "state.json").write_text(json.dumps(state))
            print("2 ok: projeto criado", project_id)

            await page.goto(f"{BASE}/app/projects/{project_id}/finance", wait_until="domcontentloaded")
            await expect(page.get_by_role("heading", name=re.compile(f"Gestão financeira · {TAG}"))).to_be_visible()
            await dismiss_tour(page)
            await page.get_by_role("button", name=re.compile(r"^Quadros")).click()
            boards = page.get_by_role("dialog", name="Quadros do projeto")
            await boards.get_by_role("combobox", name="Quadro", exact=True).click()
            await page.get_by_role("option", name=BOARD, exact=True).click()
            await boards.get_by_role("button", name="Vincular", exact=True).click()
            await expect(page.locator("[data-sonner-toast]").filter(has_text="Quadro vinculado")).to_be_visible()
            await page.keyboard.press("Escape")

            # Contrato simbólico de R$ 2 e custo direto de R$ 50, ainda comerciais.
            await page.get_by_role("button", name=re.compile(r"^Faturamento")).click()
            await page.get_by_role("radio", name="Contrato mensal (fee)", exact=True).click()
            await page.get_by_label("Faturamento bruto mensal", exact=True).fill("200")
            await page.get_by_label("Duração", exact=True).fill("1")
            await page.get_by_role("button", name="Lançar contrato", exact=True).click()
            await expect(page.get_by_text(re.compile("Previsto no contrato"))).to_be_visible()
            await page.get_by_role("button", name=re.compile(r"^Custos diretos")).click()
            await page.get_by_role("button", name="Novo custo", exact=True).click()
            cost = page.get_by_role("dialog")
            await cost.locator("#dc-cat").click()
            await page.get_by_role("option", name="Outros", exact=True).click()
            await cost.locator("#dc-desc").fill(f"{TAG} custo direto")
            await cost.locator("#dc-amount").fill("5000")
            await cost.get_by_role("button", name="Salvar custo", exact=True).click()
            await expect(page.get_by_text(f"{TAG} custo direto", exact=True)).to_be_visible()

            result = page.get_by_role("region", name="Resultado do projeto")
            gross_row = lambda: result.locator("dl > div").filter(has_text="Receita bruta").first
            await expect(result).to_contain_text(re.compile(r"R\$\s*2,00"))
            await expect(result).to_contain_text(re.compile(r"R\$\s*1\.000,00"))
            await expect(result).to_contain_text(re.compile(r"R\$\s*50,00"))
            print("3 ok: comercial tem receita 2, pessoal 1000 e direto 50")
            await page.screenshot(path=str(OUT / "commercial.png"))

            # Pró-bono: mesma pessoa e mesmo direto; receita, imposto e variável somem.
            await page.get_by_role("button", name="Marcar pró-bono", exact=True).click()
            pb = page.get_by_role("dialog")
            await pb.get_by_role("button", name="Marcar pró-bono", exact=True).click()
            await expect(page.get_by_role("heading", name="Investimento e custos do projeto")).to_be_visible()
            for label in ["Faturamento", "Previsto × Realizado", "Meta"]:
                assert await page.get_by_role("button", name=re.compile(rf"^{re.escape(label)}")).count() == 0
            await expect(result).to_contain_text(re.compile(r"R\$\s*1\.000,00"))
            await expect(result).to_contain_text(re.compile(r"R\$\s*50,00"))
            await expect(gross_row()).to_contain_text(re.compile(r"R\$\s*0,00"))
            pro_text = plain(await result.inner_text())
            assert "-R$ 1.050,00" in pro_text, pro_text
            assert "R$ 2,00" not in pro_text, pro_text
            expenses = page.locator("div.rounded-lg.border.p-3.text-sm").filter(has_text="Despesas do mês")
            expense_text = plain(await expenses.inner_text())
            assert "Rateio de custos fixos R$ 0,00" in expense_text, expense_text
            assert "Rateio de custos operacionais R$ 0,00" in expense_text, expense_text
            assert "Rateio de custos administrativos R$ 0,00" in expense_text, expense_text
            assert "Total de despesas do projeto R$ 1.050,00" in expense_text, expense_text
            await page.screenshot(path=str(OUT / "pro-bono.png"))
            print("4 ok: pró-bono zera receita e mantém investimento de 1050")

            # Volta a ser comercial: o contrato preservado volta a contar.
            await page.get_by_role("button", name="Pró-bono", exact=True).click()
            pb = page.get_by_role("dialog")
            await pb.get_by_role("button", name="Tirar pró-bono", exact=True).click()
            await expect(page.get_by_role("button", name=re.compile(r"^Faturamento"))).to_be_visible()
            await expect(gross_row()).to_contain_text(re.compile(r"R\$\s*2,00"))
            await page.screenshot(path=str(OUT / "commercial-restored.png"))
            assert not errors, errors
            print("5 ok: ao desmarcar, os R$ 2 preservados voltam a contar; sem erros de runtime")
        except Exception:
            print("URL:", page.url)
            print((await page.locator("body").aria_snapshot())[:7000])
            await page.screenshot(path=str(OUT / "failure.png"))
            raise
        await browser.close()


asyncio.run(main())
