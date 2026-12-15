import asyncio, re
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
S=Path(__file__).parent/"screenshots"; S.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=20_000)
PID="e2e0f1a0-0000-4000-8000-0000000e2e05"
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(headless=True); c=await signed_in_context(b, viewport={"width":1280,"height":1800}); pg=await c.new_page()
    pg.on("pageerror",lambda e:print("PAGEERROR:",e))
    try:
      await pg.goto(f"http://localhost:8080/app/projects/{PID}/finance",wait_until="domcontentloaded")
      team=pg.get_by_role("region",name="Integrantes do projeto")
      await expect(team).to_be_visible()
      await team.scroll_into_view_if_needed()
      await expect(pg.get_by_text("Projeto encerrado: retire do projeto")).to_be_visible(); print("1 ok: aviso de projeto encerrado")
      btns=team.get_by_role("button",name="Remover do projeto")
      await expect(btns).to_have_count(2); print("2 ok: botão em cada integrante")
      row=team.get_by_role("listitem").filter(has_text="Ana Ribeiro")
      await row.get_by_role("button",name="Remover do projeto").click()
      dlg=pg.get_by_role("dialog")
      await expect(dlg.get_by_role("heading",name="Remover Ana Ribeiro do projeto")).to_be_visible()
      d=await dlg.get_by_label("Data de saída").input_value(); print("3 ok: data sugerida", d)
      await dlg.get_by_label("Data de saída").fill("2027-01-10")
      await expect(dlg.get_by_text("A data de saída não pode ser futura.")).to_be_visible()
      await expect(dlg.get_by_role("button",name="Remover do projeto")).to_be_disabled(); print("4 ok: data futura recusada")
      await dlg.get_by_label("Data de saída").fill(d)
      await dlg.get_by_label("Motivo (opcional)").fill("Teste E2E")
      await dlg.screenshot(path=str(S/"dialog.png"))
      await dlg.get_by_role("button",name="Remover do projeto").click()
      await expect(pg.get_by_role("dialog")).to_have_count(0)
      await expect(pg.locator("[data-sonner-toast]").filter(has_text="Ana Ribeiro saiu do projeto")).to_be_visible(); print("5 ok: removida")
      await expect(team.get_by_role("listitem").filter(has_text="Ana Ribeiro")).to_have_count(0); print("6 ok: fora do mês atual")
      await expect(team.get_by_role("button",name="Remover do projeto")).to_have_count(1)
      await team.screenshot(path=str(S/"after.png"))
      # mês da saída: ainda conta, com selo
      await pg.get_by_label("Mês",exact=True).fill(d[:7]) if await pg.get_by_label("Mês",exact=True).evaluate("e=>e.tagName")=="INPUT" else None
      # pessoas do financeiro sem externos (LIMA não tem externos; só confere que a tela abre)
      await pg.goto("http://localhost:8080/app/finance?aba=people",wait_until="domcontentloaded")
      await expect(pg.get_by_text("Horas apontadas").first).to_be_visible(); print("7 ok: Pessoas abre")
    except Exception:
      print(pg.url); print((await pg.locator("body").aria_snapshot())[:6000]); await pg.screenshot(path=str(S/"failure.png")); raise
    await b.close()
asyncio.run(main())
