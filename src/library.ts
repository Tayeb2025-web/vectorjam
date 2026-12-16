import { uid, type DesignFile } from './model.js'

export type FileKind = 'jam' | 'design'
type Place = { id: string; parent?: string; created: number; starred?: boolean; trashed?: number; received?: boolean }
export type Folder = Place & { type: 'folder'; name: string; updated: number; color: string }
export type FileEntry = Place & { type: 'file'; viewed?: number; hidden?: boolean }
export type Entry = Folder | FileEntry
export type FileItem = FileEntry & { file: DesignFile; name: string; updated: number }
export type Item = Folder | FileItem
export type Revision = { id: string; fileId: string; date: number; name: string; document: DesignFile }
export type Changes = {
  entries?: Entry[]
  documents?: DesignFile[]
  purge?: string[]
  versions?: Revision[]
  rename?: { id: string; name: string }
  restore?: Revision
}
export type Section = 'recents' | 'drafts' | 'folders' | 'folder' | 'starred' | 'trash' | 'resources' | 'all' | 'shared-files' | 'shared-folders' | 'admin'
export type Route = { section: Section; id?: string }
export const colors = { Blue: '#709ce2', Violet: '#9976dc', Pink: '#e883ab', Coral: '#f07e61', Gold: '#efb441', Green: '#5fb897', Gray: '#a5b1c4' }
export const isFolder = (item: Item): item is Folder => item.type === 'folder'
export const isFile = (item: Item): item is FileItem => item.type === 'file'
export const fileKind = (file: DesignFile): FileKind => file.kind ?? (file.pages.some(page => page.nodes.some(node => node.type === 'frame' || node.type === 'component')) ? 'design' : 'jam')

export function newFolder(name: string, parent?: string, color: string = colors.Blue): Folder {
  return { id: uid(), type: 'folder', name, parent, created: Date.now(), updated: Date.now(), color }
}

export function fileEntry(file: DesignFile, parent?: string): FileEntry {
  return { type: 'file', id: file.id, created: file.updated, parent }
}

export function revision(document: DesignFile, name: string): Revision {
  return { id: uid(), fileId: document.id, date: Date.now(), name, document }
}

// Document contents stay in the original store. Never include them in navigation metadata.
export function metadata(item: FileItem): FileEntry
export function metadata(item: Item): Entry
export function metadata(item: Item): Entry {
  if (isFolder(item)) return item
  const { id, created, parent, starred, trashed, viewed, hidden, received } = item
  return { id, type: 'file', created, parent, starred, trashed, viewed, hidden, received }
}

export function mergeById<T extends { id: string }>(existing: T[], updates: T[] = [], purge: string[] = []) {
  if (!updates.length && !purge.length) return existing
  const replaced = new Set([...purge, ...updates.map(item => item.id)])
  return [...existing.filter(item => !replaced.has(item.id)), ...updates]
}

export function indexLibrary(entries: Entry[], documents: DesignFile[]) {
  const folders = entries.filter((entry): entry is Folder => entry.type === 'folder')
  const byId = new Map(folders.map(folder => [folder.id, folder]))
  const info = new Map(entries.map(item => [item.id, item]))
  const files: FileItem[] = documents.map(file => {
    const stored = info.get(file.id)
    const place = stored?.type === 'file' ? stored : fileEntry(file)
    return { ...place, name: file.name, updated: file.updated, file }
  })
  function parents(item: Item) {
    const trail: Folder[] = []
    const visited = new Set([item.id])
    let parent = byId.get(item.parent ?? '')
    while (parent && !visited.has(parent.id)) {
      visited.add(parent.id)
      trail.push(parent)
      parent = byId.get(parent.parent ?? '')
    }
    return trail.reverse()
  }
  const all: Item[] = [...folders, ...files]
  const live: Item[] = []
  const trash: Item[] = []
  const children = new Map<string, Item[]>()
  const modified = new Map<string, number>()
  for (const item of all) {
    if (item.parent) {
      const list = children.get(item.parent) ?? []
      list.push(item)
      children.set(item.parent, list)
    }
    // A trashed folder owns its subtree. Restoring it leaves previously trashed children alone.
    const trail = parents(item)
    if (trail.some(parent => parent.trashed)) continue
    if (item.trashed) { trash.push(item); continue }
    live.push(item)
    for (const folder of trail) modified.set(folder.id, Math.max(modified.get(folder.id) ?? 0, item.updated))
  }
  const lastEdit = (item: Item) => Math.max(item.updated, modified.get(item.id) ?? 0)
  const subTree = (item: Item, includeTrash = false) => {
    const nodes = [item]
    const seen = new Set([item.id])
    for (const node of nodes) {
      for (const child of children.get(node.id) ?? []) {
        if (seen.has(child.id) || (!includeTrash && child.trashed)) continue
        seen.add(child.id)
        nodes.push(child)
      }
    }
    return nodes
  }
  const locations = live.filter(isFolder)
  return { live, trash, locations, byId, parents, lastEdit, subTree, children }
}

export type Library = ReturnType<typeof indexLibrary>

export function moveEntries(items: Item[], destination: Folder | undefined, library: Library) {
  const ids = new Set(items.map(item => item.id))
  if (destination && [destination, ...library.parents(destination)].some(item => ids.has(item.id))) {
    throw Error('A folder cannot go inside itself or its subfolders.')
  }
  const entries = new Map<string, Entry>()
  const updated = Date.now()
  for (const item of items) {
    if (item.parent === destination?.id || library.parents(item).some(folder => ids.has(folder.id))) continue
    const previous = library.byId.get(item.parent ?? '')
    if (previous) entries.set(previous.id, { ...previous, updated })
    entries.set(item.id, { ...metadata(item), parent: destination?.id })
  }
  if (entries.size && destination) entries.set(destination.id, { ...destination, updated })
  return [...entries.values()]
}

export function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u064b-\u065f\u200c\s]/g, '')
}

export function routeFromHash(): Route {
  const [, section, id] = location.hash.split('/')
  switch (section) {
    case 'folder': return { section, id }
    case 'admin': case 'shared-files': case 'shared-folders':
    case 'drafts': case 'all': case 'trash': case 'resources': case 'starred': case 'folders': return { section }
    default: return { section: 'recents' }
  }
}

export function goTo(path: string) {
  location.hash = '/' + path
}
