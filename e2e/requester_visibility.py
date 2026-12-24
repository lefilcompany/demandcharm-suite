import asyncio, argparse
from pathlib import Path
from playwright.async_api import async_playwright, expect
from lovable_playwright_defaults import signed_in_context
parser=argparse.ArgumentParser(description='Regression check with a temporary board: current user is requester, one own demand and one other demand; fixture also has comments, attachments, requests and search entries.')
parser.add_argument('--board',required=True)
parser.add_argument('--own',required=True)
parser.add_argument('--other',required=True)
parser.add_argument('--project')
parser.add_argument('--own-title',required=True)
parser.add_argument('--other-title',required=True)
args=parser.parse_args()
B,OWN,OTHER=args.board,args.own,args.other
expect.set_options(timeout=15000)
async def main():
 async with async_playwright() as p:
  browser=await p.chromium.launch(headless=True)
  c=await signed_in_context(browser,viewport={'width':1280,'height':1800})
  page=await c.new_page()
  page.on('pageerror',lambda e: print('PAGEERROR:',e))
  page.on('console',lambda m: m.type=='error' and print('CONSOLE ERROR:',m.text))
  try:
   await page.goto('http://localhost:8080/app/demands',wait_until='domcontentloaded')
   await page.evaluate('(b)=>localStorage.setItem("selectedBoardId",b)',B)
   await page.reload(wait_until='domcontentloaded')
   await expect(page.get_by_text(args.own_title,exact=True)).to_be_visible()
   await expect(page.get_by_text(args.other_title,exact=True)).to_have_count(0)
   print('check 1 ok: lista mostra somente a própria demanda')
   result=await page.evaluate('''async ({b,own,other})=>{
     const {supabase:s}=await import('/src/integrations/supabase/client.ts');
     const rows=await s.from('demands').select('id').eq('board_id',b);
     const hidden=await s.from('demands').select('id,title').eq('id',other);
     const cached=await s.functions.invoke('demands-read',{body:{boardId:b}});
     const cachedAgain=await s.functions.invoke('demands-read',{body:{boardId:b}});
     const facts=await s.rpc('board_demand_facts',{p_board_id:b});
     return {rows,hidden,cached,cachedAgain,facts};
   }''',{'b':B,'own':OWN,'other':OTHER})
   assert result['rows']['error'] is None,result['rows']['error']
   assert [r['id'] for r in result['rows']['data']]==[OWN],result['rows']['data']
   assert result['hidden']['data']==[],result['hidden']
   print('check 2 ok: consulta direta bloqueia a demanda alheia')
   for k in ['cached','cachedAgain']:
    assert result[k]['error'] is None,result[k]['error']
    assert [r['id'] for r in result[k]['data']['data']]==[OWN],result[k]['data']
   print('check 3 ok: função de listas e repetição de cache respeitam o autor')
   assert result['facts']['error'] is None,result['facts']['error']
   assert [r['id'] for r in result['facts']['data']]==[OWN],result['facts']['data']
   print('check 4 ok: indicadores não incluem demanda alheia')
   details=await page.evaluate('''async ({b,own,other})=>{
     const {supabase:s}=await import('/src/integrations/supabase/client.ts');
     const comments=await s.from('demand_interactions').select('demand_id').in('demand_id',[other,own]);
     const attachments=await s.from('demand_attachments').select('demand_id').in('demand_id',[other,own]);
     const requests=await s.from('demand_requests').select('created_by').eq('board_id',b);
     const search=await s.rpc('match_board_documents',{p_board_id:b,p_embedding:JSON.stringify(Array(768).fill(0.1)),p_min_similarity:0.3});
     const hiddenFile=await s.functions.invoke('demand-attachment-url',{body:{filePath:'e2e-privacy/'+other+'/e2e.txt'}});
     return {comments,attachments,requests,search,hiddenFile};
   }''',{'b':B,'own':OWN,'other':OTHER})
   for k in ['comments','attachments']:
    assert details[k]['error'] is None,details[k]['error']
    assert [r['demand_id'] for r in details[k]['data']]==[OWN],details[k]['data']
   print('check 7 ok: comentários e anexos de outra pessoa bloqueados')
   assert details['requests']['error'] is None,details['requests']['error']
   assert len(details['requests']['data'])==1,details['requests']['data']
   assert details['requests']['data'][0]['created_by'],details['requests']['data']
   print('check 8 ok: solicitações também respeitam o autor')
   assert details['search']['error'] is None,details['search']['error']
   assert [r['entity_id'] for r in details['search']['data']]==[OWN],details['search']['data']
   print('check 9 ok: busca por significado não retorna demanda alheia')
   assert details['hiddenFile']['data'].get('code')=='ATTACHMENT_NOT_FOUND',details['hiddenFile']
   assert not details['hiddenFile']['data'].get('signedUrl'),details['hiddenFile']
   print('check 10 ok: função de anexos não fornece acesso ao arquivo alheio')
   if args.project:
    project=await page.evaluate('''async ({p,b})=>{
      const {supabase:s}=await import('/src/integrations/supabase/client.ts');
      return await s.rpc('get_project_board_demands',{_project_id:p,_board_id:b});
    }''',{'p':args.project,'b':B})
    assert project['error'] is None,project['error']
    assert [r['id'] for r in project['data']['demands']]==[OWN],project['data']
    print('check 11 ok: acesso ao projeto não revela a demanda alheia')
   await page.screenshot(path='/tmp/browser/requester-privacy/list.png')
   await page.goto('http://localhost:8080/app/demands/'+OTHER,wait_until='domcontentloaded')
   await expect(page.get_by_text('Demanda não encontrada',exact=True)).to_be_visible()
   print('check 5 ok: endereço direto não abre demanda alheia')
   await page.goto('http://localhost:8080/app/demands/'+OWN,wait_until='domcontentloaded')
   await expect(page.get_by_role('heading', name=args.own_title,exact=True)).to_be_visible()
   print('check 6 ok: endereço direto abre demanda própria')
  except Exception:
   print('FAILED at',page.url)
   print(await page.locator('body').aria_snapshot())
   await page.screenshot(path='/tmp/browser/requester-privacy/failure.png')
   raise
  finally: await browser.close()
asyncio.run(main())
