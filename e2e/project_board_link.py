"""E2E: vincular quadro a projeto e enviar horas pendentes (LIMA TESTES). Limpeza dos dados é feita por SQL depois."""
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
S=Path("/tmp/browser/board-link"); S.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=20_000)
PID="681138b5-d558-47b5-ac79-a04e2995c24b"  # projeto-teste-homolog
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(headless=True); c=await signed_in_context(b, viewport={"width":1280,"height":1800}); pg=await c.new_page()
    pg.on("pageerror",lambda e:print("PAGEERROR:",e))
    try:
      await pg.goto(f"http://localhost:8080/app/projects/{PID}",wait_until="domcontentloaded")
      await pg.get_by_role("button",name="Quadros",exact=True).click()
      dlg=pg.get_by_role("dialog",name="Quadros do projeto")
      await expect(dlg.get_by_role("heading",name="Quadros do projeto")).to_be_visible()
      await expect(dlg.get_by_text("Nenhum quadro vinculado.")).to_be_visible(); print("1 ok: janela abre sem quadros")
      await dlg.get_by_role("combobox",name="Quadro",exact=True).click()
      await pg.get_by_role("option",name="Testes",exact=True).click()
      await dlg.get_by_role("button",name="Horas contam desde").click()
      await pg.get_by_role("button",name="ago",exact=True).click()
      await dlg.screenshot(path=str(S/"dialog-before.png"))
      await dlg.get_by_role("button",name="Vincular",exact=True).click()
      await expect(pg.locator("[data-sonner-toast]").filter(has_text="Quadro vinculado")).to_be_visible()
      linked=dlg.get_by_role("region",name="Quadros vinculados")
      await expect(linked.get_by_text("Testes",exact=True)).to_be_visible()
      await expect(linked.get_by_text("Também em projeto-teste-financeiro")).to_be_visible(); print("2 ok: vinculado, aviso de outro projeto")
      await dlg.screenshot(path=str(S/"dialog-after.png"))
      # financeiro do projeto, agosto: horas aguardando destino
      await pg.goto(f"http://localhost:8080/app/projects/{PID}/finance",wait_until="domcontentloaded")
      await expect(pg.get_by_role("button",name="Quadros (1)")).to_be_visible(); print("3 ok: botão Quadros (1) em Horas e custos")
      await pg.get_by_role("button",name="Mês",exact=True).click()
      await pg.get_by_role("button",name="ago",exact=True).click()
      pend=pg.get_by_role("region",name="Horas aguardando destino")
      await expect(pend).to_be_visible()
      await expect(pend.get_by_text("Quadro em mais de um projeto")).to_be_visible()
      await pend.screenshot(path=str(S/"pending.png")); print("4 ok: horas pendentes listadas")
      await expect(pend.get_by_text("E2E-FIN horas pendentes")).to_be_visible()
      await pend.get_by_role("button",name="projeto-teste-homolog",exact=True).click()
      await expect(pg.locator("[data-sonner-toast]").filter(has_text="enviadas para projeto-teste-homolog")).to_be_visible()
      await expect(pg.get_by_role("region",name="Horas aguardando destino")).to_have_count(0)
      summ=pg.get_by_role("region",name="Resumo de horas e custos")
      await expect(summ.get_by_text("2h", exact=False).first).to_be_visible(); print("5 ok: horas reais entraram no projeto")
      await summ.screenshot(path=str(S/"summary.png"))
    except Exception:
      print(pg.url); print((await pg.locator("body").aria_snapshot())[:5000]); await pg.screenshot(path=str(S/"failure.png")); raise
    await b.close()
asyncio.run(main())
