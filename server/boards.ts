import * as Y from 'yjs'
import { z } from 'zod'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Artwork, textHeight } from '../src/Scene.js'
import { applyDocument, fromBase64, readDocument, toBase64 } from '../src/cloud/document.js'
import { issuer } from '../src/cloud/mcpOAuth.js'
import { syncConnectors } from '../src/connectors.js'
import { applyLayouts, isTextLayer, makeFile, makeNode, makePage, sceneIndex, selectionBounds, stickySize,
  type DesignFile, type Page, type SceneNode } from '../src/model.js'
import { decodeDesign } from '../src/storage.js'
import { rpc } from './db.js'

export type Summary = { id: string; revision: number; name: string; kind: 'jam' | 'design'; updated: string; editable: boolean }
type Row = Summary & { state: string }
type Saved = Pick<Summary, 'id' | 'revision'>
export type RequestOp = <T>(op: string, data?: object) => Promise<T>
export const boardUrl = (id: string) => issuer + '/#/file/' + id
export const conflict = 'The board changed. Read it again and reapply your changes to the latest revision.'

export function client(token: string): RequestOp {
  return async <T>(op: string, data: object = {}) => {
    const result = await rpc<T & { error?: string }>('request', { p_token: token, p_op: op, p_data: data })
    if (result.error === 'unauthorized') throw Error('Reconnect Vectorjam.')
    if (result.error === 'conflict') throw Error(conflict)
    if (result.error) throw Error('This connection does not have permission for that action.')
    return result
  }
}

export function findPage(file: DesignFile, id?: string) {
  const page = id ? file.pages.find(item => item.id === id) : file.pages[0]
  if (!page) throw Error('Unknown page. Call get_board for the page IDs.')
  return page
}

export async function withBoard<T>(call: RequestOp, id: string, fn: (file: DesignFile, row: Summary, doc: Y.Doc) => T | Promise<T>) {
  const { state, ...row } = await call<Row>('read', { id })
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, fromBase64(state))
    const file = readDocument(doc, id, Date.parse(row.updated))
    file.name = row.name
    file.kind = row.kind
    return await fn(file, row, doc)
  } finally { doc.destroy() }
}

