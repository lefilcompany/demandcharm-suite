/**
 * MCP-01 — verifica a trava dos fluxos P0 no código gerado (saíram da trava: delete_demand na MCP-08, update_demand na MCP-10, respond_to_request na MCP-11)
 * — (mesma montagem da
 * suíte da revisão, com dependências simuladas). Uso na raiz do projeto:
 *   node --test e2e/mcp/restricoes-p0.test.mjs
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
const schema = new Proxy(() => {}, { get: () => schema, apply: () => schema })
const ctx = { isAuthenticated: () => true, getUserId: () => '10000000-0000-4000-8000-000000000001', getToken: () => 'simulado', getClientId: () => 'cliente-de-teste', getClaims: () => ({ role: 'authenticated' }) }
const RESTRICTED = ['archive_board']

function setup(env = {}) {
  const calls = []
  const make = (table) => {
    calls.push(table)
    const chain = new Proxy({}, { get(_, key) {
      if (key === 'then') return (resolve) => resolve({ data: null, error: { code: 'SIM', message: 'falha simulada' } })
      return () => chain
    } })
    return chain
  }
  const client = { from: make, storage: { from: make }, rpc: (name) => make('rpc/' + name) }
  const context = { process: { env: { SUPABASE_URL: 'http://simulado.invalid', SUPABASE_ANON_KEY: 'chave-simulada', ...env } }, createClient: () => client, defineMcp: x => x,
    auth: { oauth: { issuer: x => x } }, defineTool: x => x, z: schema }
  for (let n = 2; n <= 32; n++) { context['defineTool' + n] = context.defineTool; context['z' + n] = schema }
  const registry = vm.runInNewContext(body + '\nmcp_default.tools', context, { timeout: 2000 })
  return { calls, tools: new Map(registry.map(t => [t.name, t])) }
}

test('Trava | catálogo continua com os mesmos 102 nomes do manifesto', () => {
  const { tools } = setup()
  assert.deepEqual([...tools.keys()].sort(), manifest.tools.map(x => x.name).sort())
  assert.equal(tools.size, 102)
})

for (const name of RESTRICTED) {
  test('Trava | ' + name + ' responde UNSUPPORTED sem tocar no banco', async () => {
    const t = setup()
    const out = await t.tools.get(name).handler({}, ctx)
    assert.equal(out.isError, true)
    assert.equal(out.structuredContent.error_code, 'UNSUPPORTED')
    assert.equal(t.calls.length, 0, 'A ferramenta restrita consultou o banco')
  })
}

test('Trava | ferramenta fora da lista continua executando', async () => {
  const t = setup()
  await t.tools.get('list_demands').handler({ board_id: '10000000-0000-4000-8000-000000000002' }, ctx)
  assert.deepEqual(t.calls, ['demands'])
})

test('Trava | create_demand, liberada com a migração da MCP-09 instalada, chega ao handler sem liberação pelo ambiente', async () => {
  const t = setup()
  await Promise.resolve(t.tools.get('create_demand').handler({ board_id: '10000000-0000-4000-8000-000000000002', title: 'Teste' }, ctx)).catch(() => {})
  assert.equal(t.calls[0], 'boards', 'A rota não chegou ao handler original')
  const still = await t.tools.get('archive_board').handler({}, ctx)
  assert.equal(still.structuredContent.error_code, 'UNSUPPORTED')
})

test('Trava | liberar outra rota pelo ambiente não libera archive_board', async () => {
  const t = setup({ SOMA_MCP_RELEASED_TOOLS: 'create_demand' })
  const still = await t.tools.get('archive_board').handler({}, ctx)
  assert.equal(still.structuredContent.error_code, 'UNSUPPORTED')
  assert.equal(t.calls.length, 0)
})

test('Trava | delete_demand, corrigida na MCP-08, chega ao handler e recusa sem confirmação do recurso', async () => {
  const t = setup()
  const out = await t.tools.get('delete_demand').handler({ demand_id: '10000000-0000-4000-8000-000000000003', confirm: true }, ctx)
  assert.equal(out.structuredContent.error_code, 'VALIDATION')
  assert.equal(t.calls.length, 0, 'Consultou o banco sem a confirmação que identifica o recurso')
})

test('Trava | update_demand, corrigida na MCP-10, chega ao handler e recusa pedido sem campos', async () => {
  const t = setup()
  const out = await t.tools.get('update_demand').handler({ demand_id: '10000000-0000-4000-8000-000000000003' }, ctx)
  assert.equal(out.structuredContent.error_code, 'VALIDATION')
  assert.equal(t.calls.length, 0, 'Consultou o banco sem ter o que alterar')
})

test('Trava | respond_to_request, corrigida na MCP-11, chega ao handler e recusa rejeição sem justificativa', async () => {
  const t = setup()
  const out = await t.tools.get('respond_to_request').handler({ request_id: '10000000-0000-4000-8000-000000000003', action: 'reject' }, ctx)
  assert.equal(out.structuredContent.error_code, 'VALIDATION')
  assert.equal(t.calls.length, 0, 'Consultou o banco sem a justificativa obrigatória')
})

test('Trava | create_demand_share_token, corrigida na MCP-12, chega ao handler e recusa sem a confirmação do alcance público', async () => {
  const t = setup()
  const out = await t.tools.get('create_demand_share_token').handler({ demand_id: '10000000-0000-4000-8000-000000000003', expires_in: '7d' }, ctx)
  assert.equal(out.structuredContent.error_code, 'VALIDATION')
  assert.equal(t.calls.length, 0, 'Consultou o banco sem a confirmação do alcance público')
})

test('Trava | delete_attachment, corrigida na MCP-13, chega ao handler e lê o anexo antes de qualquer remoção', async () => {
  const t = setup()
  const out = await Promise.resolve(t.tools.get('delete_attachment').handler({ attachment_id: '10000000-0000-4000-8000-000000000003' }, ctx)).catch(() => null)
  assert.notEqual(out?.structuredContent?.error_code, 'UNSUPPORTED')
  assert.equal(t.calls[0], 'demand_attachments', 'A rota não chegou ao handler original')
})

test('Trava | nome digitado errado não libera nada', async () => {
  const t = setup({ SOMA_MCP_RELEASED_TOOLS: 'archive_bord' })
  const out = await t.tools.get('archive_board').handler({}, ctx)
  assert.equal(out.structuredContent.error_code, 'UNSUPPORTED')
  assert.equal(t.calls.length, 0)
})

test('Reversão | suspender uma rota liberada pelo ambiente recusa só essa rota, sem tocar no banco', async () => {
  const t = setup({ SOMA_MCP_SUSPENDED_TOOLS: 'update_demand' })
  const out = await t.tools.get('update_demand').handler({ demand_id: '10000000-0000-4000-8000-000000000003', title: 'Teste' }, ctx)
  assert.equal(out.structuredContent.error_code, 'UNSUPPORTED')
  assert.equal(t.calls.length, 0, 'A rota suspensa consultou o banco')
  await t.tools.get('list_demands').handler({ board_id: '10000000-0000-4000-8000-000000000002' }, ctx)
  assert.deepEqual(t.calls, ['demands'], 'A suspensão alcançou outra rota')
})

test('Reversão | sem o nome no ambiente a rota volta ao handler; a suspensão prevalece sobre a liberação', async () => {
  const back = setup()
  await Promise.resolve(back.tools.get('update_demand').handler({ demand_id: '10000000-0000-4000-8000-000000000003', title: 'Teste' }, ctx)).catch(() => null)
  assert.equal(back.calls[0], 'demands', 'A rota devolvida não chegou ao handler')
  const both = setup({ SOMA_MCP_RELEASED_TOOLS: 'all', SOMA_MCP_SUSPENDED_TOOLS: 'create_demand' })
  const out = await both.tools.get('create_demand').handler({ board_id: '10000000-0000-4000-8000-000000000002', title: 'Teste' }, ctx)
  assert.equal(out.structuredContent.error_code, 'UNSUPPORTED')
  assert.equal(both.calls.length, 0)
})
