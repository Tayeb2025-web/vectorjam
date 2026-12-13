import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type Ref } from 'react'
import { CanvasDock, type CanvasMenu } from './CanvasDock'
import type { RemoteCursor } from './cloud/room'
import { pageCamera } from './storage'
import { shapes, stamps, symbolNode } from './symbols'
import { connectorContainer, connectorEndAt, connectorEndPoint, placeConnector, syncConnectors } from './connectors'
import { brushes, freehandNode, freehandPath, type Brush, type BrushSettings, type Ink } from './freehand'
import { Artwork, contrastingInk, fitTableRows, noteMinHeight, textHeight, textInset, textPaint, textStyle } from './Scene'
import { defaultTable, tableNode } from './tables'
import { TableTools, type ActiveCell } from './TableTools'
import { TextToolbar, boldWeight, type TextPatch } from './TextToolbar'
import { angle, applyLayouts, boardFrames, boundingBox, boundsOf, clamp, clone, collectSectionContents, containerAt, contains, corners, fitSectionToNotes, intersects, inverse, isCanvasContainer, isTextLayer, makeNode, moveWorld, multiply, nodeMatrix, regularName, relocate, relocateVertex, round, scaleChildren, sceneIndex, selectionBounds, selectionEntries, stickyColors, stickySize, transform, vectorNode, vectorPath, type Box, type ConnectorEnd, type ConnectorRoute, type Located, type Page, type Point, type SceneNode, type Tool, type Vertex } from './model'

type View = Point & { zoom: number }
type Grip = 'nw' | 'ne' | 'se' | 'sw' | 'w' | 'e'
type Guide = { axis: 'x' | 'y'; value: number }
type TextEdit = { id: string; patch: TextPatch }
export type TextPreview = Pick<SceneNode, 'id' | 'h' | 'fill' | 'fillEnd' | 'fontSize' | 'fontWeight' | 'textAlign'>
type Drag =
  | { kind: 'pan'; last: Point }
  | { kind: 'area'; start: Point; additive: boolean; original: string[] }
  | { kind: 'draw'; tool: Exclude<Tool, 'select' | 'hand' | 'pen' | 'freehand' | 'eraser' | 'connector'>; start: Point; parent?: string }
  | { kind: 'connect'; pointerId: number; origin: Point; fixed: ConnectorEnd; moving: 'start' | 'end'; id?: string }
  | { kind: 'freehand'; pointerId: number; brush: Brush; points: Point[]; ink: Ink; parent?: string }
  | { kind: 'erase'; pointerId: number; last: Point; removed: Set<string> }
  | { kind: 'move'; start: Point; ids: string[] }
  | { kind: 'size'; start: Point; id: string; grip: Grip; noteMinHeight?: number }
  | { kind: 'rotate'; start: Point; id: string }
  | { kind: 'pen'; start: Point; index: number }
  | { kind: 'vertex'; id: string; index: number; part: 'anchor' | 'in' | 'out' }

export type CanvasControl = {
  fit: (selectionOnly?: boolean) => void
  zoom: (scale: number) => void
  center: () => Point
  editText: (id: string) => void
  finishActive: (cancel: boolean) => boolean
  isEditing: () => boolean
}

type Props = {
  readOnly?: boolean
  cursors?: RemoteCursor[]
  onCursor?: (point: Point | null) => void
  control: Ref<CanvasControl>
  cameraKey: string
  spotlight?: { id: string }
  onFocused: () => void
  page: Page
  components: Map<string, SceneNode>
  canvasInk: string
  selection: string[]
  onSelect: (ids: string[]) => void
  tool: Tool
  onTool: (tool: Tool) => void
  onCommit: (nodes: SceneNode[], selection?: string[]) => void
  onTextPreview: (preview?: TextPreview) => void
  onImage: () => void
  onDropImages: (files: File[], point: Point) => void
  onContext: (point: Point, layer?: string) => void
  onRename: (id: string) => void
  prototype: boolean
  rulers: boolean
  onRulers: (value: boolean) => void
  snap: boolean
  onSnap: (value: boolean) => void
}

const grips: Grip[] = ['nw', 'ne', 'se', 'sw']
const midpoint = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })
const delta = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const cleanBox = (box: Box): Box => ({ x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h) })
const bottomInset = (width: number) => width <= 820 ? 112 : 76
const gridSpacing = 10
const minimumGridPitch = 8
const wheelZoomSensitivity = .006

function lastPaper() {
  try {
    const saved = localStorage.getItem('vectorjam:paper')
    return stickyColors.find(color => color.fill === saved)?.fill ?? stickyColors[0].fill
  } catch { return stickyColors[0].fill }
}

function canConnect(node: SceneNode) {
  return node.type !== 'connector' && node.type !== 'line' && node.type !== 'section' && (node.type !== 'vector' || node.closed)
}

// An annotation straddling a clipping frame belongs on the first surface where it fits.
function annotationParent(index: Map<string, Located>, parent: Located | undefined, node: SceneNode) {
  if (!parent) return
  const world = multiply(parent.world, nodeMatrix(node))
  const outline = corners({ x: 0, y: 0, w: node.w, h: node.h }, world)
  let destination: Located | undefined = parent
  for (let entry: Located | undefined = parent; entry; entry = entry.parent && index.get(entry.parent.id)) {
    if (!entry.node.clip && !entry.node.layout) continue
    const inverseWorld = inverse(entry.world)
    const box = { x: 0, y: 0, w: entry.node.w, h: entry.node.h }
    if (entry.node.layout || outline.some(point => !contains(box, transform(inverseWorld, point)))) {
      destination = entry.parent && index.get(entry.parent.id)
      while (destination && !isCanvasContainer(destination.node)) destination = destination.parent && index.get(destination.parent.id)
    }
  }
  return destination
}

function panView(view: View, movement: Point): View {
  return {
    ...view,
    x: view.x + movement.x,
    y: view.y + movement.y,
  }
}

function layerAt(target: EventTarget | null) {
  return (target instanceof Element ? target.closest('[data-layer]')?.getAttribute('data-layer') : null) ?? undefined
}

function drawBox(start: Point, end: Point, lock: boolean, center: boolean): Box {
  let dx = end.x - start.x
  let dy = end.y - start.y
  if (lock) {
    const length = Math.max(Math.abs(dx), Math.abs(dy))
    dx = Math.sign(dx || 1) * length
    dy = Math.sign(dy || 1) * length
  }
  return cleanBox(boundingBox(center ? [{ x: start.x - dx, y: start.y - dy }, { x: start.x + dx, y: start.y + dy }] : [start, { x: start.x + dx, y: start.y + dy }]))
}

function lineEnd(start: Point, point: Point, constrain: boolean) {
  if (!constrain) return point
  const direction = Math.round(Math.atan2(point.y - start.y, point.x - start.x) / (Math.PI / 4)) * Math.PI / 4
  const length = distance(start, point)
  return { x: start.x + Math.cos(direction) * length, y: start.y + Math.sin(direction) * length }
}

function alignDrag(index: Map<string, Located>, entries: Located[], box: Box, movement: Point, tolerance: number) {
  const parents = new Set(entries.map(entry => entry.parent?.id))
  const excluding = new Set(entries.map(entry => entry.node.id))
  const candidates = [...index.values()].filter(entry => entry.visible && !excluding.has(entry.node.id) &&
    (parents.has(entry.parent?.id) || parents.has(entry.node.id))).map(boundsOf)
  const guides: Guide[] = []
  const best = (axis: 'x' | 'y', size: 'w' | 'h') => {
    let adjustment = tolerance + 1
    let coordinate = 0
    for (const target of candidates) for (const fraction of [0, .5, 1]) for (const reference of [0, .5, 1]) {
      const goal = target[axis] + target[size] * reference
      const shift = goal - box[axis] - box[size] * fraction - movement[axis]
      if (Math.abs(shift) < Math.abs(adjustment)) { adjustment = shift; coordinate = goal }
    }
    if (Math.abs(adjustment) > tolerance) return 0
    guides.push({ axis, value: coordinate })
    return adjustment
  }
  return { movement: { x: movement.x + best('x', 'w'), y: movement.y + best('y', 'h') }, guides }
}

