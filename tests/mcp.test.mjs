import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
})
after(() => vite.close())
const { default: api } = await vite.ssrLoadModule('/api/mcp.ts')
const { default: register } = await vite.ssrLoadModule('/api/register.ts')
const { authorization, resource } = await vite.ssrLoadModule('/src/cloud/mcpOAuth.ts')
const { desktopApps, claudeConnector, commands } = await vite.ssrLoadModule('/src/cloud/mcpLaunch.ts')

test('app launch links carry only public setup instructions and the official connector URL', () => {
  const [codex,claude] = desktopApps
  for (const [app,base,key] of [[codex,'codex://new','prompt'],[claude,'claude://code/new','q']]) {
    const url = new URL(app.href)
    assert.equal(app.href.split('?')[0],base)
    assert.deepEqual([...url.searchParams.keys()],[key])
    assert.ok(url.searchParams.get(key).includes(commands[app.id]))
    assert.ok(commands[app.id].endsWith(' '+resource))
    assert.doesNotMatch(app.href,/vj_|access_token|refresh_token|bearer|boardId/i)
  }
  const web = new URL(claudeConnector)
  assert.equal(web.origin + web.pathname,'https://claude.ai/customize/connectors')
  assert.deepEqual(Object.fromEntries(web.searchParams),{
    modal:'add-custom-connector',connectorName:'Vectorjam',connectorUrl:resource,
  })
})

