import { syncConnectors } from './connectors'
import { fileEntry, newFolder, type Changes, type Entry, type Revision } from './library'
import { createJam, createSample } from './sample'
import { readCells } from './tables'
import { angle, applyLayouts, clamp, fonts, isTextLayer, makeNode, sceneIndex, stickyColors, uid, type ConnectorEnd, type DesignFile, type Layout, type NodeType, type Page, type SceneNode, type Vertex } from './model'

// Use the original storage keys so existing projects and preferences still load.
const activeKey = 'vectorroom:last-file'
const recoveryKey = 'vectorjam:pending-edit'
const storeName = 'designs'
let connection: Promise<IDBDatabase> | undefined

function database(blocked?: () => void) {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('vectorroom', 2)
    request.onupgradeneeded = event => {
      const db = request.result
      const entries = db.createObjectStore('entries', { keyPath: 'id' })
      db.createObjectStore('versions', { keyPath: 'id' }).createIndex('fileId', 'fileId')
      const team = { ...newFolder('Team folder'), starred: true }
      entries.add(team)
      if (!event.oldVersion) {
        const documents = db.createObjectStore(storeName, { keyPath: 'id' })
        const design = createSample().file
        const jam = createJam()
        documents.add(jam)
        documents.add(design)
        entries.add(fileEntry(jam, team.id))
        entries.add(fileEntry(design))
      } else {
        // Existing projects become Drafts without changing any pages, nodes or IDs.
        const cursor = request.transaction!.objectStore(storeName).openCursor()
        cursor.onsuccess = () => {
          const row = cursor.result
          if (!row) return
          entries.add(fileEntry(row.value))
          row.continue()
        }
      }
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); connection = undefined }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => blocked?.()
  })
  return connection
}

function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function readLibrary(blocked?: () => void) {
  const db = await database(blocked)
  const tx = db.transaction([storeName, 'entries'])
  const [files, entries] = await Promise.all([
    read<DesignFile[]>(tx.objectStore(storeName).getAll()),
    read<Entry[]>(tx.objectStore('entries').getAll()),
  ])
  return { files, entries }
}

export async function readVersions(id: string): Promise<Revision[]> {
  const db = await database()
  const versions = await read<Revision[]>(db.transaction('versions').objectStore('versions').index('fileId').getAll(id))
  return versions.sort((a, b) => b.date - a.date)
}