function Rulers({ view, width, height }: { view: View; width: number; height: number }) {
  const interval = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(value => value * view.zoom >= 57) ?? 10000
  const ticks = (offset: number, dimension: number) => {
    const first = Math.floor(-offset / view.zoom / interval) * interval
    const last = (dimension - offset) / view.zoom
    const values: number[] = []
    for (let value = first; value < last + interval; value += interval) values.push(value)
    return values
  }
  return <g className="rulers" aria-hidden="true" pointerEvents="none">
    <rect width={width} height={22} className="ruler-bg" /><rect width={22} height={height} className="ruler-bg" />
    <path d={`M22 ${height} V22 H${width}`} className="ruler-border" />
    {ticks(view.x, width).map(value => {
      const x = view.x + value * view.zoom
      if (x < 23) return null
      return <g key={value}><path d={`M${x} 15v7 m${interval * view.zoom / 2} -4v4`} /><text x={x + 4} y={12}>{value}</text></g>
    })}
    {ticks(view.y, height).map(value => {
      const y = view.y + value * view.zoom
      if (y < 23) return null
      return <g key={value}><path d={`M15 ${y}h7 m-4 ${interval * view.zoom / 2}h4`} /><text x={11} y={y + 3} transform={`rotate(-90 11 ${y + 3})`} textAnchor="end">{value}</text></g>
    })}
    <rect width={22} height={22} className="ruler-corner" />
  </g>
}

