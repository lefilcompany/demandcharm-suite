/**
 * Testes locais dos handlers do SoMa. Uso na raiz de uma cópia confiável do projeto
 *   node --test /caminho/testes-mcp-soma.mjs
 * Node 22+. O arquivo de entrada é o bundle gerado pelo Vite em JavaScript válido.
 * A execução de código do repositório pressupõe que ele é confiável. Não use com código desconhecido.
 * Nenhum token, banco ou pacote adicional é necessário para esta versão.
 * Os adaptadores de banco, Zod, registro MCP e autenticação são simulados.
 * Os testes de regressão expressam o resultado desejado e falham na linha de base.
 * Se mudar o empacotamento ou os métodos SQL, adapte a montagem e os roteiros.
 *
 * Adaptação MCP-01 (única diferença para o arquivo da revisão): a montagem define
 * SOMA_MCP_RELEASED_TOOLS='all' para exercitar os handlers reais. Sem isso, a trava
 * dos fluxos P0 responderia UNSUPPORTED e E01, E02 e E09 passariam pelo motivo errado.
 * As asserções são as originais. A trava é verificada em restricoes-p0.test.mjs.
 *
 * Adaptação MCP-06 (roteiro de E05): overdue_demands passou a escolher as vencidas pela
 * função SQL board_demand_facts antes de ler demands, então o roteiro simulado ganhou essa
 * primeira resposta. A falha simulada do histórico e a asserção continuam as originais.
 *
 * Adaptação MCP-07 (roteiro de E07): get_operational_snapshot deixou de ler linhas de demands
 * e demand_assignees; os totais e a capacidade vêm agregados do banco por get_board_metrics.
 * O roteiro simulado agora entrega os totais sem o bloco de capacidade (by_responsible), que
 * é a forma atual de a capacidade falhar com o restante disponível. A asserção é a original.
 * E10 não mudou.
 *
 * Adaptação MCP-08 (chamada de E01): delete_demand passou a exigir confirm_title, o título da
 * demanda que identifica o recurso. A chamada ganhou esse argumento para que o caso continue
 * exercitando a ausência de linha afetada, e não a validação de entrada. O roteiro simulado
 * (nenhuma linha) e a asserção continuam os originais.
 *
 * Adaptação MCP-09 (roteiro de E08): create_demand deixou de inserir direto em demands; a demanda
 * e os responsáveis são gravados pela função de banco create_demand_with_assignees, depois de ler
 * o papel da conta no quadro. O roteiro simulado ganhou essas duas respostas e a primeira asserção
 * passou a olhar o status_id enviado à função (antes, o do insert). O valor esperado, a mensagem e
 * a segunda asserção (somente etapas ativas) são os originais.
 *
 * Adaptação MCP-10 (roteiro do controle de prazo): reschedule_demand passou a ler a demanda com as
 * políticas da conta antes de chamar a função de negócio, porque a função só confere a participação
 * no quadro. O roteiro simulado ganhou essa leitura e a asserção passou a olhar a chamada da função
 * (antes, a primeira chamada). O valor esperado é o original. E02 não mudou.
 *
 * Adaptação MCP-13 (roteiro de E09): delete_attachment passou a conferir quem enviou o anexo e a
 * perguntar ao banco, pela função attachment_object_state, se o arquivo existe antes de pedir a
 * remoção. O roteiro simulado ganhou o autor do anexo e essa resposta, para o caso continuar
 * chegando à falha do armazenamento (e não parar antes, na permissão). Depois da falha nada mais é
 * chamado, então a exclusão do registro saiu do roteiro. A asserção é a original.
 *
 * Adaptação MCP-14 (roteiro de E05): overdue_demands passou a ler o quadro pedido com as políticas
 * da conta antes de chamar a função de resumo, porque a função não recusava quadros de outra
 * equipe. O roteiro simulado ganhou essa leitura. A falha simulada e a asserção são as originais.
 *
 * Adaptação MCP-20 (roteiros do controle de prazo, de E08 e de E09): toda gravação com regra de papel
 * passou a ler o alvo e a participação da conta no quadro antes do handler, e as ações sensíveis
 * (delete_attachment) só rodam na segunda chamada, com o código de confirmação devolvido pela primeira.
 * Os roteiros simulados ganharam essas leituras na frente; `run` repete a chamada com o código quando a
 * resposta é CONFIRMATION_REQUIRED, como um cliente faz depois de a pessoa confirmar. Em E08 as duas
 * asserções olham as mesmas chamadas de antes, que ficaram duas posições adiante. Valores esperados e
 * mensagens são os originais. E01 e E02 não mudaram: sem linha visível, a recusa agora sai na leitura
 * do alvo, com a mesma resposta.
 *
 * Adaptação MCP-26 (roteiro de E06): get_demand passou a informar o atraso pela regra do resumo do quadro,
 * lida depois da demanda. O roteiro simulado ganhou essa resposta, e com sucesso (demanda em dia), para que
 * o único sinal possível na resposta seja o da falha simulada dos responsáveis. A asserção é a original.
 */
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import test from 'node:test'

