import { downloadPortable, portableFile } from './export'
import { fileEntry, isFile, isFolder, newFolder, type Entry, type Folder, type Item, type Library } from './library'
import type { DesignFile } from './model'
import { decodeDesign } from './storage'

function collection(library: Library, folder?: Folder) {
  const items = folder ? library.subTree(folder) : library.live
  const folders = items.filter(isFolder).map(({ id, parent, name, color }) => ({
    id, parent: id === folder?.id ? undefined : parent, name, color,
  }))
  const files = items.filter(isFile).map(({ parent, file }) => ({ parent, file }))
  return { format: 'vectorjam-collection', version: 1, folders, files }
}

export function exportCollection(library: Library, folder?: Folder) {
  downloadPortable(portableFile(folder?.name ?? 'Vectorjam files', collection(library, folder)))
}

export function sharedCopy(library: Library, item: Item) {
  const content = isFolder(item) ? collection(library, item) : item.file
  return portableFile(item.name, { ...content, sharedCopy: true })
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

// Treat imports as copies. Only accept links to folders from this archive, never to existing local IDs.
export function importProjects(input: string, destination?: string, inbox = false): { documents: DesignFile[]; entries: Entry[] } {
  const value: unknown = JSON.parse(input)
  const received = inbox || (isObject(value) && value.sharedCopy === true)
  if (!isObject(value) || value.format !== 'vectorjam-collection') {
    const file = decodeDesign(value)
    return { documents: [file], entries: [{ ...fileEntry(file, destination), received }] }
  }
  const invalid = Error('This folder archive is incomplete or invalid.')
  if (value.version !== 1 || !Array.isArray(value.folders) || !Array.isArray(value.files)) throw invalid
  const entries: Entry[] = []
  const documents: DesignFile[] = []
  const folders = new Map<string, Folder>()
  function parent(id: unknown) {
    if (id == null) return destination
    if (typeof id !== 'string' || !folders.has(id)) throw invalid
    return folders.get(id)!.id
  }
  for (const item of value.folders) {
    if (!isObject(item) || typeof item.id !== 'string' || folders.has(item.id) || typeof item.name !== 'string') throw invalid
    const color = typeof item.color === 'string' && /^#[a-f0-9]{6}$/i.test(item.color) ? item.color : undefined
    const folder = newFolder(item.name.trim().slice(0, 140) || 'Untitled folder', undefined, color)
    folder.received = received && item.parent == null
    folders.set(item.id, folder)
    entries.push(folder)
  }
  for (const item of value.folders) folders.get(item.id)!.parent = parent(item.parent)
  const byId = new Map([...folders.values()].map(folder => [folder.id, folder]))
  const checked = new Set<string>()
  for (const folder of folders.values()) {
    const path = new Set<string>()
    let current: Folder | undefined = folder
    while (current && !checked.has(current.id)) {
      if (path.has(current.id)) throw invalid
      path.add(current.id)
      current = byId.get(current.parent ?? '')
    }
    for (const id of path) checked.add(id)
  }
  for (const item of value.files) {
    if (!isObject(item)) throw invalid
    const file = decodeDesign(item.file)
    documents.push(file)
    entries.push({ ...fileEntry(file, parent(item.parent)), received: received && item.parent == null })
  }
  if (!entries.length) throw invalid
  return { entries, documents }
}