// Keep imports, folder operations and restores atomic, including quota failures.
export async function writeLibrary({ entries, documents, versions, purge }: Changes) {
  const db = await database()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction([storeName, 'entries', 'versions'], 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    try {
      for (const entry of entries ?? []) tx.objectStore('entries').put(entry)
      for (const file of documents ?? []) tx.objectStore(storeName).put(file)
      for (const version of versions ?? []) tx.objectStore('versions').add(version)
      for (const id of purge ?? []) {
        tx.objectStore('entries').delete(id)
        tx.objectStore(storeName).delete(id)
        const store = tx.objectStore('versions')
        const cursor = store.index('fileId').openKeyCursor(id)
        cursor.onsuccess = () => {
          const key = cursor.result
          if (!key) return
          store.delete(key.primaryKey)
          key.continue()
        }
      }
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}

export function saveFile(file: DesignFile) {
  return writeLibrary({ documents: [file] })
}

export function rememberFile(id?: string) {
  try {
    if (id) localStorage.setItem(activeKey, id)
    return localStorage.getItem(activeKey)
  } catch { return null }
}

export function rememberPage(file: string, page?: string) {
  try {
    const key = `vectorroom:page:${file}`
    if (page) localStorage.setItem(key, page)
    return localStorage.getItem(key)
  } catch { return null }
}

// Keep the point in board coordinates so a larger window reveals more of the same scene.
export function pageCamera(key: string, value?: { x: number; y: number; zoom: number }) {
  try {
    const name = 'vectorjam:camera:' + key
    if (value) { localStorage.setItem(name, JSON.stringify(value)); return }
    const saved = JSON.parse(localStorage.getItem(name) ?? 'null')
    if (saved && [saved.x, saved.y, saved.zoom].every(Number.isFinite) && saved.zoom >= .05 && saved.zoom <= 16) {
      return { x: Number(saved.x), y: Number(saved.y), zoom: Number(saved.zoom) }
    }
  } catch { /* Private windows can still fit the page. */ }
}

// A reload can close the document before IndexedDB finishes the last edit.
// Keep only that one layer in this tab and never overwrite a newer saved revision.
export function recordPendingEdit(before: DesignFile, after: DesignFile, pageId: string, id: string) {
  const page = after.pages.find(item => item.id === pageId)
  const node = page && sceneIndex(page.nodes).get(id)?.node
  if (!node || before === after || (!isTextLayer(node) && !node.cells)) return
  try {
    sessionStorage.setItem(recoveryKey, JSON.stringify({ file: before.id, revision: before.updated, pageId, node }))
  } catch { /* The normal IndexedDB write is already in progress. */ }
}

export function recoverPendingEdit(files: DesignFile[]) {
  try {
    const value = sessionStorage.getItem(recoveryKey)
    if (!value) return
    sessionStorage.removeItem(recoveryKey)
    const record = JSON.parse(value)
    const file = files.find(item => item.id === record.file && item.updated === record.revision)
    const page = file?.pages.find(item => item.id === record.pageId)
    if (!file || !page) return
    const [edited] = decodeNodes([record.node])
    const index = sceneIndex(page.nodes)
    const entry = index.get(edited.id)
    if (!entry?.editable || entry.node.type !== edited.type || (!isTextLayer(edited) && !edited.cells)) return
    entry.siblings[entry.siblings.indexOf(entry.node)] = edited
    applyLayouts(page.nodes)
    syncConnectors(sceneIndex(page.nodes))
    file.updated = Date.now()
    return file
  } catch { /* Unreadable drafts must not prevent the saved project from opening. */ }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const string = (value: unknown, fallback = '', max = 140) => typeof value === 'string' ? value.slice(0, max) : fallback
const number = (value: unknown, fallback: number, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback
const color = (value: unknown, fallback = 'none') => typeof value === 'string' && /^(#[0-9a-f]{6}|none)$/i.test(value) ? value : fallback
const idValue = (value: unknown) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value) ? value : undefined
const types = new Set<NodeType>(['frame', 'section', 'group', 'rect', 'ellipse', 'line', 'connector', 'text', 'sticky', 'vector', 'image', 'component', 'instance', 'table'])
const imagePattern = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp|svg\+xml);base64,[a-z0-9+/=]+$/i

function readLayout(value: unknown): Layout | undefined {
  if (!isObject(value)) return
  return {
    direction: value.direction === 'horizontal' ? 'horizontal' : 'vertical',
    gap: number(value.gap, 12, 0, 5000), padding: number(value.padding, 12, 0, 5000),
    align: value.align === 'center' || value.align === 'end' ? value.align : 'start', hug: value.hug === true,
  }
}

function readVertex(value: unknown): Vertex[] {
  if (!isObject(value)) return []
  const point = (item: Record<string, unknown>) => ({ x: number(item.x, 0, -1e6, 1e6), y: number(item.y, 0, -1e6, 1e6) })
  return [{ ...point(value), in: isObject(value.in) ? point(value.in) : undefined, out: isObject(value.out) ? point(value.out) : undefined }]
}

function readConnectorEnd(value: unknown): ConnectorEnd {
  if (!isObject(value)) throw Error('The file contains an invalid connector endpoint.')
  const side = value.side
  return { x: number(value.x, 0, -1e6, 1e6), y: number(value.y, 0, -1e6, 1e6), target: idValue(value.target),
    side: side === 'top' || side === 'right' || side === 'bottom' || side === 'left' ? side : undefined }
}

function decodeNodes(source: unknown[], used = new Set<string>(), limit = { remaining: 15000 }, depth = 0): SceneNode[] {
  if (depth > 40) throw Error('This file has too many levels of nested layers.')
  return source.map(value => {
    if (!isObject(value) || !types.has(value.type as NodeType)) throw Error('The file contains an unsupported layer.')
    if (--limit.remaining < 0) throw Error('This file contains more than 15,000 layers.')
    const id = idValue(value.id)
    if (!id || used.has(id)) throw Error('This file contains invalid or repeated layer IDs.')
    used.add(id)
    const type = value.type as NodeType
    const sticky = type === 'sticky'
    const node = makeNode(type, {
      x: number(value.x, 0, -1e6, 1e6), y: number(value.y, 0, -1e6, 1e6),
      w: number(value.w, 1, 1, 1e5), h: number(value.h, 1, 1, 1e5),
    }, {
      id, name: string(value.name, type), rotation: angle(number(value.rotation, 0, -1e6, 1e6)),
      opacity: number(value.opacity, 1, 0, 1), visible: value.visible !== false, locked: value.locked === true,
      fill: color(value.fill, sticky ? stickyColors[0].fill : 'none'), fillEnd: color(value.fillEnd) === 'none' ? undefined : color(value.fillEnd),
      stroke: color(value.stroke), strokeWidth: number(value.strokeWidth, 1, 0, 5000),
      radius: number(value.radius, sticky ? 5 : 0, 0, 50000), shadow: typeof value.shadow === 'boolean' ? value.shadow : sticky, clip: value.clip === true,
      layout: readLayout(value.layout), link: idValue(value.link), sourceId: idValue(value.sourceId),
    })
    if (Array.isArray(value.children) && ['frame', 'section', 'group', 'component', 'instance'].includes(type)) node.children = decodeNodes(value.children, used, limit, depth + 1)
    if (isTextLayer(node)) Object.assign(node, {
      text: string(value.text, '', 50000), font: fonts.find(font => font === value.font) ?? 'Inter',
      fontSize: number(value.fontSize, node.fontSize ?? 24, 1, 4000), fontWeight: number(value.fontWeight, 400, 100, 900),
      lineHeight: number(value.lineHeight, 1.25, .5, 5), tracking: number(value.tracking, 0, -300, 1000),
      textAlign: value.textAlign === 'center' || value.textAlign === 'end' ? value.textAlign : 'start',
      textDirection: value.textDirection === 'rtl' || value.textDirection === 'ltr' ? value.textDirection : 'auto',
      strike: value.strike === true, author: sticky ? string(value.author, '', 40) : undefined,
    })
    if (sticky && typeof value.noteMinHeight === 'number' && Number.isFinite(value.noteMinHeight)) {
      node.noteMinHeight = number(value.noteMinHeight, node.h, 1, 1e5)
    }
    if (type === 'vector' || type === 'connector') {
      if (type === 'vector') node.points = Array.isArray(value.points) ? value.points.slice(0, 20000).flatMap(readVertex) : undefined
      const path = string(value.path, '', 920000)
      node.path = /^[MmZzLlHhVvCcSsQqTtAa0-9.\s,+eE-]*$/.test(path) ? path : undefined
      node.closed = value.closed === true
      node.pathSize = isObject(value.pathSize) ? { w: number(value.pathSize.w, node.w, 1, 1e5), h: number(value.pathSize.h, node.h, 1, 1e5) } : undefined
    }
    if (type === 'connector') {
      if (!isObject(value.connector)) throw Error('The file contains an invalid connector.')
      const { route, start, end } = value.connector
      node.connector = { route: route === 'curve' || route === 'straight' ? route : 'elbow', start: readConnectorEnd(start), end: readConnectorEnd(end) }
    }
    if (type === 'line') node.flipY = value.flipY === true
    if (type === 'table') {
      node.cells = readCells(value.cells)
      node.fontSize = number(value.fontSize, 16, 1, 4000)
      limit.remaining -= node.cells.length * node.cells[0].length
      if (limit.remaining < 0) throw Error('This file contains too many table cells.')
    }
    if (type === 'image') {
      if (typeof value.src === 'string' && value.src.length < 25000000 && imagePattern.test(value.src)) node.src = value.src
      node.imageFit = value.imageFit === 'contain' || value.imageFit === 'stretch' ? value.imageFit : 'cover'
    }
    return node
  })
}

export function parseDesign(input: string): DesignFile {
  let value: unknown
  try { value = JSON.parse(input) } catch { throw Error('This file is not a readable vectorjam document.') }
  return decodeDesign(value)
}

export function decodeDesign(value: unknown, preserveIds = false): DesignFile {
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.pages) || !value.pages.length) {
    throw Error('Choose a vectorjam document with at least one page.')
  }
  const used = new Set<string>()
  const limit = { remaining: 15000 }
  const pages: Page[] = value.pages.map(page => {
    if (!isObject(page) || !Array.isArray(page.nodes)) throw Error('The file contains an invalid page.')
    const nodes = decodeNodes(page.nodes, used, limit)
    applyLayouts(nodes)
    syncConnectors(sceneIndex(nodes))
    return { id: (preserveIds && idValue(page.id)) || uid(), name: string(page.name, 'Design'), nodes, start: idValue(page.start) }
  })
  const kind = value.kind === 'design' || value.kind === 'jam' ? value.kind : undefined
  return { version: 1, id: (preserveIds && idValue(value.id)) || uid(), kind, name: string(value.name, 'Imported design') || 'Imported design', updated: Date.now(), pages }
}

export function parseClipboard(value: string): SceneNode[] | undefined {
  try {
    const data: unknown = JSON.parse(value)
    if (isObject(data) && data.vectorroom === 1 && Array.isArray(data.layers)) return decodeNodes(data.layers)
  } catch { /* Plain text is handled by the editor. */ }
}

export async function importImage(file: File): Promise<{ src: string; w: number; h: number }> {
  if (file.size > 18 * 1024 * 1024) throw Error('Choose an image smaller than 18 MB.')
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(Error('The image could not be read.'))
    reader.readAsDataURL(file)
  })
  if (!imagePattern.test(src)) throw Error('Choose a PNG, JPG, SVG, GIF, AVIF, BMP, or WebP image.')
  const image = new Image()
  image.src = src
  try { await image.decode() } catch { throw Error('The image could not be decoded.') }
  return { src, w: image.naturalWidth, h: image.naturalHeight }
}