const source = readFileSync('supabase/functions/mcp/index.ts', 'utf8')
const manifest = JSON.parse(readFileSync('.lovable/mcp/manifest.json', 'utf8')).mcp
const entry = '// lovable-mcp-supabase-entry.ts'
if (!source.includes(entry)) throw Error('Bundle diferente do esperado. Confira a montagem dos testes.')
const body = source.split(entry)[0].replace(/^import .*;$/gm, '')
const schema = new Proxy(()=>{}, {get:()=>schema,apply:()=>schema})
const mockId = n => '10000000-0000-4000-8000-' + String(n).padStart(12,'0')
const user = mockId(1), board = mockId(2), demand = mockId(3), team = mockId(4)
const profile = {isAuthenticated:()=>true, getUserId:()=>user, getToken:()=> 'simulado', getClientId: () => 'cliente-de-teste', getClaims: () => ({ role: 'authenticated' })}
const ok = data => ({data, error:null})
const failed = {data:null,error:{code:'SIM',message:'falha simulada'}}
const missing = {data:null,error:null,count:0}

function setup(plan=[]) {
  const calls = [], pending = [...plan]
  const make = (table) => {
    const call={table,steps:[]}
    calls.push(call)
    const chain = new Proxy({}, { get(_,key) {
      if(key === 'then') return (resolve,reject) => {
        if(!pending.length) return reject(Error('Chamada sem resposta simulada em '+table))
        const [target,result] = pending.shift()
        if(target!==table) return reject(Error('Esperava '+target+', recebeu '+table+'. Revise o roteiro.'))
        resolve(result)
      }
      return (...args) => {call.steps.push([key,...args]);return chain}
    }})
    return chain
  }
  const client={from:make,storage:{from:make},rpc:(name,args)=>make('rpc/'+name).rpc(args)}
  const context = {crypto:globalThis.crypto,TextEncoder,btoa,process:{env:{SUPABASE_URL:'http://simulado.invalid',SUPABASE_ANON_KEY:'chave-simulada',SOMA_MCP_RELEASED_TOOLS:'all',SOMA_MCP_CONFIRMATION_SECRET:'chave-sintetica-local-com-mais-de-32-caracteres'}}, createClient:()=>client, defineMcp:x=>x,
    auth:{oauth:{issuer:x=>x}},defineTool:x=>x,z:schema}
  for(let n=2;n<=32;n++) {context['defineTool'+n]=context.defineTool;context['z'+n]=schema}
  const registry=vm.runInNewContext(body+'\nmcp_default.tools',context,{timeout:2000})
  const handlers = new Map(registry.map(t=>[t.name,t.handler]))
  return {handlers,calls,run:async(name,args)=>{
    assert.ok(handlers.has(name),'Ferramenta ausente '+name)
    let out=await handlers.get(name)(args,profile)
    const token=out?.structuredContent?.confirmation?.token
    if(out?.structuredContent?.domain_code==='CONFIRMATION_REQUIRED'&&token) out=await handlers.get(name)({...args,confirmation_token:token},profile)
    if (!out.isError) assert.equal(pending.length,0,'Fluxo mudou. Revise o roteiro de respostas simuladas.')
    return JSON.parse(JSON.stringify(out))
  }}
}
const caught = r => r.isError===true || r.structuredContent?.success===false
const visible = r => caught(r)||r.structuredContent?.warnings?.length>0||r.structuredContent?.partial===true
test('Controle | manifesto e registro têm os mesmos nomes',()=>{
  const {handlers}=setup()
  assert.deepEqual([...handlers.keys()].sort(),manifest.tools.map(x=>x.name).sort())
})
test('Controle | lista de demandas propaga falha da leitura principal',async()=>{
  const r=await setup([['demands',failed]]).run('list_demands',{board_id:board})
  assert.ok(caught(r))
})
test('Controle | prazo renegociado usa a função de negócio com justificativa',async()=>{
  const t=setup([['demands',ok({id:demand,title:'Teste',board_id:board,team_id:team,created_by:user,archived:false,status:{name:'Fazendo'}})],['board_members',ok({role:'admin'})],['demands',ok({id:demand,due_date:'2027-01-20T23:59:59+00:00'})],['rpc/reschedule_demand',ok({id:demand})]])
  await t.run('reschedule_demand',{demand_id:demand,new_due_date:'2027-02-03',reason:'Teste local'})
  assert.equal(t.calls.find(c=>c.table==='rpc/reschedule_demand').steps[0][1].p_reason,'Teste local')
})
test('E01 | exclusão sem linha afetada não confirma exclusão',async()=>{
  const r=await setup([['demands',missing]]).run('delete_demand',{demand_id:demand,confirm:true,confirm_title:'Teste'})
  assert.ok(caught(r)||r.structuredContent?.deleted===false,'Confirmou exclusão sem evidência')
})
test('E02 | atualização sem linha não retorna sucesso',async()=>{
  const r=await setup([['demands',missing]]).run('update_demand',{demand_id:demand,title:'Teste'})
  assert.ok(caught(r),'Confirmou atualização com demanda nula')
})
test('E03 | falha no encerramento de timer precisa aparecer',async()=>{
  const t=setup([['demand_time_entries',ok([{id:mockId(6),started_at:'2026-01-01T00:00:00Z'}])],['demand_time_entries',failed]])
  const r=await t.run('stop_demand_timer',{demand_id:demand})
  assert.ok(visible(r),'O timer que falhou apareceu como encerrado')
})
test('E04 | falha nas duas consultas de produtividade não vira zero',async()=>{
  const t=setup([['demand_time_entries',failed],['demands',failed]])
  const r=await t.run('user_productivity_stats',{user_id:user,from:'2026-01-01T00:00:00Z',to:'2026-02-01T00:00:00Z'})
  assert.ok(caught(r),'Consultas indisponíveis retornaram métricas numéricas')
})
test('E05 | histórico indisponível não equivale a zero reagendamentos',async()=>{
  const t=setup([['boards',ok([{id:board}])],['rpc/board_demand_facts',ok([{id:demand}])],['demands',ok([{id:demand}])],['demand_due_date_changes',failed]])
  const r=await t.run('overdue_demands',{board_id:board})
  assert.ok(visible(r),'Falha no histórico não sinalizada')
})
test('E06 | falha ao buscar responsáveis precisa aparecer',async()=>{
  const t=setup([['demands',ok({id:demand,board_id:board})],['demand_assignees',failed],['rpc/board_demand_facts',ok([{id:demand,is_overdue_now:false}])]])
  const r=await t.run('get_demand',{demand_id:demand})
  assert.ok(visible(r),'Lista vazia sem aviso')
})
test('E07 | falha no cálculo de capacidade precisa aparecer',async()=>{
  const t=setup([['boards',ok([{id:board}])],['rpc/get_board_metrics',ok({current:{active_total:1,open:1,delivered_total:0,overdue:0,due_soon_7d:0,by_stage:[],by_priority:[]}})],['board_statuses',ok([])]])
  const r=await t.run('get_operational_snapshot',{team_id:team})
  assert.ok(visible(r),'Capacidade vazia sem aviso')
})
test('E08 | etapa padrão usa status_id do vínculo ativo',async()=>{
  const t=setup([['boards',ok({id:board,name:'Quadro',team_id:team})],['board_members',ok({role:'admin'})],['boards',ok({id:board,team_id:team})],['board_statuses',ok({id:mockId(7),status_id:mockId(8)})],['board_members',ok({role:'admin'})],['rpc/create_demand_with_assignees',ok({demand:{id:demand,status_id:mockId(8)},assignees:[]})]])
  await t.run('create_demand',{board_id:board,title:'Teste'})
  assert.equal(t.calls[5].steps.find(s=>s[0]==='rpc')[1].p_demand.status_id,mockId(8),'A criação usou o ID do vínculo')
  assert.ok(t.calls[3].steps.some(s=>s[0]==='eq'&&s[1]==='is_active'&&s[2]===true))
})
test('E09 | falha no armazenamento não confirma exclusão completa',async()=>{
  const t=setup([['demand_attachments',ok({id:mockId(9),file_name:'teste.txt',uploaded_by:user,demand_id:demand})],['demand_attachments',ok({id:mockId(9),file_name:'teste.txt',uploaded_by:user,demand_id:demand})],['demand_attachments',ok({id:mockId(9),file_path:'teste',uploaded_by:user})],['rpc/attachment_object_state',ok({object_exists:true,other_references:0})],['demand-attachments',failed]])
  const r=await t.run('delete_attachment',{attachment_id:mockId(9)})
  assert.ok(visible(r),'Falha de remoção do objeto omitida')
})
test('E10 | escopo ausente devolve o contrato de validação da ferramenta',async()=>{
  const r=await setup().run('get_operational_snapshot',{})
  assert.equal(r.structuredContent?.error_code,'VALIDATION')
})
