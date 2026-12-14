import { createClient, type Session } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const passkeys = import.meta.env.VITE_PASSKEY_ORIGIN === globalThis.location?.origin && typeof PublicKeyCredential !== 'undefined'
export const cloudClient = url && key?.startsWith('sb_publishable_') ? createClient(url, key, {
  auth: {
    persistSession: false,
    flowType: 'implicit',
    experimental: { passkey: passkeys },
    detectSessionInUrl(callback) {
      const fragment = new URLSearchParams(callback.hash.slice(1))
      if (!fragment.has('access_token') && !fragment.has('error_description')) return false
      // Supabase has already parsed the return values. Remove them from this history entry.
      callback.hash = ''
      window.history.replaceState(window.history.state, '', callback)
      return true
    },
  },
  global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
}) : undefined

let providerSettings: Promise<boolean> | undefined
export function githubEnabled() {
  providerSettings ??= cloudClient
    ? fetch(url + '/auth/v1/settings', { headers: { apikey: key! }, cache: 'no-store' })
      .then(async response => response.ok && (await response.json()).external?.github === true).catch(() => false)
    : Promise.resolve(false)
  return providerSettings
}

export type Role = 'owner' | 'editor' | 'commenter' | 'viewer'
export type InviteRole = Exclude<Role, 'owner'>
export const canEdit = (role?: Role) => role === 'owner' || role === 'editor'
export const canComment = (role?: Role) => role === 'commenter' || canEdit(role)
export const roleLabel: Record<Role,string> = { owner: 'Owner', editor: 'Can edit', commenter: 'Can comment', viewer: 'Can view' }
export type BoardRow = { id: string; name: string; kind: 'design' | 'jam'; revision: number; updated_at: string; outline: string[] }
export type Member = { user_id: string; role: Role; display_name: string }
export type CloudBoard = BoardRow & { role: Role }
export type CloudComment = { id: string; author_id: string | null; page_id: string; body: string; created_at: string }

export function errorText(error: unknown, fallback: string) {
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : fallback
}

export const displayName = (session: Session) =>
  String(session.user.user_metadata.display_name ?? session.user.user_metadata.full_name ??
    session.user.user_metadata.user_name ?? session.user.email ?? 'Member').slice(0, 60)

export function requireClient() {
  if (!cloudClient) throw Error('Set up the Supabase connection to use online boards.')
  return cloudClient
}

// Offer a way to secure boards from a guest session created by the old app.
export function previousGuestSession() {
  try {
    const previous = JSON.parse(localStorage.getItem('vectorjam:cloud-session') ?? 'null')
    if (previous?.user?.is_anonymous !== true ||
      typeof previous.access_token !== 'string' || typeof previous.refresh_token !== 'string') return
    return { access_token: previous.access_token, refresh_token: previous.refresh_token }
  } catch { return undefined }
}

export async function shareInvite(board: string, role: InviteRole) {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
  const { error } = await requireClient().rpc('vj_create_invite', { p_board: board, p_role: role, p_token: token })
  if (error) throw error
  const link = new URL('/', location.origin)
  link.hash = '/invite/' + token
  return link.href
}

export async function acceptInvite(token: string, session: Session) {
  const { data, error } = await requireClient().rpc('vj_accept_invite', { p_token: token, p_display: displayName(session) })
  if (error) throw error
  return String(data)
}

export async function changeMember(board: string, user: string, role: InviteRole | null) {
  const { error } = await requireClient().rpc('vj_manage_member', { p_board: board, p_user: user, p_role: role })
  if (error) throw error
}

export async function revokeInvites(board: string) {
  const { error } = await requireClient().rpc('vj_revoke_invites', { p_board: board })
  if (error) throw error
}

export async function readComments(board: string, page: string, signal: AbortSignal) {
  const { data, error } = await requireClient().from('vj_comments').select('id,author_id,page_id,body,created_at')
    .eq('board_id', board).eq('page_id', page).order('created_at', { ascending: false }).limit(100).abortSignal(signal)
  if (error) throw error
  return (data as CloudComment[]).reverse()
}

export async function comment(board: string, page: string, body: string) {
  const { error } = await requireClient().from('vj_comments').insert({ board_id: board, page_id: page, body })
  if (error) throw error
}
