export const issuer = 'https://vectorjam.vercel.app'
export const resource = issuer + '/api/mcp'

// Public clients only. Bind the stateless registration to its exact redirect set,
// not an unverified display name supplied by a client.
const hosted = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://chatgpt.com/connector_platform_oauth_redirect',
])
export function validRedirect(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1024) return false
  if (hosted.has(value)) return true
  try {
    const url = new URL(value)
    return url.protocol === 'http:' && ['127.0.0.1','[::1]','localhost'].includes(url.hostname)
      && Number(url.port) > 1023 && !url.username && !url.password && !url.hash && !url.search
      && url.href === value
  } catch { return false }
}

export function registerClient(uris: unknown) {
  if (!Array.isArray(uris) || !uris.length || !uris.every(validRedirect)) throw Error('Invalid redirect URI.')
  const id = 'vj.' + btoa(JSON.stringify(uris)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
  if (id.length > 4096) throw Error('Registration is too large.')
  return id
}

export function authorization(search: string) {
  const query = new URLSearchParams(search)
  const client_id = query.get('client_id') ?? ''
  const redirect_uri = query.get('redirect_uri') ?? ''
  const challenge = query.get('code_challenge') ?? ''
  const state = query.get('state')
  if (query.get('response_type') !== 'code' || !validRedirect(redirect_uri)
    || query.get('code_challenge_method') !== 'S256' || !/^[a-zA-Z0-9_-]{43}$/.test(challenge)
    || query.getAll('resource').some(url => url !== resource) || client_id.length > 4096
    || (query.get('scope') || 'boards') !== 'boards') return
  try {
    const uris = JSON.parse(atob(client_id.slice(3).replaceAll('-','+').replaceAll('_','/')))
    if (registerClient(uris) !== client_id || !uris.includes(redirect_uri)) return
  } catch { return }
  const label = hosted.has(redirect_uri) ? new URL(redirect_uri).hostname : 'Local app · ' + new URL(redirect_uri).host
  return { client_id, redirect_uri, challenge, state, label }
}
