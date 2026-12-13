import { createClient, type Session } from '@supabase/supabase-js'
import { fileKind } from '../library'
import type { DesignFile } from '../model'
import { encodeDocument } from './document'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const passkeys = import.meta.env.VITE_PASSKEY_ORIGIN === location.origin && typeof PublicKeyCredential !== 'undefined'
export const cloudClient = url && key?.startsWith('sb_publishable_') ? createClient(url, key, {
  auth: { storageKey: 'vectorjam:cloud-session', flowType: 'pkce', experimental: { passkey: passkeys } },
}) : undefined

export type Role = 'owner' | 'editor' | 'commenter' | 'viewer'
export type InviteRole = Exclude<Role, 'owner'>
export const canEdit = (role?: Role) => role === 'owner' || role === 'editor'
export const canComment = (role?: Role) => role === 'commenter' || canEdit(role)
export const roleLabel: Record<Role,string> = { owner: 'Owner', editor: 'Can edit', commenter: 'Can comment', viewer: 'Can view' }
export type BoardRow = { id: string; name: string; kind: 'design' | 'jam'; revision: number; updated_at: string }
export type Member = { user_id: string; role: Role; display_name: string }
export type CloudBoard = BoardRow & { role: Role }
export type CloudComment = { id: string; author_id: string | null; page_id: string; body: string; created_at: string }

export function errorText(error: unknown, fallback: string) {
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : fallback
}

export const displayName = (session: Session) =>
  String(session.user.user_metadata.display_name ?? 'Guest').slice(0, 60)

export function requireClient() {
  if (!cloudClient) throw Error('Set up the Supabase connection to use online boards.')
  return cloudClient
}

export async function listBoards(user: string, signal: AbortSignal): Promise<CloudBoard[]> {
  const { data, error } = await requireClient().from('vj_boards')
    .select('id,name,kind,revision,updated_at,vj_members!inner(role)')
    .eq('vj_members.user_id', user).order('updated_at', { ascending: false }).abortSignal(signal)
  if (error) throw error
  return (data ?? []).map(row => ({ ...row, role: row.vj_members[0].role as Role }))
}

export async function createBoard(file: DesignFile, session: Session) {
  const id = crypto.randomUUID()
  const state = encodeDocument(file)
  if (state.length > 25000000) throw Error('This board is too large for cloud storage. Reduce the size of its images and try again.')
  const { data, error } = await requireClient().rpc('vj_create_board', {
    p_board: id, p_name: file.name.trim().slice(0, 140) || 'Untitled', p_kind: fileKind(file),
    p_state: state, p_display: displayName(session),
  })
  if (error) throw error
  return String(data)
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
