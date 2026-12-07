# E2E: importação de arquivo na criação de projeto (LIMA TESTES). A leitura por IA é simulada; o resto do fluxo é real. Apague os projetos "E2E Importação Documento*" e a versão de custo criada depois.
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
S=Path("/tmp/browser/imp/screenshots"); S.mkdir(parents=True, exist_ok=True)
expect.set_options(timeout=20_000)
NAME="E2E Importação Documento 5"
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(headless=True); c=await signed_in_context(b, viewport={"width":1280,"height":1800}); pg=await c.new_page()
    pg.on("pageerror",lambda e:print("PAGEERROR:",e))
    import json
    sent={}
    async def stub(route):
      sent['body']=route.request.post_data_json
      await route.fulfill(status=200,content_type="application/json",headers={"Access-Control-Allow-Origin":"*"},body=json.dumps({"extracted":{
        "contract":{"total":"R$ 120.000,00","start":"01/03/2027","duration":12,"unit":"months","description":"Contrato E2E Importação","installments":[]},
        "costs":[{"description":"Licença de software E2E","amount":"R$ 1.500,00","competence":"03/2027","category":"tecnologia","supplier":""},
                 {"description":"Freelancer de design E2E","amount":"R$ 3.200,00","competence":"04/2027","category":"terceiros","supplier":""}],
        "people":[{"name":"Ana Ribeiro","salary":6500,"charges":2100,"benefits":900,"productive_hours":160,"valid_from":"2027-03-01"}],
        "params":{"tax_rate":"14%","variable_rate":"2%","margin_target":"35%"}},
        "members":[{"id":"c07f9e65-d8f2-4813-8300-315396a92190","full_name":"Ana Ribeiro"},{"id":"746fc005-2a8a-4d42-bb8d-535aaf24ab26","full_name":"Bruno Carvalho"}]}))
    await pg.route("**/functions/v1/extract-project-finance-from-document", lambda r: stub(r) if r.request.method=="POST" else r.continue_())
    async def onresp(r):
      if "finance_import_project_data" in r.url: print("RPC", r.status, (await r.text())[:600])
    pg.on("response", lambda r: asyncio.ensure_future(onresp(r)))
    try:
      await pg.goto("http://localhost:8080/app/projects",wait_until="domcontentloaded")
      await pg.get_by_role("button",name="Novo projeto").first.click()
      dlg=pg.get_by_role("dialog")
      await expect(dlg.get_by_text("Importar de arquivo")).to_be_visible(); print("1 ok: dialog com importação")
      await dlg.get_by_label("Nome").fill(NAME)
      async with pg.expect_file_chooser() as fc:
        await dlg.get_by_role("button",name="Escolher").click()
      await (await fc.value).set_files(str(Path(__file__).parent/"fixtures"/"import_projeto.csv"))
      await expect(dlg.get_by_text("Revisar importação")).to_be_visible(timeout=90_000); print("2 ok: arquivo analisado; enviado ao leitor:", "text" in sent["body"] and "Contrato E2E" in sent["body"]["text"], sent["body"]["file_name"])
      await expect(dlg.get_by_label("Valor total")).not_to_have_value("")
      print("   contrato:", await dlg.get_by_label("Valor total").input_value(), await dlg.get_by_label("Início").input_value(), await dlg.get_by_label("Duração").input_value())
      descs=dlg.get_by_label("Descrição",exact=True); await expect(descs).to_have_count(2)
      for i in range(2): print("   custo:", await descs.nth(i).input_value(), await dlg.get_by_label("Valor",exact=True).nth(i).input_value(), await dlg.get_by_label("Competência").nth(i).input_value())
      await expect(dlg.get_by_label("Pessoa Ana Ribeiro")).to_contain_text("Ana Ribeiro"); print("3 ok: pessoa reconhecida")
      await expect(dlg.get_by_label("Fornecedor").nth(1)).to_have_attribute("placeholder","Fornecedor *")
      await dlg.get_by_label("Fornecedor").nth(1).fill("Estúdio Traço"); print("3b ok: fornecedor exigido e preenchido")
      await pg.screenshot(path=str(S/"review.png"))
      await dlg.get_by_label("Performance").click(); await pg.get_by_role("option",name="Plataformas").click()
      await dlg.locator("ul label").filter(has_text="Ana Ribeiro").click()
      btn=dlg.get_by_role("button",name="Criar e confirmar importação"); await expect(btn).to_be_enabled(); await btn.click()
      await expect(pg.get_by_role("dialog")).to_have_count(0)
      await expect(pg.get_by_text(NAME).first).to_be_visible(); print("4 ok: projeto criado"); await expect(pg.locator("[data-sonner-toast]").first).to_be_visible(); print("TOASTS:", await pg.locator("[data-sonner-toast]").all_inner_texts())
      await pg.screenshot(path=str(S/"after.png"))
    except Exception:
      print(await pg.locator("body").aria_snapshot()); await pg.screenshot(path=str(S/"failure.png")); raise
    await b.close()
asyncio.run(main())
