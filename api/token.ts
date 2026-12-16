import { resource } from '../src/cloud/mcpOAuth.js'
import { rpc } from '../server/db.js'

export default {
  async fetch(request: Request) {
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
      return Response.json({ error: 'invalid_request' }, { status: 400 })
    }
    const form = new URLSearchParams(await request.text())
    if (form.getAll('resource').some(url => url !== resource)) return Response.json({ error: 'invalid_target' }, { status: 400 })
    if (!['authorization_code','refresh_token'].includes(form.get('grant_type') ?? '')) {
      return Response.json({ error: 'unsupported_grant_type' }, { status: 400 })
    }
    try {
      const data = await rpc<{ error?: string }>('exchange', { p_data: Object.fromEntries(form) })
      return Response.json(data, { status: data.error ? 400 : 200, headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' } })
    } catch { return Response.json({ error: 'temporarily_unavailable' }, { status: 503 }) }
  },
}