export const key = z.string().regex(/^[\w-]{1,100}$/)
const coordinate = z.number().min(-1e6).max(1e6)
const dimension = z.number().min(1).max(100000)
const color = z.string().regex(/^#[\da-fA-F]{6}$/)
export const title = z.string().trim().min(1).max(140)
const text = z.string().max(50000)
const props = {
  name: title.optional(), text: text.optional(), x: coordinate.optional(), y: coordinate.optional(),
  w: dimension.optional(), h: dimension.optional(), fill: color.optional(), stroke: color.optional(),
  strokeWidth: z.number().min(0).max(5000).optional(), radius: z.number().min(0).max(50000).optional(),
  fontSize: z.number().min(4).max(500).optional(), textDirection: z.enum(['auto','ltr','rtl']).optional(),
  textAlign: z.enum(['start','center','end']).optional(),
}
export const note = z.strictObject({ text, x: coordinate.optional(), y: coordinate.optional(), fill: color.optional(), w: dimension.optional() })
export const layer = z.strictObject({ ...props, type: z.enum(['sticky','text','rect','ellipse','frame','section']),
  ref: key.optional().describe('Temporary identifier for later parents or connectors in this call.'),
  parent: key.optional().describe('Frame or section ID or ref. Positions are relative to this parent.'),
})
export const link = z.strictObject({ from: key, to: key, route: z.enum(['straight','curve','elbow']).optional(), stroke: color.optional() })
export const change = z.strictObject({ id: key, ...props })
type Batch = {
  nodes?: z.infer<typeof layer>[]; connections?: z.infer<typeof link>[]; changes?: z.infer<typeof change>[]
}

function edit(page: Page, batch: Batch) {
  const refs = new Map<string,string>()
  const resolve = (id: string) => refs.get(id) ?? id
  const created: { id: string; type: string; ref?: string }[] = []
  const index = sceneIndex(page.nodes)
  function sizeText(node: SceneNode) {
    if (isTextLayer(node)) node.h = textHeight(node)
  }
  for (const { id, ...fields } of batch.changes ?? []) {
    const item = index.get(id)
    if (!item?.editable || !item.visible || item.node.type === 'connector') throw Error('Unknown, locked, hidden or connector layer: ' + id)
    if (fields.text !== undefined && !isTextLayer(item.node)) throw Error('Only sticky notes and text layers accept text.')
    if (!Object.keys(fields).length) throw Error('Supply at least one changed property.')
    Object.assign(item.node, fields)
    if (item.node.type === 'sticky' && fields.h !== undefined) item.node.noteMinHeight = fields.h
    sizeText(item.node)
  }
  const bottom = page.nodes.reduce((max,n) => Math.max(max,n.y+n.h+40),0)
  let cursorX = 0, cursorY = bottom, rowHeight = 0
  const parents = new Map<string,SceneNode>()
  for (const { type, ref, parent, ...fields } of batch.nodes ?? []) {
    if (ref && (refs.has(ref) || index.has(ref))) throw Error('Duplicate ref: ' + ref)
    const existing = parent ? index.get(resolve(parent)) : undefined
    const container = parent ? parents.get(resolve(parent)) ?? (existing?.editable && existing.visible ? existing.node : undefined) : undefined
    if (parent && (!container || !['section','frame'].includes(container.type))) throw Error('Invalid parent: ' + parent)
    if (fields.text !== undefined && type !== 'sticky' && type !== 'text') throw Error('Use a text or sticky layer for text.')
    const w = fields.w ?? (type === 'frame' ? 800 : stickySize.w)
    const h = fields.h ?? (type === 'frame' ? 600 : type === 'text' ? 32 : stickySize.h)
    if (cursorX + w > 1500 && cursorX) { cursorY += rowHeight+36; cursorX = rowHeight = 0 }
    const node = makeNode(type, { x: fields.x ?? (parent ? 0 : cursorX), y: fields.y ?? (parent ? 0 : cursorY), w, h }, {
      ...(type === 'frame' || type === 'section' ? { children: [] } : {}),
      ...(type === 'sticky' ? { author: 'AI', noteMinHeight: h } : {}), ...fields,
    })
    sizeText(node)
    if (!parent) { cursorX += w+36; rowHeight = Math.max(rowHeight,node.h) }
    if (container) (container.children ??= []).push(node)
    else page.nodes.push(node)
    parents.set(node.id,node)
    if (ref) refs.set(ref,node.id)
    created.push({ id: node.id, type, ref })
  }
  applyLayouts(page.nodes)
  const located = sceneIndex(page.nodes)
  for (const edge of batch.connections ?? []) {
    const from = resolve(edge.from), to = resolve(edge.to)
    if (from === to || [from,to].some(id => {
      const entry = located.get(id)
      return !entry?.visible || !entry.editable || entry.node.type === 'connector'
    })) throw Error('Connect two different visible, unlocked layers on this page.')
    const node = makeNode('connector', { x: 0, y: 0, w: 1, h: 1 }, {
      fill: 'none', stroke: edge.stroke ?? '#333333', strokeWidth: 2,
      connector: { route: edge.route ?? 'elbow', start: { target: from, x: 0, y: 0 }, end: { target: to, x: 0, y: 0 } },
    })
    page.nodes.push(node)
    created.push({ id: node.id, type: node.type })
  }
  syncConnectors(sceneIndex(page.nodes))
  return created
}

async function persist(call: RequestOp, doc: Y.Doc, file: DesignFile, before: DesignFile | null, revision?: number) {
  // Enforce the same file format and layer budget as the editor before writing anything.
  decodeDesign(file,true)
  applyDocument(doc,before,file)
  const state = toBase64(Y.encodeStateAsUpdate(doc))
  if (state.length > 25000000) throw Error('This change exceeds the board storage size.')
  const saved = await call<Saved>(before ? 'save' : 'create', {
    id: file.id, revision, name: file.name, kind: file.kind, state,
    outline: file.pages.slice(0,1000).map(page => page.name.slice(0,140)),
  })
  return { ...saved, url: boardUrl(saved.id) }
}

export async function createBoard(call: RequestOp, input: Batch & { name: string; kind?: 'jam' | 'design'; pageName?: string }) {
  const doc = new Y.Doc()
  try {
    const file = makeFile(input.name)
    file.kind = input.kind ?? 'jam'
    const page = file.pages[0]
    page.name = input.pageName ?? (file.kind === 'jam' ? 'Page 1' : 'Design')
    const created = edit(page,input)
    return { ...await persist(call, doc, file, null), pageId: page.id, created }
  } finally { doc.destroy() }
}

export function editBoard(call: RequestOp, input: Batch & { boardId: string; revision: number; pageId?: string; newPage?: string }) {
  return withBoard(call, input.boardId, async (before,row,doc) => {
    if (!row.editable) throw Error('This board is read-only.')
    if (row.revision !== input.revision) throw Error(conflict)
    const file = structuredClone(before)
    const page = input.newPage ? makePage(input.newPage) : findPage(file,input.pageId)
    if (input.newPage) file.pages.push(page)
    const created = edit(page,input)
    if (!input.newPage && !created.length && !input.changes?.length) throw Error('No changes supplied.')
    return { ...await persist(call,doc,file,before,row.revision), pageId: page.id, created }
  })
}

export function renderSvg(file: DesignFile, page: Page, nodeId?: string) {
  const entries = [...sceneIndex(page.nodes).values()].filter(entry => entry.visible && (!nodeId || entry.node.id === nodeId))
  if (!entries.length) throw Error('No visible artwork in this selection.')
  const components = new Map<string,SceneNode>()
  for (const sheet of file.pages) for (const { node } of sceneIndex(sheet.nodes).values()) {
    if (node.type === 'component') components.set(node.id,node)
  }
  const { x,y,w,h } = selectionBounds(entries)
  const viewBox = [x-12,y-12,w+24,h+24].join(' ')
  const artwork = createElement(Artwork, { nodes: page.nodes, components, scope: 'vj' })
  const svg = renderToStaticMarkup(createElement('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox },artwork))
  if (Buffer.byteLength(svg) > 2_500_000) throw Error('SVG too large. Use get_design_context to inspect layers.')
  return svg
}
