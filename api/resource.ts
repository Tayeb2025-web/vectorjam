import { issuer, resource } from '../src/cloud/mcpOAuth.js'

export default {
  fetch() {
    return Response.json({
      resource, authorization_servers: [issuer], scopes_supported: ['boards'],
      bearer_methods_supported: ['header'], resource_name: 'Vectorjam',
    }, { headers: { 'Access-Control-Allow-Origin': '*' } })
  },
}
