import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { issuer } from '../src/cloud/mcpOAuth.js'
import { client } from '../server/boards.js'
import { createServer } from '../server/tools.js'

function unauthorized() {
  return Response.json({ error: 'invalid_token' }, { status: 401, headers: {
    'WWW-Authenticate': 'Bearer resource_metadata="' + issuer + '/.well-known/oauth-protected-resource/api/mcp", scope="boards"',
    'Cache-Control': 'no-store',
  } })
}

export default {
  async fetch(request: Request) {
    const origin = request.headers.get('origin')
    if (origin && origin !== issuer) return new Response(null, { status: 403 })
    const token = request.headers.get('authorization')?.match(/^Bearer (vj_[a-f0-9]{64})$/i)?.[1]
    if (!token) return unauthorized()
    const call = client(token)
    try {
      const check = await call<{canCreate: boolean}>('check')
      if (typeof check.canCreate !== 'boolean') return unauthorized()
    } catch (err) {
      if (err instanceof Error && err.message === 'Reconnect Vectorjam.') return unauthorized()
      return Response.json({ error: 'temporarily_unavailable' }, { status: 503 })
    }
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    // A fresh transport prevents one client inheriting another client's permissions.
    const server = createServer(call)
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
      await server.connect(transport)
      return await transport.handleRequest(request)
    } finally { await server.close() }
  },
}
