import type { Session } from '@supabase/supabase-js'
import * as Y from 'yjs'
import { fileEntry, fileKind, indexLibrary, isFile, metadata, type Changes, type Entry, type Folder, type Library, type Revision } from '../library'
import { uid, type DesignFile } from '../model'
import { displayName, requireClient, type CloudBoard, type Role } from './api'
import { applyDocument, encodeDocument, fromBase64, readDocument, remoteEdit, toBase64 } from './document'

export type Preferences = Record<string, string>
export type Workspace = { files: DesignFile[]; entries: Entry[]; roles: Map<string, Role>; preferences: Preferences }
export type VersionInfo = Omit<Revision, 'document'>

async function readRows<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = []
  for (let start = 0; ; start += 500) {
    const { data, error } = await query(start, start + 499)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < 500) return rows
  }
}

export async function readWorkspace(user: string, signal: AbortSignal): Promise<Workspace> {
  const client = requireClient()
  const [boards, entries, settings] = await Promise.all([
    readRows((from, to) => client.from('vj_boards')
      .select('id,name,kind,revision,updated_at,outline,vj_members!inner(role)')
      .eq('vj_members.user_id', user).order('id').range(from, to).abortSignal(signal)),
    readRows((from, to) => client.from('vj_library_entries').select('entry').eq('user_id', user)
      .order('id').range(from, to).abortSignal(signal)),
    client.from('vj_preferences').select('key,value').eq('user_id', user).abortSignal(signal),
  ])
  if (settings.error) throw settings.error
  const catalog = boards.map(({ vj_members, ...board }) => ({ ...board, role: vj_members[0].role }) as CloudBoard)
  const roles = new Map(catalog.map(board => [board.id, board.role]))
  const files = catalog.map((board): DesignFile => ({
    id: board.id, name: board.name, kind: board.kind, updated: Date.parse(board.updated_at),
    version: 1, pages: board.outline.map((name, index) => ({ id: String(index), name, nodes: [] })),
  }))
  const stored = new Map((entries as { entry: Entry }[]).map(({ entry }) => [entry.id, entry]))
  const folders = [...stored.values()].filter(entry => entry.type === 'folder')
  return {
    files, roles,
    entries: [...folders, ...files.map(file => ({
      ...fileEntry(file), ...stored.get(file.id), type: 'file' as const,
      received: roles.get(file.id) !== 'owner' || stored.get(file.id)?.received,
    }))],
    preferences: Object.fromEntries((settings.data ?? []).map(row => [row.key as string, row.value as string])),
  }
}

export async function writePreference(user: string, key: string, value: string) {
  const { error } = await requireClient().from('vj_preferences').upsert({ user_id: user, key, value })
  if (error) throw error
}

async function fetchState(id: string, signal?: AbortSignal) {
  const query = requireClient().from('vj_states').select('state,revision,vj_boards!inner(name,updated_at)').eq('board_id', id)
  const { data, error } = await (signal ? query.abortSignal(signal) : query).single()
  if (error) throw error
  return data as unknown as { state: string; revision: number; vj_boards: { name: string; updated_at: string } }
}

function decodeState(state: string, id: string, updated: number) {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, fromBase64(state), remoteEdit)
    return readDocument(doc, id, updated)
  } finally { doc.destroy() }
}

export async function loadBoardFile(id: string, signal?: AbortSignal) {
  const row = await fetchState(id, signal)
  return { ...decodeState(row.state, id, Date.parse(row.vj_boards.updated_at)), name: row.vj_boards.name }
}

export async function loadCollection(library: Library, folder?: Folder) {
  const items = folder ? library.subTree(folder) : library.live
  const files: DesignFile[] = []
  for (const item of items.filter(isFile)) files.push(await loadBoardFile(item.id))
  return indexLibrary(items.map(metadata), files)
}

export async function listVersions(id: string): Promise<VersionInfo[]> {
  const rows = await readRows((from, to) => requireClient().from('vj_versions').select('id,name,saved_at')
    .eq('board_id', id).order('saved_at', { ascending: false }).order('id').range(from, to))
  return rows.map(row => ({ id: row.id as string, fileId: id, name: row.name as string, date: Date.parse(row.saved_at as string) }))
}

export async function loadVersion(version: VersionInfo): Promise<Revision> {
  const { data, error } = await requireClient().from('vj_versions').select('state')
    .eq('id', version.id).eq('board_id', version.fileId).single()
  if (error) throw error
  return { ...version, document: decodeState(data.state, version.fileId, version.date) }
}

export function outline(file: DesignFile) { return file.pages.slice(0, 1000).map(page => page.name.slice(0, 140)) }

function payload(file: DesignFile, state = encodeDocument(file)) {
  if (state.length > 25000000) throw Error('This board is too large to save. Reduce the size of its images and try again.')
  return { id: file.id, name: file.name.trim().slice(0, 140) || 'Untitled', kind: fileKind(file), outline: outline(file), state }
}

async function boardUpdate(changes: Changes) {
  const id = changes.rename?.id ?? changes.restore?.fileId
  if (!id) return []
  const row = await fetchState(id)
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, fromBase64(row.state), remoteEdit)
    const before = readDocument(doc, id, Date.parse(row.vj_boards.updated_at))
    const next = { ...(changes.restore?.document ?? before), id, name: changes.rename?.name ?? before.name }
    applyDocument(doc, before, next)
    return [{ ...payload(next, toBase64(Y.encodeStateAsUpdate(doc))), revision: row.revision,
      checkpoint: changes.restore ? uid() : null }]
  } finally { doc.destroy() }
}

function entryChanges(entries: Entry[], previous: Entry[]) {
  const baseline = new Map(previous.map(entry => [entry.id, entry]))
  return entries.map(entry => {
    const current = baseline.get(entry.id)
    if (!current) return { entry }
    const keys = new Set([...Object.keys(current), ...Object.keys(entry)] as (keyof Entry)[])
    const patch = Object.fromEntries([...keys].filter(key => entry[key] !== current[key]).map(key => [key, entry[key] ?? null]))
    return { entry, patch }
  })
}

export async function writeWorkspace(changes: Changes, session: Session, ifMissing = false, previous: Entry[] = []) {
  const boards = [...(changes.documents ?? []).map(file => payload(file)), ...await boardUpdate(changes)]
  if ((await requireClient().auth.getSession()).data.session?.user.id !== session.user.id) {
    throw Error('Your session changed. Sign in again and retry.')
  }
  const { error } = await requireClient().rpc('vj_write_library', {
    p_entries: entryChanges(changes.entries ?? [], previous), p_boards: boards, p_purge: changes.purge ?? [],
    p_if_missing: ifMissing, p_display: displayName(session),
    p_versions: (changes.versions ?? []).map(version => ({
      id: version.id, board: version.fileId, name: version.name,
      date: new Date(version.date).toISOString(), state: payload(version.document).state,
    })),
  })
  if (error) throw error
}
