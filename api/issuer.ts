import { issuer } from '../src/cloud/mcpOAuth.js'

export default {
  fetch() {
    return Response.json({
      issuer, authorization_endpoint: issuer + '/', registration_endpoint: issuer + '/api/register',
      token_endpoint: issuer + '/api/token', token_endpoint_auth_methods_supported: ['none'],
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'], scopes_supported: ['boards'],
    }, { headers: { 'Access-Control-Allow-Origin': '*' } })
  },
}
