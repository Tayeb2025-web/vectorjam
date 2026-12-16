import * as Y from 'yjs'
import { type DesignFile, type SceneNode, type Page } from '../model.js'
import { decodeDesign } from '../storage.js'

export const localEdit = Symbol('local edit')
export const remoteEdit = Symbol('remote edit')
export const restoreEdit = Symbol('pending edit')

type Fields = Record<string, unknown>
type RecordMap = Y.Map<Y.Map<unknown>>

function flatten(file: DesignFile) {
  const pages = new Map<string, Fields>()
  const nodes = new Map<string, Fields>()
  function add(list: SceneNode[], page: string, parent: string) {
    list.forEach(({ id, children, ...fields }, rank) => {
      nodes.set(id, { ...fields, page, parent, rank, hasChildren: !!children })
      if (children) add(children, page, id)
    })
  }
  file.pages.forEach(({ id, nodes: layers, ...fields }, rank) => {
    pages.set(id, { ...fields, rank })
    add(layers, id, '')
  })
  return { pages, nodes }
}

function equal(a: unknown, b: unknown) {
  return a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))
}

function writeRecord(record: Y.Map<unknown>, next: Fields, previous: Fields = {}) {
  for (const key of new Set([...Object.keys(next), ...Object.keys(previous)])) {
    if (equal(previous[key], next[key])) continue
    const value = next[key]
    if (value === undefined) record.delete(key)
    else record.set(key, value)
  }
}

function reconcile(map: RecordMap, previous: Map<string, Fields>, next: Map<string, Fields>) {
  for (const id of previous.keys()) if (!next.has(id)) map.delete(id)
  for (const [id, fields] of next) {
    const before = previous.get(id)
    let record = map.get(id)
    if (!record) {
      // A remote deletion of an existing layer wins over edits made before it was received.
      if (before) continue
      record = new Y.Map()
      map.set(id, record)
    }
    writeRecord(record, fields, before)
  }
}

export function applyDocument(doc: Y.Doc, before: DesignFile | null, after: DesignFile) {
  const next = flatten(after)
  const previous = before ? flatten(before) : { nodes: new Map<string, Fields>(), pages: new Map<string, Fields>() }
  doc.transact(() => {
    writeRecord(doc.getMap('file'), { name: after.name, kind: after.kind }, { name: before?.name, kind: before?.kind })
    reconcile(doc.getMap('pages'), previous.pages, next.pages)
    reconcile(doc.getMap('layers'), previous.nodes, next.nodes)
  }, localEdit)
}

export function readDocument(doc: Y.Doc, id: string, updated: number): DesignFile {
  const file = doc.getMap('file').toJSON()
  const pages = doc.getMap<Y.Map<unknown>>('pages')
  const nodes = doc.getMap<Y.Map<unknown>>('layers')
  const rank = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0
  const ordered = (map: RecordMap) => Array.from(map.entries()).sort((a, b) =>
    rank(a[1].get('rank')) - rank(b[1].get('rank')) || a[0].localeCompare(b[0]))
  const result = new Map<string, Page>()
  for (const [key, value] of ordered(pages)) {
    result.set(key, { id: key, name: String(value.get('name') ?? 'Page'), start: value.get('start') as string | undefined, nodes: [] })
  }
  const candidates: Array<{ page: Page; parent: unknown; node: SceneNode }> = []
  const byId = new Map<string, typeof candidates[number]>()
  for (const [key, value] of ordered(nodes)) {
    const { page, parent, rank: order, hasChildren, ...fields } = value.toJSON()
    const sheet = result.get(String(page))
    if (!sheet) continue
    const node = { ...fields, id: key, children: hasChildren ? [] : undefined } as SceneNode
    const record = { page: sheet, parent, node }
    candidates.push(record)
    byId.set(key, record)
  }
  function createsCycle(id: string, parent: unknown) {
    const seen = new Set([id])
    while (typeof parent === 'string' && parent) {
      if (seen.has(parent) || seen.size >= 24) return true
      seen.add(parent)
      parent = byId.get(parent)?.parent
    }
    return false
  }
  for (const item of candidates) {
    const parent = byId.get(String(item.parent))
    const nested = parent?.page === item.page && !createsCycle(item.node.id, item.parent)
    if (nested && parent.node.children) parent.node.children.push(item.node)
    else item.page.nodes.push(item.node)
  }
  const documents = Array.from(result.values())
  if (!documents.length) documents.push({ id: id + '-page', name: 'Page 1', nodes: [] })
  return { ...decodeDesign({ ...file, version: 1, id, pages: documents }, true), updated }
}

export function fromBase64(encoded: string) {
  const bytes = atob(encoded)
  return Uint8Array.from(bytes, character => character.charCodeAt(0))
}

export function toBase64(bytes: Uint8Array) {
  let buffer = ''
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    buffer += String.fromCharCode(...bytes.subarray(offset, offset + 16384))
  }
  return btoa(buffer)
}

export function encodeDocument(file: DesignFile) {
  const doc = new Y.Doc()
  applyDocument(doc, null, file)
  const encoded = toBase64(Y.encodeStateAsUpdate(doc))
  doc.destroy()
  return encoded
}
