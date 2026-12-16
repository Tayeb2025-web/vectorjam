export async function rpc<T>(name: 'exchange' | 'request', body: Record<string, unknown>): Promise<T> {
  const url = process.env.VITE_SUPABASE_URL?.trim()
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  if (!url || !key?.startsWith('sb_publishable_')) throw Error('Missing Supabase configuration.')
  const response = await fetch(url + '/rest/v1/rpc/vj_mcp_' + name, {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw Error('Vectorjam could not complete this request.')
  return response.json()
}