test('quick and manual setup share the dashboard, and never replace consent', async () => {
  const { Connections } = await vite.ssrLoadModule('/src/cloud/Connections.tsx')
  const render = () => renderToStaticMarkup(createElement(Connections,{files:[],roles:new Map(),close:()=>{}}))
  const prev = globalThis.location
  try {
    globalThis.location = {search:''}
    const html = render()
    assert.match(html,/aria-selected="true"[^>]*>Quick connect/)
    assert.match(html,/aria-selected="false"[^>]*>Manual setup/)
    for (const app of desktopApps) {
      assert.ok(html.includes(app.href))
      assert.ok(html.includes('/mcp/'+app.id+'-color.svg'))
      assert.ok(html.includes(commands[app.id]))
    }
    assert.match(html,/New token/)
    const redirect_uri='https://claude.ai/api/mcp/auth_callback'
    const response=await register.fetch(new Request(resource,{method:'POST',body:JSON.stringify({redirect_uris:[redirect_uri]})}))
    const { client_id }=await response.json()
    globalThis.location.search='?'+new URLSearchParams({redirect_uri,client_id,resource,response_type:'code',
      code_challenge_method:'S256',code_challenge:'x'.repeat(43)})
    const consent=render()
    assert.match(consent,/Allow access/)
    assert.doesNotMatch(consent,/Quick connect|New token|codex:\/\//)
  } finally {
    if (prev === undefined) delete globalThis.location
    else globalThis.location = prev
  }
})

test('registration binds the exact callback and requires PKCE and a valid resource', async () => {
  const registerOne = uri => register.fetch(new Request(resource, {
    method:'POST', body:JSON.stringify({ redirect_uris:[uri] }),
  }))
  for (const uri of ['https://example.org/oauth','http://127.0.0.1.evil.test:3000/cb','http://localhost:9000/cb#evil']) {
    assert.equal((await registerOne(uri)).status,400)
  }
  const redirect_uri = 'http://127.0.0.1:48721/callback'
  const { client_id } = await (await registerOne(redirect_uri)).json()
  const query = new URLSearchParams({ redirect_uri,client_id,response_type:'code',state:'123',
    code_challenge:'x'.repeat(43),code_challenge_method:'S256',resource })
  assert.equal(authorization(query.toString()).state,'123')
  for (const [field,value] of Object.entries({resource:'https://other.test/',code_challenge_method:'plain',redirect_uri:redirect_uri+'2'})) {
    const bad = new URLSearchParams(query)
    bad.set(field,value)
    assert.equal(authorization(bad.toString()),undefined)
  }
})

test('real MCP HTTP handshake, discovery, creation, edits, Yjs, conflict and revocation',async t => {
  const token = 'vj_' + 'b'.repeat(64)
  let board, revoked = false
  process.env.VITE_SUPABASE_URL = 'https://supabase.example.test'
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test'
  t.mock.method(globalThis,'fetch', async (url, options) => {
    assert.equal(url, 'https://supabase.example.test/rest/v1/rpc/vj_mcp_request')
    const { p_op:op,p_token,p_data:data } = JSON.parse(options.body)
    if (revoked || p_token !== token) return Response.json({ error:'unauthorized' })
    if (op==='check') return Response.json({ canCreate:true })
    if (op==='create') board = { ...data,id:crypto.randomUUID(),editable:true,updated:new Date().toISOString(),revision:0 }
    if (op==='save') {
      assert.equal(data.revision,board.revision)
      board.state = data.state
      board.revision++
    }
    if (op==='read') return Response.json(board)
    if (op==='list') {
      const {state,...info} = board
      return Response.json({ boards:[info],canCreate:true })
    }
    return Response.json({ id:board.id,revision:board.revision })
  })
  const unauthorized = await api.fetch(new Request(resource))
  assert.equal(unauthorized.status,401)
  assert.match(unauthorized.headers.get('www-authenticate'),/oauth-protected-resource/)
  assert.equal((await api.fetch(new Request(resource,{ headers:{ Origin:'https://other.test' } }))).status,403)
  const client = new Client({ name:'vectorjam-test', version:'1' })
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit:{ headers:{ Authorization:'Bearer '+token } },
    fetch:(input,init) => api.fetch(new Request(input,init)),
  })
  await client.connect(transport)
  t.after(()=>client.close())
  const tools = await client.listTools()
  assert.ok(tools.tools.some(tool => tool.name==='get_design_context'))
  const call = async (name,args) => {
    const result = await client.callTool({ name,arguments:args })
    const text = result.content[0].text
    assert.ok(!result.isError,text)
    return name==='get_svg' ? text : JSON.parse(text)
  }
  const made = await call('create_board',{ name:'برنامه',nodes:[
    {type:'sticky',text:'سلام',ref:'one'}, {type:'sticky',text:'Next',ref:'two'},
  ],connections:[{ from:'one',to:'two' }] })
  const boardId = made.id
  assert.equal((await call('list_boards',{ query:'برنا' })).total,1)
  const first = await call('get_board',{ boardId })
  assert.equal(first.layers[2].connector.start.target,first.layers[0].id)
  const nodeId = first.layers[0].id
  const updated = await call('update_nodes',{ boardId,revision:0,changes:[{ id:nodeId,text:'تازه',x:100 }] })
  assert.equal(updated.revision,1)
  assert.equal((await call('get_design_context',{ boardId,nodeId })).node.text,'تازه')
  assert.match(await call('get_svg',{ boardId }),/تازه/)
  const stale = await client.callTool({ name:'add_sticky_notes',arguments:{boardId,revision:0,notes:[{text:'stale'}]} })
  assert.equal(stale.isError,true)
  assert.equal(board.revision,1)
  const added = await call('add_sticky_notes',{boardId,revision:1,notes:[{text:'third'}]})
  await call('connect_nodes',{boardId,revision:2,connections:[{from:nodeId,to:added.created[0].id}]})
  assert.equal((await call('get_board',{boardId})).total,5)
  const more = await call('add_page',{boardId,revision:3,newPage:'Design'})
  await call('add_nodes',{boardId,revision:4,pageId:more.pageId,nodes:[{type:'frame',ref:'root'},{type:'text',parent:'root',text:'Title'}]})
  const second = await call('get_board',{boardId,pageId:more.pageId})
  assert.equal(second.layers[1].parent,second.layers[0].id)
  board.editable = false
  assert.equal((await client.callTool({ name:'add_page',arguments:{boardId,revision:5,newPage:'Denied'} })).isError,true)
  revoked = true
  const response = await api.fetch(new Request(resource,{headers:{ Authorization:'Bearer '+token }}))
  assert.equal(response.status,401)
})
