import { registerClient } from '../src/cloud/mcpOAuth.js'

export default {
  async fetch(request: Request) {
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    try {
      const { redirect_uris } = await request.json()
      const client_id = registerClient(redirect_uris)
      return Response.json({ client_id, redirect_uris, grant_types: ['authorization_code','refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'boards' }, { status: 201 })
    } catch {
      return Response.json({ error: 'invalid_redirect_uri', error_description: 'Use a supported callback or a loopback URL with a port.' }, { status: 400 })
    }
  },
}