export function Canvas(props: Props) {
  const { page, components, onTextPreview } = props
  const tool = props.readOnly ? 'hand' : props.tool
  const selection = props.readOnly ? [] : props.selection
  const area = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [view, setView] = useState<View>({ x: 80, y: 90, zoom: 1 })
  const viewRef = useRef(view)
  viewRef.current = view
  const [size, setSize] = useState({ w: 0, h: 0 })
  const activeDrag = useRef<Drag | undefined>(undefined)
  const draftRef = useRef<SceneNode[] | undefined>(undefined)
  const [draft, setDraft] = useState<SceneNode[]>()
  const [ghost, setGhost] = useState<SceneNode>()
  const [marquee, setMarquee] = useState<Box>()
  const [guides, setGuides] = useState<Guide[]>([])
  const [hover, setHover] = useState<string>()
  const [pen, setPen] = useState<Vertex[]>([])
  const [penCursor, setPenCursor] = useState<Point>()
  const [brush, setBrush] = useState<Brush>('pencil')
  const [brushesByType, setBrushesByType] = useState<Record<Brush, BrushSettings>>({
    pencil: { size: 0 }, marker: { size: 1 }, highlighter: { size: 1, color: '#F5C542' },
  })
  const [strokePreview, setStrokePreview] = useState<{ path: string; ink: Ink }>()
  const [pathEdit, setPathEdit] = useState<string>()
  const [textEdit, setTextEdit] = useState<TextEdit>()
  const [cell, setCell] = useState<ActiveCell>()
  const textEditRef = useRef<TextEdit | undefined>(undefined)
  const textInput = useRef<HTMLTextAreaElement>(null)
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)
  const [openMenu, setOpenMenu] = useState<CanvasMenu>()
  const [paper, setPaper] = useState<string>(lastPaper)
  const [shape, setShape] = useState(shapes[0])
  const [stamp, setStamp] = useState(stamps[0])
  const stampCursor = useMemo(() => {
    const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="-6 -6 112 112"><path d="${stamp.path}" fill="${stamp.color}" stroke="white" stroke-width="7" stroke-linejoin="round"/></svg>`
    return `url("data:image/svg+xml,${encodeURIComponent(icon)}") 16 16, crosshair`
  }, [stamp])
  const [connectorRoute, setConnectorRoute] = useState<ConnectorRoute>('elbow')
  const [fontVersion, setFontVersion] = useState(0)
  const nodes = draft ?? page.nodes
  const modelIndex = useMemo(() => sceneIndex(page.nodes), [page.nodes])
  const index = useMemo(() => draft ? sceneIndex(draft) : modelIndex, [draft, modelIndex])
  const selected = selectionEntries(index, selection).filter(entry => entry.visible)
  const editing = textEdit && index.get(textEdit.id)
  const editNode = useMemo(() => {
    if (!editing || !textEdit) return undefined
    const node = { ...editing.node, ...textEdit.patch }
    if (node.type === 'sticky') node.noteMinHeight = noteMinHeight(editing.node)
    return { ...node, h: textHeight(node) }
  }, [editing, textEdit])
  useLayoutEffect(() => { if (textEdit?.id) textInput.current?.focus({ preventScroll: true }) }, [textEdit?.id])
  const { id: editId, fill: editFill, fillEnd: editFillEnd, h: editHeight, fontSize, fontWeight, textAlign } = editNode ?? {}
  useLayoutEffect(() => {
    if (editId && editFill !== undefined && editHeight !== undefined) {
      onTextPreview({ id: editId, h: editHeight, fill: editFill, fillEnd: editFillEnd, fontSize, fontWeight, textAlign })
    } else onTextPreview(undefined)
  }, [editId, editFill, editFillEnd, editHeight, fontSize, fontWeight, textAlign, onTextPreview])
  useLayoutEffect(() => () => onTextPreview(undefined), [onTextPreview])
  const activeText = selected.length === 1 && selected[0].editable && isTextLayer(selected[0].node) ? selected[0] : undefined
  const table = tool === 'select' && !activeDrag.current && selected.length === 1 && selected[0].editable && selected[0].node.cells ? selected[0] : undefined
  const textTarget = editing ?? (tool === 'select' && !activeDrag.current && activeText)
  const editingPath = pathEdit && index.get(pathEdit)
  const brushSettings = brushesByType[brush]

  function changeBrush(change: Partial<BrushSettings>) {
    setBrushesByType(previous => ({ ...previous, [brush]: { ...previous[brush], ...change } }))
  }

  function fit(selectionOnly = false) {
    const element = area.current
    if (!element) return
    const { clientWidth: w, clientHeight: h } = element
    if (w <= 0 || h <= 0) return
    const entries = selectionOnly ? selected : page.nodes.flatMap(node => {
      const entry = index.get(node.id)
      return entry?.visible ? [entry] : []
    })
    const top = selectionOnly ? 138 : 96
    const bottom = bottomInset(w) + (selectionOnly ? 36 : 14)
    const middle = Math.round((h - bottom + top) / 2)
    if (!entries.length) { setView({ x: Math.round(w / 2), y: middle, zoom: 1 }); return }
    const bounds = selectionBounds(entries)
    const margin = w > 620 ? 68 : 22
    const zoom = clamp(Math.min((w - margin * 2) / bounds.w, Math.max(h * .35, h - top - bottom) / bounds.h), .05, selectionOnly ? 8 : 1.15)
    setView({ x: Math.round(w / 2 - (bounds.x + bounds.w / 2) * zoom), y: Math.round(middle - (bounds.y + bounds.h / 2) * zoom), zoom })
  }

  function updateZoom(zoom: number | ((current: number) => number), center = { x: size.w / 2, y: size.h / 2 }) {
    setView(previous => {
      const next = clamp(typeof zoom === 'number' ? zoom : zoom(previous.zoom), .05, 16)
      if (next === previous.zoom) return previous
      const scale = next / previous.zoom
      return { ...previous, zoom: next, x: center.x - (center.x - previous.x) * scale, y: center.y - (center.y - previous.y) * scale }
    })
  }

  function world(point: Point): Point {
    const current = viewRef.current
    return { x: (point.x - current.x) / current.zoom, y: (point.y - current.y) / current.zoom }
  }

  function screen(clientX: number, clientY: number) {
    const bounds = area.current?.getBoundingClientRect()
    return { x: clientX - (bounds?.left ?? 0), y: clientY - (bounds?.top ?? 0) }
  }

  function cacheDraft(next?: SceneNode[]) {
    draftRef.current = next
    setDraft(next)
  }

  function cacheText(next?: TextEdit) {
    textEditRef.current = next
    setTextEdit(next)
  }

  function setText(id: string) {
    if (props.readOnly) return
    const entry = modelIndex.get(id)
    if (!entry?.editable || !entry.visible || !isTextLayer(entry.node)) return
    if (textEditRef.current?.id === id) { textInput.current?.focus({ preventScroll: true }); return }
    finishText()
    props.onSelect([id])
    cacheText({ id, patch: {} })
  }

  function commitText(id: string, patch: TextPatch) {
    const previous = modelIndex.get(id)
    if (!previous?.editable || !isTextLayer(previous.node) || Object.entries(patch).every(([key, value]) => previous.node[key as keyof TextPatch] === value)) return
    const next = clone(page.nodes)
    const entry = sceneIndex(next).get(id)
    if (!entry) return
    const node = entry.node
    if (node.type === 'sticky') node.noteMinHeight = noteMinHeight(node)
    Object.assign(node, patch)
    node.h = textHeight(node)
    if (node.type === 'text' && patch.text !== undefined && (node.name === 'Text' || node.name === previous.node.text?.trim().split('\n')[0].slice(0, 32))) {
      node.name = patch.text.trim().split('\n')[0].slice(0, 32) || 'Text'
    }
    props.onCommit(next)
  }

  function changeText(patch: TextPatch) {
    const current = textEditRef.current
    if (current) cacheText({ id: current.id, patch: { ...current.patch, ...patch } })
    else if (activeText) commitText(activeText.node.id, patch)
  }

  function editTable(edit: (node: SceneNode) => void) {
    if (!table) return
    const nodes = clone(page.nodes)
    const node = sceneIndex(nodes).get(table.node.id)?.node
    if (!node?.cells) return
    edit(node)
    fitTableRows(node)
    props.onCommit(nodes)
  }

  function finishText(cancel = false) {
    const current = textEditRef.current
    if (!current) return false
    cacheText()
    if (!cancel) commitText(current.id, current.patch)
    return true
  }

  function finishPen(closed: boolean, cancel = false) {
    if (pen.length > 1 && !cancel) {
      const next = clone(page.nodes)
      const parent = containerAt(sceneIndex(next), pen[0])
      const matrix = parent && inverse(parent.world)
      const local = (point: Point) => matrix ? transform(matrix, point) : point
      const points = pen.map(vertex => ({ ...local(vertex), in: vertex.in && local(vertex.in), out: vertex.out && local(vertex.out) }))
      const list = parent ? (parent.node.children ??= []) : next
      const node = vectorNode(points, closed, regularName(list, 'vector'))
      node.stroke = contrastingInk(parent?.node.fill ?? 'none', props.canvasInk)
      list.push(node)
      props.onCommit(next, [node.id])
    }
    setPen([])
    setPenCursor(undefined)
    props.onTool('select')
  }

  function cancelStrokeGesture() {
    const gesture = activeDrag.current
    if (gesture?.kind !== 'freehand' && gesture?.kind !== 'erase' && gesture?.kind !== 'connect') return false
    activeDrag.current = undefined
    if (svg.current?.hasPointerCapture(gesture.pointerId)) svg.current.releasePointerCapture(gesture.pointerId)
    if (gesture.kind === 'freehand') setStrokePreview(undefined)
    else cacheDraft()
    if (gesture.kind === 'connect') { setGhost(undefined); setHover(undefined) }
    return true
  }

  useEffect(() => {
    const gesture = activeDrag.current
    if ((gesture?.kind === 'freehand' && tool !== 'freehand') || (gesture?.kind === 'erase' && tool !== 'eraser') ||
      (gesture?.kind === 'connect' && tool !== (gesture.id ? 'select' : 'connector'))) cancelStrokeGesture()
  }, [tool])

  useImperativeHandle(props.control, () => ({
    fit, zoom: updateZoom, center: () => world({ x: size.w / 2, y: size.h / 2 }), editText: setText,
    isEditing: () => Boolean(textEditRef.current || (activeDrag.current && activeDrag.current.kind !== 'pan') || pen.length || cell),
    finishActive(cancel) {
      if (openMenu) { setOpenMenu(undefined); return true }
      if (cancel && cancelStrokeGesture()) return true
      if (finishText(cancel)) return true
      if (tool === 'pen' && pen.length) { finishPen(false, cancel); return true }
      if (pathEdit) { setPathEdit(undefined); return true }
      return false
    },
  }))

  useLayoutEffect(() => {
    const element = area.current
    if (!element) return
    let width = element.clientWidth
    let height = element.clientHeight
    setSize({ w: width, h: height })
    const saved = pageCamera(props.cameraKey)
    if (saved) setView({ x: width / 2 - saved.x * saved.zoom, y: height / 2 - saved.y * saved.zoom, zoom: saved.zoom })
    else fit()
    const observer = new ResizeObserver(() => {
      const w = element.clientWidth
      const h = element.clientHeight
      if (!w || !h || (w === width && h === height)) return
      const dx = (w - width) / 2
      const dy = (h - height) / 2
      width = w
      height = h
      setSize({ w, h })
      setView(current => panView(current, { x: dx, y: dy }))
    })
    observer.observe(element)
    function save() {
      pageCamera(props.cameraKey, { ...world({ x: width / 2, y: height / 2 }), zoom: viewRef.current.zoom })
    }
    window.addEventListener('pagehide', save)
    return () => {
      save()
      window.removeEventListener('pagehide', save)
      observer.disconnect()
    }
  }, [props.cameraKey])

  useLayoutEffect(() => {
    if (!props.spotlight || !selection.includes(props.spotlight.id)) return
    fit(true)
    props.onFocused()
  }, [props.spotlight])

  useEffect(() => {
    if (!size.w || !size.h) return
    const timer = window.setTimeout(() => {
      pageCamera(props.cameraKey, { ...world({ x: size.w / 2, y: size.h / 2 }), zoom: viewRef.current.zoom })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [props.cameraKey, view, size])

  useEffect(() => {
    const element = area.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.drawing-surface, .canvas-text-edit')) return
      event.preventDefault()
      const factor = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? element.clientHeight : 1
      if (event.ctrlKey || event.metaKey) {
        const multiplier = Math.exp(-event.deltaY * factor * wheelZoomSensitivity)
        updateZoom(current => current * multiplier, screen(event.clientX, event.clientY))
        return
      }
      const movement = { x: -(event.deltaX || (event.shiftKey ? event.deltaY : 0)) * factor, y: event.shiftKey ? 0 : -event.deltaY * factor }
      setView(previous => panView(previous, movement))
    }
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.target instanceof HTMLElement && event.target.closest('input,textarea,select,button,[contenteditable]')) return
      if (document.querySelector('dialog[open]')) return
      event.preventDefault()
      setSpace(true)
    }
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') setSpace(false) }
    const blur = () => setSpace(false)
    element.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    let active = true
    document.fonts.ready.then(() => { if (active) setFontVersion(value => value + 1) })
    return () => {
      active = false
      element.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
    // Scroll zoom always passes the current pointer position to updateZoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function capture(event: ReactPointerEvent, gesture: Drag) {
    activeDrag.current = gesture
    svg.current?.setPointerCapture(event.pointerId)
  }

  function connectionAt(clientX: number, clientY: number, point: Point): ConnectorEnd {
    for (const element of document.elementsFromPoint(clientX, clientY)) {
      if (!svg.current?.contains(element)) return point
      const id = layerAt(element)
      const entry = id && modelIndex.get(id)
      if (entry && entry.visible && entry.node.type !== 'connector') return connectorEndAt(entry, point, 12 / view.zoom)
      if (element === svg.current) break
    }
    return point
  }

  function drawConnector(gesture: Extract<Drag, { kind: 'connect' }>, end: ConnectorEnd, final: boolean) {
    if (end.target && end.target === gesture.fixed.target) {
      if (!final) { setGhost(undefined); cacheDraft() }
      return
    }
    const start = gesture.moving === 'end' ? gesture.fixed : end
    const finish = gesture.moving === 'end' ? end : gesture.fixed
    const preview = !final && !gesture.id
    const nodes = preview ? page.nodes : clone(page.nodes)
    const index = preview ? modelIndex : sceneIndex(nodes)
    const entry = gesture.id ? index.get(gesture.id) : undefined
    if (!entry && index.size >= 15000) return
    const parent = preview ? undefined : connectorContainer(index, start, finish)
    const siblings = parent ? (parent.node.children ??= []) : nodes
    const node = entry?.node ?? makeNode('connector', { x: 0, y: 0, w: 1, h: 1 }, { name: preview ? 'Connector' : regularName(siblings, 'connector'),
      fill: 'none', stroke: props.canvasInk, strokeWidth: 1.75, connector: { route: connectorRoute, start, end: finish } })
    placeConnector(node, start, finish, index, parent)
    if (preview) { setGhost(node); return }
    if (entry?.siblings !== siblings) {
      if (entry) entry.siblings.splice(entry.siblings.indexOf(node), 1)
      siblings.push(node)
    }
    if (final) { props.onCommit(nodes, [node.id]); props.onTool('select') }
    else cacheDraft(nodes)
  }

  function pointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button > 1 || activeDrag.current) return
    svg.current?.focus({ preventScroll: true })
    const pixel = screen(event.clientX, event.clientY)
    const point = world(pixel)
    if (tool === 'hand' || space || event.button === 1) {
      event.preventDefault()
      capture(event, { kind: 'pan', last: pixel })
      setPanning(true)
      return
    }
    if (props.rulers && (pixel.x < 22 || pixel.y < 22)) return
    if (tool === 'connector') {
      capture(event, { kind: 'connect', pointerId: event.pointerId, origin: point, fixed: connectionAt(event.clientX, event.clientY, point), moving: 'end' })
      return
    }
    if (tool === 'freehand') {
      const { widths, opacity } = brushes[brush]
      const ink = { color: brushSettings.color ?? props.canvasInk, width: widths[brushSettings.size], opacity }
      const points = [point]
      capture(event, { kind: 'freehand', pointerId: event.pointerId, brush, points, ink, parent: containerAt(modelIndex, point)?.node.id })
      setStrokePreview({ path: freehandPath(points), ink })
      return
    }
    if (tool === 'eraser') {
      const gesture = { kind: 'erase' as const, pointerId: event.pointerId, last: { x: event.clientX, y: event.clientY }, removed: new Set<string>() }
      capture(event, gesture)
      erase(gesture, gesture.last)
      return
    }
    if (tool === 'pen') {
      if (pen.length > 2 && distance(point, pen[0]) * view.zoom < 11) { finishPen(true); return }
      const next = event.shiftKey && pen.length ? lineEnd(pen[pen.length - 1], point, true) : point
      setPen([...pen, next])
      setPenCursor(next)
      capture(event, { kind: 'pen', start: next, index: pen.length })
      return
    }
    if (tool !== 'select') {
      setPathEdit(undefined)
      capture(event, { kind: 'draw', tool, start: point, parent: containerAt(modelIndex, point, undefined, tool === 'section')?.node.id })
      return
    }
    const target = event.target instanceof Element ? event.target : undefined
    const end = target?.getAttribute('data-connector-end')
    const selectedWire = selected.length === 1 && selected[0].editable ? selected[0] : undefined
    const side = target?.getAttribute('data-port') as ConnectorEnd['side']
    if (selectedWire && side && canConnect(selectedWire.node)) {
      capture(event, { kind: 'connect', pointerId: event.pointerId, origin: point, moving: 'end',
        fixed: { ...point, target: selectedWire.node.id, side } })
      return
    }
    if (selectedWire?.node.connector && (end === 'start' || end === 'end')) {
      const fixed = selectedWire.node.connector[end === 'end' ? 'start' : 'end']
      capture(event, { kind: 'connect', pointerId: event.pointerId, origin: point, id: selectedWire.node.id, moving: end,
        fixed: { ...fixed, ...transform(selectedWire.world, connectorEndPoint(selectedWire.node, fixed)) } })
      return
    }
    const vertex = target?.getAttribute('data-vertex')
    if (editingPath && vertex !== null && vertex !== undefined) {
      const part = (target?.getAttribute('data-part') ?? 'anchor') as 'anchor' | 'in' | 'out'
      capture(event, { kind: 'vertex', id: editingPath.node.id, index: Number(vertex), part })
      return
    }
    const grip = target?.getAttribute('data-grip') as Grip | 'rotate' | undefined
    if (grip && selected.length === 1 && selected[0].editable) {
      const node = selected[0].node
      capture(event, grip === 'rotate' ? { kind: 'rotate', start: point, id: node.id } : {
        kind: 'size', start: point, id: node.id, grip, noteMinHeight: grip.length === 1 ? noteMinHeight(node) : undefined,
      })
      return
    }
    const hit = layerAt(event.target)
    let entry = hit ? modelIndex.get(hit) : undefined
    while (entry && !entry.editable) entry = entry.parent && modelIndex.get(entry.parent.id)
    if (entry?.node.type === 'section' && event.shiftKey && !target?.closest('.section-caption')) {
      capture(event, { kind: 'area', start: point, additive: true, original: selection })
      return
    }
    if (entry) {
      const id = entry.node.id
      if (id !== pathEdit) setPathEdit(undefined)
      if (event.shiftKey && selection.includes(id)) { props.onSelect(selection.filter(item => item !== id)); return }
      const ids = event.shiftKey ? [...selection, id] : selection.includes(id) ? selection : [id]
      props.onSelect(ids)
      if (ids.length !== 1 || !entry.node.connector?.start.target || !entry.node.connector.end.target) capture(event, { kind: 'move', start: point, ids })
    } else {
      setPathEdit(undefined)
      capture(event, { kind: 'area', start: point, additive: event.shiftKey, original: selection })
      if (!event.shiftKey) props.onSelect([])
    }
  }

  function erase(gesture: Extract<Drag, { kind: 'erase' }>, point: Point) {
    const steps = Math.max(1, Math.ceil(distance(gesture.last, point) / 4))
    const previous = gesture.removed.size
    for (let step = 1; step <= steps; step++) {
      const fraction = step / steps
      const x = gesture.last.x + (point.x - gesture.last.x) * fraction
      const y = gesture.last.y + (point.y - gesture.last.y) * fraction
      for (const hit of document.elementsFromPoint(x, y)) {
        if (!svg.current?.contains(hit)) break
        const id = layerAt(hit)
        const entry = id && modelIndex.get(id)
        if (!entry) continue
        if (entry.node.type !== 'line' && entry.node.type !== 'vector' && entry.node.type !== 'connector') break
        if (entry.editable && entry.visible) gesture.removed.add(entry.node.id)
      }
    }
    gesture.last = point
    if (gesture.removed.size === previous) return
    const next = clone(page.nodes)
    const index = sceneIndex(next)
    for (const id of gesture.removed) {
      const entry = index.get(id)
      if (entry) entry.siblings.splice(entry.siblings.indexOf(entry.node), 1)
    }
    cacheDraft(next)
  }

  function drawing(gesture: Extract<Drag, { kind: 'draw' }>, point: Point, event: ReactPointerEvent, final = false) {
    const parent = gesture.parent ? modelIndex.get(gesture.parent) : undefined
    const matrix = parent && inverse(parent.world)
    const start = matrix ? transform(matrix, gesture.start) : gesture.start
    const end = matrix ? transform(matrix, point) : point
    const finish = gesture.tool === 'line' ? lineEnd(start, end, event.shiftKey) : end
    const box = drawBox(start, finish, gesture.tool === 'stamp' || (event.shiftKey && gesture.tool !== 'line' && gesture.tool !== 'text'), event.altKey)
    if (final && distance(gesture.start, point) * view.zoom < 4) {
      Object.assign(box, { x: round(start.x), y: round(start.y), ...({
        frame: { w: 360, h: 250 }, rect: { w: 120, h: 84 }, ellipse: { w: 100, h: 100 },
        line: { w: 120, h: 1 }, text: { w: 230, h: 32 }, sticky: stickySize, section: { w: 480, h: 340 },
        shape: { w: shape.wide ? 160 : 112, h: shape.wide ? 96 : 112 }, stamp: { w: 40, h: 40 },
        table: defaultTable,
      }[gesture.tool]) })
      if (gesture.tool === 'stamp') { box.x -= box.w / 2; box.y -= box.h / 2 }
    }
    if (gesture.tool === 'table') return tableNode(box)
    if (gesture.tool === 'shape' || gesture.tool === 'stamp') return symbolNode(gesture.tool === 'shape' ? shape : stamp, box)
    const siblings = parent?.node.children ?? (parent ? [] : page.nodes)
    const properties: Partial<SceneNode> = { name: regularName(siblings, gesture.tool) }
    if (gesture.tool === 'line') Object.assign(properties, { stroke: contrastingInk(parent?.node.fill ?? 'none', props.canvasInk), strokeWidth: 2, flipY: (finish.x - start.x) * (finish.y - start.y) < 0 })
    if (gesture.tool === 'frame') Object.assign(properties, { children: [], clip: true })
    if (gesture.tool === 'section') {
      properties.children = []
      if (distance(gesture.start, point) * view.zoom >= 4 && !event.shiftKey && !event.altKey) {
        Object.assign(box, fitSectionToNotes(box, siblings))
      }
    }
    if (gesture.tool === 'text') Object.assign(properties, { font: 'Inter', fontSize: 24, text: '', h: Math.max(30, box.h), fill: contrastingInk(parent?.node.fill ?? 'none', props.canvasInk) })
    if (gesture.tool === 'sticky') {
      box.w = Math.max(80, box.w)
      box.h = Math.max(80, box.h)
      properties.noteMinHeight = box.h
      properties.fill = paper
    }
    return makeNode(gesture.tool, box, properties)
  }

  function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const pixel = screen(event.clientX, event.clientY)
    const point = world(pixel)
    props.onCursor?.(point)
    const gesture = activeDrag.current
    if (gesture?.kind === 'connect') {
      if (event.pointerId !== gesture.pointerId || distance(gesture.origin, point) * view.zoom < 2) return
      const end = connectionAt(event.clientX, event.clientY, point)
      setHover(end.target)
      drawConnector(gesture, end, false)
      return
    }
    if (gesture?.kind === 'freehand') {
      if (event.pointerId !== gesture.pointerId) return
      const { points, ink } = gesture
      const samples = event.nativeEvent.getCoalescedEvents?.() ?? []
      const minimum = 1.5 / viewRef.current.zoom
      const previous = points.length
      for (const sample of [...samples, event]) {
        const local = world(screen(sample.clientX, sample.clientY))
        if (distance(points[points.length - 1], local) >= minimum) points.push(local)
      }
      if (points.length === previous) return
      if (points.length > 8192) gesture.points = points.filter((_, index) => index % 2 === 0 || index === points.length - 1)
      setStrokePreview({ path: freehandPath(gesture.points), ink })
      return
    }
    if (gesture?.kind === 'erase') {
      if (event.pointerId === gesture.pointerId) erase(gesture, { x: event.clientX, y: event.clientY })
      return
    }
    if (!gesture) {
      if (tool === 'pen') setPenCursor(event.shiftKey && pen.length ? lineEnd(pen[pen.length - 1], point, true) : point)
      else if (tool === 'select') setHover(layerAt(event.target))
      else if (tool === 'connector') setHover(connectionAt(event.clientX, event.clientY, point).target)
      return
    }
    if (gesture.kind === 'pan') {
      const movement = delta(pixel, gesture.last)
      gesture.last = pixel
      setView(previous => panView(previous, movement))
      return
    }
    if (gesture.kind === 'area') { setMarquee(drawBox(gesture.start, point, false, false)); return }
    if (gesture.kind === 'pen') {
      const handle = event.shiftKey ? lineEnd(gesture.start, point, true) : point
      if (distance(handle, gesture.start) * view.zoom > 3) setPen(previous => previous.map((vertex, at) => at === gesture.index ? {
        ...vertex, out: handle, in: { x: 2 * vertex.x - handle.x, y: 2 * vertex.y - handle.y },
      } : vertex))
      return
    }
    if (gesture.kind === 'draw') {
      const node = drawing(gesture, point, event)
      const parent = gesture.parent ? modelIndex.get(gesture.parent) : undefined
      if (parent) {
        const center = transform(parent.world, midpoint(node))
        node.x = center.x - node.w / 2
        node.y = center.y - node.h / 2
        node.rotation = Math.atan2(parent.world[1], parent.world[0]) * 180 / Math.PI
      }
      setGhost(node)
      return
    }
    if ('start' in gesture && distance(gesture.start, point) * view.zoom < 2 && !draftRef.current) return
    const next = clone(page.nodes)
    const nextIndex = sceneIndex(next)
    if (gesture.kind === 'move') {
      const entries = selectionEntries(nextIndex, gesture.ids, true)
      let movement = delta(point, gesture.start)
      if (event.shiftKey) movement = Math.abs(movement.x) >= Math.abs(movement.y) ? { x: movement.x, y: 0 } : { x: 0, y: movement.y }
      const aligned = props.snap && !event.altKey && !event.shiftKey ? alignDrag(nextIndex, entries, selectionBounds(entries), movement, 5 / view.zoom) : { movement, guides: [] }
      setGuides(aligned.guides)
      for (const entry of entries) moveWorld(entry, aligned.movement)
      if (entries.length === 1 && entries[0].parent?.layout && entries[0].node.type !== 'connector') {
        const { parent, siblings, node, parentWorld } = entries[0]
        const horizontal = parent.layout?.direction === 'horizontal'
        const axis = horizontal ? 'x' : 'y'
        const length = horizontal ? 'w' : 'h'
        const local = transform(inverse(parentWorld), point)
        siblings.splice(siblings.indexOf(node), 1)
        const place = siblings.findIndex(sibling => local[axis] < sibling[axis] + sibling[length] / 2)
        siblings.splice(place < 0 ? siblings.length : place, 0, node)
      }
    } else {
      const entry = nextIndex.get(gesture.id)
      if (!entry) return
      const node = entry.node
      if (gesture.kind === 'vertex') {
        const vertex = node.points?.[gesture.index]
        if (!vertex || !node.points) return
        const local = transform(inverse(entry.world), point)
        const target = { x: round(local.x * (node.pathSize?.w ?? node.w) / node.w), y: round(local.y * (node.pathSize?.h ?? node.h) / node.h) }
        if (gesture.part === 'anchor') node.points[gesture.index] = relocateVertex(vertex, delta(target, vertex))
        else vertex[gesture.part] = target
      } else if (gesture.kind === 'rotate') {
        const center = transform(entry.world, { x: node.w / 2, y: node.h / 2 })
        const bearing = (position: Point) => Math.atan2(position.y - center.y, position.x - center.x)
        const rotation = angle(node.rotation + (bearing(point) - bearing(gesture.start)) * 180 / Math.PI)
        node.rotation = event.shiftKey ? Math.round(rotation / 15) * 15 : round(rotation)
      } else {
        const local = transform(inverse(entry.world), point)
        const west = gesture.grip.includes('w')
        const north = gesture.grip.includes('n')
        const widthOnly = gesture.grip.length === 1
        const pointerX = widthOnly ? local.x - transform(inverse(entry.world), gesture.start).x + (west ? 0 : node.w) : local.x
        let w = Math.max(node.type === 'sticky' ? Math.min(80, node.w) : 1, west ? node.w - pointerX : pointerX)
        let h = widthOnly ? node.h : Math.max(1, north ? node.h - local.y : local.y)
        if (!widthOnly && event.shiftKey) { const scale = Math.max(w / node.w, h / node.h); w = node.w * scale; h = node.h * scale }
        if (node.type === 'sticky') {
          node.noteMinHeight = gesture.noteMinHeight ?? round(h)
          h = textHeight({ ...node, w: round(w), h })
        } else if (node.cells) {
          w = Math.max(w, node.cells[0].length * 64)
          h = Math.max(h, node.cells.length * 36)
          const resized = { ...node, w, h }
          fitTableRows(resized)
          h = resized.h
        }
        const origin = { x: west ? node.w - w : 0, y: north ? node.h - h : 0 }
        const center = transform(inverse(entry.parentWorld), transform(entry.world, { x: origin.x + w / 2, y: origin.y + h / 2 }))
        if (node.type === 'group') scaleChildren(node, w / node.w, h / node.h)
        Object.assign(node, cleanBox({ x: center.x - w / 2, y: center.y - h / 2, w, h }))
        if (node.type === 'section') {
          const resized = { ...entry, world: multiply(entry.parentWorld, nodeMatrix(node)) }
          for (const child of node.children ?? []) {
            const childEntry = nextIndex.get(child.id)
            if (childEntry) relocate(childEntry, resized)
          }
        }
      }
    }
    applyLayouts(next)
    syncConnectors(sceneIndex(next))
    cacheDraft(next)
  }

  function pointerUp(event: ReactPointerEvent<SVGSVGElement>, cancelled = false) {
    const gesture = activeDrag.current
    if ((gesture?.kind === 'freehand' || gesture?.kind === 'erase' || gesture?.kind === 'connect') && event.pointerId !== gesture.pointerId) return
    activeDrag.current = undefined
    if (svg.current?.hasPointerCapture(event.pointerId)) svg.current.releasePointerCapture(event.pointerId)
    setPanning(false)
    setGhost(undefined)
    setStrokePreview(undefined)
    setMarquee(undefined)
    setGuides([])
    if (gesture?.kind === 'connect') setHover(undefined)
    if (!cancelled && gesture?.kind === 'erase') erase(gesture, { x: event.clientX, y: event.clientY })
    const next = draftRef.current
    cacheDraft()
    if (!gesture || cancelled) return
    const point = world(screen(event.clientX, event.clientY))
    if (gesture.kind === 'connect') {
      if (distance(gesture.origin, point) * view.zoom >= 4) drawConnector(gesture, connectionAt(event.clientX, event.clientY, point), true)
    } else if (gesture.kind === 'freehand') {
      if (modelIndex.size >= 15000) return
      const nodes = clone(page.nodes)
      const parent = gesture.parent ? sceneIndex(nodes).get(gesture.parent) : undefined
      const points = [...gesture.points, point]
      const local = parent && inverse(parent.world)
      const list = parent ? (parent.node.children ??= []) : nodes
      list.push(freehandNode(local ? points.map(sample => transform(local, sample)) : points, gesture.ink, brushes[gesture.brush].label))
      props.onCommit(nodes, [])
    } else if (gesture.kind === 'draw') {
      const nodes = clone(page.nodes)
      if (modelIndex.size >= 15000) return
      const node = drawing(gesture, point, event, true)
      const nextIndex = sceneIndex(nodes)
      let parent = gesture.parent ? nextIndex.get(gesture.parent) : undefined
      if (parent && (node.type === 'sticky' || gesture.tool === 'stamp' || node.cells)) {
        const destination = annotationParent(nextIndex, parent, node)
        if (destination !== parent) {
          const world = multiply(parent.world, nodeMatrix(node))
          relocate({ ...parent, node, world }, destination)
          parent = destination
        }
      }
      const destination = parent ? (parent.node.children ??= []) : nodes
      if (node.type === 'section') {
        destination.unshift(node)
        const index = sceneIndex(nodes)
        const section = index.get(node.id)
        if (section) collectSectionContents(index, section)
      } else destination.push(node)
      if (gesture.tool === 'stamp') { props.onCommit(nodes, []); return }
      props.onCommit(nodes, [node.id])
      props.onTool('select')
      if (isTextLayer(node)) cacheText({ id: node.id, patch: {} })
    } else if (gesture.kind === 'area' && distance(gesture.start, point) * view.zoom > 4) {
      const box = drawBox(gesture.start, point, false, false)
      const from = containerAt(modelIndex, gesture.start)
      const pool = from?.node.children ?? page.nodes
      const ids = pool.flatMap(node => {
        const entry = modelIndex.get(node.id)
        return entry?.visible && entry.editable && intersects(box, boundsOf(entry)) ? [node.id] : []
      })
      props.onSelect([...new Set([...(gesture.additive ? gesture.original : []), ...ids])])
    } else if (next) {
      if (gesture.kind === 'move' && gesture.ids.length === 1) {
        const index = sceneIndex(next)
        const entry = index.get(gesture.ids[0])
        if (entry?.node.type === 'section') collectSectionContents(index, entry)
        else if (entry && entry.node.type !== 'connector' && (!entry.parent || isCanvasContainer(entry.parent)) && !entry.parent?.layout) {
          let destination = containerAt(index, point, new Set(gesture.ids))
          if (destination && entry.node.type === 'sticky') {
            const local = { ...entry, node: { ...entry.node } }
            relocate(local, destination)
            destination = annotationParent(index, destination, local.node)
          }
          if (destination?.node.id !== entry.parent?.id) {
            entry.siblings.splice(entry.siblings.indexOf(entry.node), 1)
            relocate(entry, destination)
            ;(destination ? (destination.node.children ??= []) : next).push(entry.node)
          }
        }
      } else if (gesture.kind === 'move' && gesture.ids.length > 1) {
        const index = sceneIndex(next)
        const entries = selectionEntries(index, gesture.ids, true)
        const destination = containerAt(index, point, new Set(gesture.ids), true)
        if (destination) {
          for (const entry of entries) {
            if (entry.parent?.id === destination.node.id || entry.parent?.layout || entry.node.type === 'section') continue
            entry.siblings.splice(entry.siblings.indexOf(entry.node), 1)
            relocate(entry, destination)
            ;(destination.node.children ??= []).push(entry.node)
          }
        }
      } else if (gesture.kind === 'size') {
        const index = sceneIndex(next)
        const entry = index.get(gesture.id)
        if (entry?.node.type === 'section') collectSectionContents(index, entry)
      }
      props.onCommit(next)
    }
  }

  function doubleClick(event: React.MouseEvent<SVGSVGElement>) {
    if (props.readOnly) return
    if (tool !== 'select') return
    const hit = layerAt(event.target) ?? selection[0]
    if (!hit) return
    const entry = modelIndex.get(hit)
    if (!entry?.editable) return
    if (entry.node.type === 'section') props.onRename(hit)
    if (entry.node.cells) {
      // Pointer capture can retarget the double-click to the root SVG.
      const local = transform(inverse(entry.world), world(screen(event.clientX, event.clientY)))
      if (contains({ x: 0, y: 0, w: entry.node.w, h: entry.node.h }, local)) {
        const rows = entry.node.cells.length
        const cols = entry.node.cells[0].length
        const row = Math.min(rows - 1, Math.floor(rows * local.y / entry.node.h))
        const column = Math.min(cols - 1, Math.floor(cols * local.x / entry.node.w))
        props.onSelect([hit])
        setCell({ id: hit, row, column })
      }
    }
    if (isTextLayer(entry.node)) setText(hit)
    if (entry.node.type === 'vector' && entry.node.points?.length) { setPathEdit(hit); props.onSelect([hit]) }
  }

  function chooseTool(next: Tool) {
    if (tool === 'pen' && pen.length) finishPen(false)
    props.onTool(next)
    setOpenMenu(undefined)
    setPathEdit(undefined)
    svg.current?.focus({ preventScroll: true })
  }

  const author = editNode?.author
  const rendered = useMemo(() => <Artwork scope="canvas" nodes={nodes} components={components} interactive
    editing={editId && editFill !== undefined && editHeight !== undefined ? { id: editId, fill: editFill, fillEnd: editFillEnd, h: editHeight, author } : undefined}
    key={fontVersion} />, [nodes, components, editId, editFill, editFillEnd, editHeight, author, fontVersion])
  const selectionBox = selected.length ? selectionBounds(selected) : undefined
  const connecting = activeDrag.current?.kind === 'connect'
  const hit = hover && !selection.includes(hover) && (!activeDrag.current || connecting) ? index.get(hover) : undefined
  const scaledGrid = gridSpacing * view.zoom
  const gridPitch = scaledGrid / 2 ** Math.floor(Math.log2(scaledGrid / minimumGridPitch))
  // Fade in the three midpoints before the denser, world-aligned grid takes over.
  const subdivisions = clamp((gridPitch - 14.5) / 1.5, 0, 1)
  const style = {
    '--stamp-cursor': stampCursor,
    '--dot-step': `${gridPitch}px`, '--dot-x': `${view.x % gridPitch}px`, '--dot-y': `${view.y % gridPitch}px`,
    '--dot-detail': `${100 * subdivisions ** 2}%`,
  } as CSSProperties
  const toolbarNode = editNode ?? (textTarget ? textTarget.node : undefined)
  const toolbarWorld = textTarget && (editNode ? multiply(textTarget.parentWorld, nodeMatrix(editNode)) : textTarget.world)
  const position = toolbarWorld && multiply([view.zoom, 0, 0, view.zoom, view.x, view.y], toolbarWorld)
  const textAnchor = toolbarNode && position && boundingBox(corners({ x: 0, y: 0, w: toolbarNode.w, h: toolbarNode.h }, position))
  const showFormatting = textAnchor && (editNode || intersects(textAnchor, { x: 0, y: 0, ...size }))

  return <section className="canvas-shell" aria-label="Design canvas">
    <div ref={area} className={`canvas-area ${space || tool === 'hand' ? 'can-pan' : ''} ${panning ? 'panning' : ''} tool-${tool}`} data-brush={brush} style={style}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}
      onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); if (!props.readOnly) props.onDropImages(Array.from(event.dataTransfer.files), world(screen(event.clientX, event.clientY))) } }}>
      <svg className="drawing-surface" tabIndex={0} ref={svg} width="100%" height="100%" aria-label="Drawing area"
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={event => pointerUp(event, true)}
        onLostPointerCapture={event => {
          const kind = activeDrag.current?.kind
          if (kind === 'freehand' || kind === 'erase' || kind === 'connect') pointerUp(event, true)
        }}
        onPointerLeave={() => { props.onCursor?.(null); if (!activeDrag.current) { setHover(undefined); setPenCursor(undefined) } }} onDoubleClick={doubleClick}
        onContextMenu={event => { event.preventDefault(); if (!props.readOnly) props.onContext({ x: event.clientX, y: event.clientY }, layerAt(event.target)) }}>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
          {rendered}
          {props.cursors?.filter(cursor => cursor.page === page.id).map(cursor => <g pointerEvents="none" key={cursor.peer}
            transform={`translate(${cursor.x} ${cursor.y}) scale(${1 / view.zoom})`} aria-hidden="true">
            <path d="M0 0 4 17 8 10 16 7Z" fill={cursor.color} stroke="white" strokeWidth="1.25" strokeLinejoin="round" />
            <text className="cloud-cursor-label" x="14" y="24" fill={cursor.color}>{cursor.name}</text>
          </g>)}
          {strokePreview && <path className="freehand-preview" d={strokePreview.path} fill="none" stroke={strokePreview.ink.color}
            strokeWidth={strokePreview.ink.width} strokeOpacity={strokePreview.ink.opacity} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />}
          {[...boardFrames(nodes), ...[...index.values()].filter(entry => entry.visible && entry.node.type === 'section').map(entry => entry.node)].map(node => {
            const entry = index.get(node.id)
            if (!entry) return null
            const at = transform(entry.world, { x: 0, y: 0 })
            const section = node.type === 'section'
            return <g key={node.id} data-layer={node.id} className={section ? 'section-caption' : 'frame-caption'} transform={`translate(${at.x} ${at.y}) scale(${1 / view.zoom})`}>
              <rect x={section ? 0 : -2} y={section ? -31 : -23} width={node.name.length * 7 + (section ? 24 : 18)} height={section ? 25 : 21} rx={section ? 6 : 0} fill="transparent" />
              <text x={section ? 9 : 0} y={section ? -14 : -10} fontSize={section ? 12 : 11}>
                {props.prototype && page.start === node.id ? `▸  ${node.name}` : node.name}
              </text>
            </g>
          })}
          {ghost && <g pointerEvents="none" opacity=".64"><Artwork scope="ghost" nodes={[ghost]} components={components} />
            {ghost.type !== 'connector' && <rect x={ghost.x} y={ghost.y} width={ghost.w} height={ghost.h} className="hover-outline" vectorEffect="non-scaling-stroke" />}
          </g>}
          {props.prototype && <g pointerEvents="none">
            {[...index.values()].filter(entry => entry.visible && entry.node.link).map(entry => {
              const destination = index.get(entry.node.link ?? '')
              if (!destination?.visible) return null
              const a = midpoint(boundsOf(entry))
              const b = midpoint(boundsOf(destination))
              const reach = Math.max(35, Math.abs(b.x - a.x) / 2)
              const sign = Math.sign(b.x - a.x) || 1
              return <g key={entry.node.id} className="connection-line"><path d={`M${a.x} ${a.y} C${a.x + reach * sign} ${a.y} ${b.x - reach * sign} ${b.y} ${b.x} ${b.y}`} vectorEffect="non-scaling-stroke" />
                <circle cx={a.x} cy={a.y} r={3.5 / view.zoom} /><circle cx={b.x} cy={b.y} r={4 / view.zoom} />
              </g>
            })}
          </g>}
          {hit?.visible && (hit.editable || connecting || tool === 'connector') && <polygon pointerEvents="none" className="hover-outline" points={corners({ x: 0, y: 0, w: hit.node.w, h: hit.node.h }, hit.world).map(point => `${point.x},${point.y}`).join(' ')} vectorEffect="non-scaling-stroke" />}
          {selected.map(entry => {
            if (entry.node.id === editId) return null
            const points = corners({ x: 0, y: 0, w: entry.node.w, h: entry.node.h }, entry.world)
            const knob = 3.5 / view.zoom
            const hasGrips = selected.length === 1 && entry.editable && tool === 'select' && !textEdit && !editingPath
            const { node } = entry
            const connector = node.connector
            if (connector) {
              const sx = node.w / (node.pathSize?.w ?? node.w)
              const sy = node.h / (node.pathSize?.h ?? node.h)
              return <g key={node.id} className={`selection connector-selection${entry.editable ? '' : ' locked-selection'}`} transform={`matrix(${entry.world.join(' ')})`}>
                <path d={node.path} transform={`scale(${sx} ${sy})`} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                {hasGrips && (['start', 'end'] as const).map(end => {
                  const { x, y } = connectorEndPoint(node, connector[end])
                  return <circle key={end} data-connector-end={end} cx={x} cy={y} r={knob + 1.5 / view.zoom} vectorEffect="non-scaling-stroke" />
                })}
              </g>
            }
            const top = transform(entry.world, { x: entry.node.w / 2, y: 0 })
            const ports = canConnect(node) && Math.min(node.w, node.h) * view.zoom > 40
            const rotate = transform(entry.world, { x: ports ? node.w : entry.node.w / 2, y: -18 / view.zoom })
            const sides = entry.node.type === 'sticky' && entry.node.h * view.zoom > 38 ? (['w', 'e'] as const).map(grip => {
              const x = grip === 'w' ? 0 : entry.node.w
              const start = transform(entry.world, { x, y: 0 })
              const end = transform(entry.world, { x, y: entry.node.h })
              const middle = (size.h - bottomInset(size.w)) / 2
              const length = (end.y - start.y) * view.zoom
              const inset = Math.min(.25, 10 / (entry.node.h * view.zoom))
              const fraction = Math.abs(length) < 1 ? .5 : clamp((middle - view.y - start.y * view.zoom) / length, inset, 1 - inset)
              return { grip, point: transform(entry.world, { x, y: entry.node.h * fraction }) }
            }) : []
            return <g key={entry.node.id} className={`selection ${entry.editable ? '' : 'locked-selection'}`}>
              <polygon points={points.map(point => `${point.x},${point.y}`).join(' ')} pointerEvents="none" vectorEffect="non-scaling-stroke" />
              {hasGrips && <>
                <path d={`M${ports ? points[1].x : top.x} ${ports ? points[1].y : top.y} L${rotate.x} ${rotate.y}`} pointerEvents="none" vectorEffect="non-scaling-stroke" />
                {ports && !connecting && (['top', 'right', 'bottom', 'left'] as const).map((side, i) => {
                  const outside = 14 / view.zoom
                  const location = transform(entry.world, [
                    { x: node.w / 2, y: -outside }, { x: node.w + outside, y: node.h / 2 },
                    { x: node.w / 2, y: node.h + outside }, { x: -outside, y: node.h / 2 },
                  ][i])
                  return <g key={side} className="quick-connect" transform={`translate(${location.x} ${location.y}) scale(${1 / view.zoom})`}>
                    <title>Drag to connect</title>
                    <circle data-port={side} r={9} opacity={0} />
                    <circle r={4} pointerEvents="none" />
                  </g>
                })}
                <circle cx={rotate.x} cy={rotate.y} r={knob} data-grip="rotate" vectorEffect="non-scaling-stroke" />
                {points.map((point, i) => <rect key={grips[i]} data-grip={grips[i]} x={point.x - knob} y={point.y - knob} width={knob * 2} height={knob * 2} rx={1 / view.zoom} vectorEffect="non-scaling-stroke" />)}
                {sides.map(({ grip, point }) => <circle key={grip} data-grip={grip} cx={point.x} cy={point.y} r={knob + 1 / view.zoom} vectorEffect="non-scaling-stroke" />)}
              </>}
            </g>
          })}
          {selectionBox && (selected.length > 1 || !canConnect(selected[0].node) || activeDrag.current?.kind === 'size') && selected.some(entry => entry.node.type !== 'connector') && !textEdit && !editingPath && <g pointerEvents="none" className="dimension-label" transform={`translate(${selectionBox.x + selectionBox.w / 2} ${selectionBox.y + selectionBox.h + 13 / view.zoom}) scale(${1 / view.zoom})`}>
            <rect x="-40" y="-2" width="80" height="19" rx="4" /><text y="11" textAnchor="middle">{Math.round(selected.length === 1 ? selected[0].node.w : selectionBox.w)} × {Math.round(selected.length === 1 ? selected[0].node.h : selectionBox.h)}</text>
          </g>}
          {marquee && <rect {...{ x: marquee.x, y: marquee.y, width: marquee.w, height: marquee.h }} className="marquee" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
          {guides.map(guide => <line className="snap-guide" key={guide.axis} vectorEffect="non-scaling-stroke" pointerEvents="none"
            x1={guide.axis === 'x' ? guide.value : -view.x / view.zoom} x2={guide.axis === 'x' ? guide.value : (size.w - view.x) / view.zoom}
            y1={guide.axis === 'y' ? guide.value : -view.y / view.zoom} y2={guide.axis === 'y' ? guide.value : (size.h - view.y) / view.zoom} />)}
          {pen.length > 0 && <g className="vector-edit" pointerEvents="none">
            <path d={vectorPath(penCursor && !activeDrag.current ? [...pen, penCursor] : pen, false)} vectorEffect="non-scaling-stroke" />
            {pen.map((vertex, i) => <circle key={i} cx={vertex.x} cy={vertex.y} r={4 / view.zoom} vectorEffect="non-scaling-stroke" />)}
          </g>}
          {editingPath && editingPath.node.points?.map((vertex, i) => {
            const node = editingPath.node
            const map = (point: Point) => transform(editingPath.world, { x: point.x * node.w / (node.pathSize?.w ?? node.w), y: point.y * node.h / (node.pathSize?.h ?? node.h) })
            const anchor = map(vertex)
            return <g key={i} className="vector-edit">
              {(['in', 'out'] as const).map(part => {
                const handle = vertex[part] && map(vertex[part])
                return handle && <g key={part}><path d={`M${anchor.x} ${anchor.y} L${handle.x} ${handle.y}`} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                  <circle data-vertex={i} data-part={part} cx={handle.x} cy={handle.y} r={3 / view.zoom} vectorEffect="non-scaling-stroke" />
                </g>
              })}
              <circle data-vertex={i} cx={anchor.x} cy={anchor.y} r={4.5 / view.zoom} vectorEffect="non-scaling-stroke" />
            </g>
          })}
        </g>
        {props.rulers && <Rulers view={view} width={size.w} height={size.h} />}
      </svg>
      {table && selectionBox && intersects(selectionBox, { ...world({ x: 0, y: 0 }), w: size.w / view.zoom, h: size.h / view.zoom }) &&
        <TableTools key={JSON.stringify(cell) ?? table.node.id} table={table.node} active={cell} viewport={size} onEdit={editTable}
          matrix={multiply([view.zoom, 0, 0, view.zoom, view.x, view.y], table.world)}
          anchor={{ x: (selectionBox.x + selectionBox.w / 2) * view.zoom + view.x, y: selectionBox.y * view.zoom + view.y }}
          onFocus={next => { setCell(next); if (!next) svg.current?.focus({ preventScroll: true }) }} />}
      {toolbarNode && position && showFormatting && textAnchor && <div className="canvas-text-controls"
        onBlur={event => { if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) finishText() }}
        onKeyDown={event => {
          event.stopPropagation()
          if (!editNode || event.nativeEvent.isComposing) return
          const command = event.ctrlKey || event.metaKey
          if (command && (event.key.toLowerCase() === 'b' || event.code === 'KeyB')) {
            event.preventDefault()
            changeText({ fontWeight: boldWeight(editNode) })
          } else if (event.key === 'Escape' || command && (event.key === 'Enter' || event.key.toLowerCase() === 's' || event.code === 'KeyS')) {
            event.preventDefault()
            finishText(event.key === 'Escape')
            svg.current?.focus({ preventScroll: true })
          }
        }}>
        {editNode && <textarea key={editNode.id} data-edit-id={editNode.id} ref={textInput} className="canvas-text-edit"
          aria-label={editNode.type === 'sticky' ? 'Edit sticky note' : 'Edit canvas text'} dir={editNode.textDirection ?? 'auto'}
          placeholder={editNode.type === 'sticky' ? 'Write a note…' : undefined} maxLength={50000}
          style={{ ...textStyle(editNode), width: editNode.w, height: editNode.h, padding: textInset(editNode),
            transform: `matrix(${position.join(',')})`, textAlign: editNode.textAlign ?? 'start',
            color: editNode.fill === 'none' && editNode.type === 'text' ? 'var(--text)' : textPaint(editNode) }}
          value={editNode.text ?? ''} onChange={event => changeText({ text: event.currentTarget.value })} />}
        {size.w > 0 && size.h > 0 && <TextToolbar key={'format-' + toolbarNode.id} node={toolbarNode} anchor={textAnchor} viewport={size} bottomInset={bottomInset(size.w)} rulers={props.rulers} onChange={changeText}
          onSizeEnter={() => (textInput.current ?? svg.current)?.focus({ preventScroll: true })} />}
      </div>}
      {tool === 'connector' && !connecting && <div className="canvas-hint">Drag between objects to connect them</div>}
      {tool === 'pen' && pen.length > 0 && <div className="canvas-hint">Enter to finish · Click the first point to close · Esc to cancel</div>}
    </div>
    {props.readOnly ? <div className="cloud-view-controls" aria-label="Board zoom">
      <button className="icon-button" title="Zoom out" aria-label="Zoom out" onClick={() => updateZoom(view.zoom / 1.25)}>−</button>
      <button className="zoom-trigger" onClick={() => fit()} title="Fit board">{Math.round(view.zoom * 100)}%</button>
      <button className="icon-button" title="Zoom in" aria-label="Zoom in" onClick={() => updateZoom(view.zoom * 1.25)}>+</button>
    </div> : <CanvasDock tool={tool} onTool={chooseTool} onImage={props.onImage} menu={openMenu} onMenu={setOpenMenu}
      shape={shape} onShape={next => { setShape(next); chooseTool('shape') }} stamp={stamp} onStamp={setStamp}
      paper={paper} onPaper={fill => {
        setPaper(fill)
        try { localStorage.setItem('vectorjam:paper', fill) } catch { /* Use this color for the session. */ }
      }}
      brush={brush} brushSettings={brushSettings} canvasInk={props.canvasInk} onBrush={setBrush} onBrushChange={changeBrush}
      connectorRoute={connectorRoute} onConnector={route => { setConnectorRoute(route); chooseTool('connector') }}
      zoom={view.zoom} onZoom={updateZoom} hasSelection={selected.length > 0} fit={fit}
      rulers={props.rulers} onRulers={props.onRulers} snap={props.snap} onSnap={props.onSnap} />}
  </section>
}
