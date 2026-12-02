"""Read-only 1.0-12 E2E: authenticated real project RPC -> Sumário -> projects -> performances.
Run lovable auth-session --json --self first, then python3 e2e/executive_summary.py.
Never changes application records. Screenshots and logs stay under /tmp/browser.
"""
import asyncio
import re
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context

OUT = Path('/tmp/browser/executive-summary-e2e')
OUT.mkdir(parents=True, exist_ok=True)

def money(value):
    return Decimal(re.sub(r'[^0-9,-]', '', value.replace('.', '')).replace(',', '.'))

def c(value):
    return Decimal(str(value or 0)).quantize(Decimal('.01'), rounding=ROUND_HALF_UP)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await signed_in_context(browser, viewport={'width': 1206, 'height': 674})
        page = await context.new_page()
        responses = []
        pending = []
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))

        async def capture(response):
            if '/rpc/get_team_projects_finance' in response.url:
                assert response.ok, 'Project totals request failed'
                responses.append(await response.json())

        page.on('response', lambda r: pending.append(asyncio.create_task(capture(r))))
        try:
            await page.goto('http://localhost:8080/app/finance?aba=overview', wait_until='domcontentloaded')
            dre = page.get_by_role('region', name='DRE consolidada', exact=True)
            await expect(dre).to_be_visible(timeout=30000)
            await asyncio.gather(*pending)
            assert responses and responses[0], 'Verification requires signed-in, nonempty real finance data'
            projects = responses[0]
            assert len({p['project_id'] for p in projects}) == len(projects)
            months = [m for p in projects for m in p['months']]
            gross = sum(c(m['gross']) for m in months)
            tax = sum(c(m['tax']) for m in months)
            cost = sum(c(m[k]) for m in months for k in ['team_cost', 'direct_expenses', 'variable_costs', 'alloc_fixed', 'alloc_operational', 'alloc_admin'])
            result = gross - tax - cost
            async def displayed(term):
                return money(await dre.locator('dt').filter(has_text=re.compile('^' + re.escape(term))).locator('..').get_by_role('definition').inner_text())
            assert await displayed('Receita bruta') == gross
            assert await displayed('Receita líquida') == gross - tax
            assert await displayed('Resultado gerencial dos projetos') == result
            await page.screenshot(path=str(OUT / 'desktop.png'))
            print('OK: signed-in Sumário DRE matches real project revenue, deductions, costs and result')
            await page.get_by_role('tabpanel').evaluate('(el) => el.scrollTop = 540')
            await page.screenshot(path=str(OUT / 'desktop-scrolled.png'))

            await page.get_by_role('tab', name='Por projeto', exact=True).click()
            table = page.locator('section').filter(has=page.get_by_role('heading', name='Rentabilidade por projeto', exact=True)).locator('table')
            await expect(table.locator('tfoot')).to_be_visible(timeout=30000)
            cells = await table.locator('tfoot td').all_text_contents()
            assert money(cells[1]) == gross - tax
            assert money(cells[4]) == result
            print('OK: Por projeto total equals Sumário DRE')

            await page.get_by_role('tab', name='Por performance', exact=True).click()
            perf = page.locator('section').filter(has=page.get_by_role('heading', name='Placar por performance', exact=True)).locator('table')
            await expect(perf.locator('tfoot')).to_be_visible(timeout=30000)
            cells = await perf.locator('tfoot td').all_text_contents()
            assert money(cells[1]) == gross
            assert money(cells[2]) == gross - tax
            assert money(cells[3]) == result
            print('OK: performance totals reconcile with projects and Sumário')
            await page.screenshot(path=str(OUT / 'performances.png'))

            await page.get_by_role('tab', name='Sumário', exact=True).click()
            await page.set_viewport_size({'width': 390, 'height': 844})
            await expect(dre).to_be_visible()
            await page.screenshot(path=str(OUT / 'mobile.png'))
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Horizontal page overflow'
            bounds = await dre.bounding_box()
            assert bounds and bounds['width'] <= 390
            assert not errors, errors
            print('OK: mobile DRE fits viewport; no page errors')
        except Exception:
            print(await page.locator('body').aria_snapshot())
            await page.screenshot(path=str(OUT / 'failure.png'))
            raise
        finally:
            await browser.close()

asyncio.run(main())