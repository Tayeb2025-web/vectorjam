export type Point = { x: number; y: number }
export type Box = Point & { w: number; h: number }
export type Matrix = [number, number, number, number, number, number]
export type NodeType = 'frame' | 'section' | 'group' | 'rect' | 'ellipse' | 'line' | 'connector' | 'text' | 'sticky' | 'vector' | 'image' | 'component' | 'instance' | 'table'
export type Tool = 'select' | 'frame' | 'section' | 'rect' | 'ellipse' | 'line' | 'connector' | 'text' | 'sticky' | 'pen' | 'freehand' | 'eraser' | 'hand' | 'shape' | 'stamp' | 'table'
export type FontFamily = 'Inter' | 'Space Grotesk' | 'System' | 'Monospace' | 'Tahoma'
export type Align = 'start' | 'center' | 'end'
export type Layout = { direction: 'horizontal' | 'vertical'; gap: number; padding: number; align: Align; hug: boolean }
export type Vertex = Point & { in?: Point; out?: Point }
export type ConnectorRoute = 'elbow' | 'curve' | 'straight'
export type ConnectorEnd = Point & { target?: string; side?: 'top' | 'right' | 'bottom' | 'left' }
export type Connector = { route: ConnectorRoute; start: ConnectorEnd; end: ConnectorEnd }
export type SceneNode = Box & {
  id: string
  type: NodeType
  name: string
  rotation: number
  opacity: number
  visible: boolean
  locked: boolean
  fill: string
  fillEnd?: string
  stroke: string
  strokeWidth: number
  radius: number
  shadow?: boolean
  clip?: boolean
  children?: SceneNode[]
  layout?: Layout
  text?: string
  font?: FontFamily
  fontSize?: number
  fontWeight?: number
  lineHeight?: number
  tracking?: number
  textAlign?: Align
  textDirection?: 'auto' | 'ltr' | 'rtl'
  strike?: boolean
  author?: string
  cells?: string[][]
  noteMinHeight?: number
  connector?: Connector
  points?: Vertex[]
  path?: string
  pathSize?: { w: number; h: number }
  closed?: boolean
  flipY?: boolean
  src?: string
  imageFit?: 'cover' | 'contain' | 'stretch'
  sourceId?: string
  link?: string
}
export type Page = { id: string; name: string; nodes: SceneNode[]; start?: string }
export type DesignFile = { version: 1; id: string; kind?: 'design' | 'jam'; name: string; updated: number; pages: Page[] }
export type Located = { node: SceneNode; parent?: SceneNode; siblings: SceneNode[]; world: Matrix; parentWorld: Matrix; editable: boolean; visible: boolean }

export const nodeNames: Record<NodeType, string> = {
  frame: 'Frame', section: 'Section', group: 'Group', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', connector: 'Connector',
  text: 'Text', sticky: 'Sticky note', vector: 'Vector', image: 'Image', component: 'Component', instance: 'Instance', table: 'Table',
}
export const stickyColors = [
  { name: 'Yellow', fill: '#F8DD8D' },
  { name: 'Peach', fill: '#FFD0A1' },
  { name: 'Coral', fill: '#FFB3A7' },
  { name: 'Rose', fill: '#F5C5D2' },
  { name: 'Lavender', fill: '#DCCDF6' },
  { name: 'Sky', fill: '#BBDDF8' },
  { name: 'Teal', fill: '#A9EBE2' },
  { name: 'Mint', fill: '#BFEBCA' },
  { name: 'Gray', fill: '#DFE1E7' },
  { name: 'White', fill: '#FFFFFF' },
] as const
export const stickySize = { w: 320, h: 166 }
const defaultFills: Partial<Record<NodeType, string>> = { text: '#25272D', frame: '#F7F6F2', section: 'none', sticky: stickyColors[0].fill }
export const identity: Matrix = [1, 0, 0, 1, 0, 0]
export const fonts: FontFamily[] = ['Inter', 'Space Grotesk', 'System', 'Monospace', 'Tahoma']
export const fontCss: Record<FontFamily, string> = {
  Inter: '"Inter Variable", Inter, Tahoma, sans-serif',
  'Space Grotesk': '"Space Grotesk Variable", "Space Grotesk", Tahoma, sans-serif',
  System: 'system-ui, Tahoma, sans-serif',
  Monospace: '"Cascadia Mono", Consolas, monospace',
  Tahoma: 'Tahoma, sans-serif',
}

export const uid = () => crypto.randomUUID()
export const clone = <T,>(value: T): T => structuredClone(value)
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export const round = (value: number, precision = 2) => Number(value.toFixed(precision))
export const angle = (degrees: number) => ((degrees + 180) % 360 + 360) % 360 - 180
export const isFrame = (node: SceneNode) => node.type === 'frame' || node.type === 'component'
export const isCanvasContainer = (node: SceneNode) => isFrame(node) || node.type === 'section'
export const isContainer = (node: SceneNode) => isCanvasContainer(node) || node.type === 'group'
export const isTextLayer = (node: SceneNode) => node.type === 'text' || node.type === 'sticky'
export const canHaveFill = (node: SceneNode) => !['group', 'instance', 'line', 'connector', 'image'].includes(node.type)

export function makeNode(type: NodeType, bounds: Box, props: Partial<SceneNode> = {}): SceneNode {
  const sticky = type === 'sticky'
  const fill = defaultFills[type] ?? '#C8D2ED'
  return {
    id: uid(), type, name: nodeNames[type], ...bounds, rotation: 0, opacity: 1, visible: true,
    locked: false, fill, stroke: 'none', strokeWidth: 1, radius: sticky ? 5 : type === 'section' ? 10 : 0,
    ...(sticky ? { text: '', fontSize: 22, shadow: true } : {}), ...props,
  }
}

export function makePage(name = 'Design'): Page {
  return { id: uid(), name, nodes: [] }
}

export function makeFile(name = 'Untitled project'): DesignFile {
  return { version: 1, id: uid(), name, updated: Date.now(), pages: [makePage()] }
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

export function inverse(matrix: Matrix): Matrix {
  const [a, b, c, d, e, f] = matrix
  const determinant = a * d - b * c
  return [d / determinant, -b / determinant, -c / determinant, a / determinant,
    (c * f - d * e) / determinant, (b * e - a * f) / determinant]
}

export function transform(matrix: Matrix, point: Point): Point {
  const [a, b, c, d, e, f] = matrix
  return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f }
}

export function rotation(deg: number): Matrix {
  const radians = deg * Math.PI / 180
  return [Math.cos(radians), Math.sin(radians), -Math.sin(radians), Math.cos(radians), 0, 0]
}

export function nodeMatrix(node: SceneNode): Matrix {
  const matrix = rotation(node.rotation)
  const center = { x: node.w / 2, y: node.h / 2 }
  const rotated = transform(matrix, center)
  matrix[4] = node.x + center.x - rotated.x
  matrix[5] = node.y + center.y - rotated.y
  return matrix
}

export function corners(box: Box, matrix: Matrix = identity): Point[] {
  return [
    { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h },
  ].map(point => transform(matrix, point))
}

export function boundingBox(points: Point[]): Box {
  if (!points.length) return { x: 0, y: 0, w: 1, h: 1 }
  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) }
}

export function sceneIndex(nodes: SceneNode[]): Map<string, Located> {
  const index = new Map<string, Located>()
  function visit(siblings: SceneNode[], parent: SceneNode | undefined, parentWorld: Matrix, editable: boolean, visible: boolean) {
    for (const node of siblings) {
      const world = multiply(parentWorld, nodeMatrix(node))
      const entry = { node, parent, siblings, world, parentWorld, editable: editable && !node.locked, visible: visible && node.visible }
      index.set(node.id, entry)
      if (node.children && node.type !== 'instance') visit(node.children, node, world, entry.editable, entry.visible)
    }
  }
  visit(nodes, undefined, identity, true, true)
  return index
}

export function boardFrames(nodes: SceneNode[], visibleOnly = true): SceneNode[] {
  return nodes.flatMap(node => {
    if (visibleOnly && !node.visible) return []
    if (node.type === 'section') return boardFrames(node.children ?? [], visibleOnly)
    return isFrame(node) ? [node] : []
  })
}

export function copiedStart(page: Page, copied: SceneNode[]) {
  return boardFrames(copied, false)[boardFrames(page.nodes, false).findIndex(node => node.id === page.start)]?.id
}

export function containerAt(index: Map<string, Located>, point: Point, exclude = new Set<string>(), sectionsOnly = false) {
  for (const entry of [...index.values()].reverse()) {
    if (!entry.editable || !entry.visible || !(sectionsOnly ? entry.node.type === 'section' : isCanvasContainer(entry.node))) continue
    let ancestor: Located | undefined = entry
    while (ancestor) {
      const { node, world } = ancestor
      if (exclude.has(node.id)) break
      if ((ancestor === entry || node.clip) && !contains({ x: 0, y: 0, w: node.w, h: node.h }, transform(inverse(world), point))) break
      ancestor = ancestor.parent && index.get(ancestor.parent.id)
    }
    if (!ancestor) return entry
  }
}

// When drawing a section, finish enclosing notes that would otherwise be cut by its edge.
export function fitSectionToNotes(box: Box, siblings: SceneNode[]) {
  let left = box.x, top = box.y, right = box.x + box.w, bottom = box.y + box.h
  for (const note of siblings) {
    if (note.type !== 'sticky' || !note.visible || note.locked) continue
    const bounds = boundingBox(corners({ x: 0, y: 0, w: note.w, h: note.h }, nodeMatrix(note)))
    const width = Math.min(box.x + box.w, bounds.x + bounds.w) - Math.max(box.x, bounds.x)
    const height = Math.min(box.y + box.h, bounds.y + bounds.h) - Math.max(box.y, bounds.y)
    if (width <= 0 || height <= 0 || width * height < .75 * bounds.w * bounds.h) continue
    if (bounds.x < left) left = bounds.x - 12
    if (bounds.y < top) top = bounds.y - 12
    if (bounds.x + bounds.w > right) right = bounds.x + bounds.w + 12
    if (bounds.y + bounds.h > bottom) bottom = bounds.y + bounds.h + 12
  }
  return { x: left, y: top, w: right - left, h: bottom - top }
}

export function collectSectionContents(index: Map<string, Located>, section: Located) {
  const { node, siblings } = section
  const inverseSection = inverse(section.world)
  const area = { x: 0, y: 0, w: node.w, h: node.h }
  for (const sibling of [...siblings]) {
    if (sibling === node) continue
    const entry = index.get(sibling.id)
    if (!entry?.editable || !entry.visible) continue
    const local = multiply(inverseSection, entry.world)
    if (!corners({ x: 0, y: 0, w: sibling.w, h: sibling.h }, local).every(point => contains(area, point))) continue
    siblings.splice(siblings.indexOf(sibling), 1)
    relocate(entry, section)
    ;(node.children ??= []).push(sibling)
  }
}

export function boundsOf(entry: Located): Box {
  return boundingBox(corners({ x: 0, y: 0, w: entry.node.w, h: entry.node.h }, entry.world))
}

export function selectionEntries(index: Map<string, Located>, selection: string[], editable = false): Located[] {
  const selected = new Set(selection)
  return selection.flatMap(id => {
    const entry = index.get(id)
    if (!entry || (editable && !entry.editable)) return []
    let parent = entry.parent
    while (parent) {
      if (selected.has(parent.id)) return []
      parent = index.get(parent.id)?.parent
    }
    return [entry]
  })
}

export function selectionBounds(entries: Located[]): Box {
  return boundingBox(entries.flatMap(entry => corners({ x: 0, y: 0, w: entry.node.w, h: entry.node.h }, entry.world)))
}

export function moveWorld(entry: Located, delta: Point) {
  const [a, b, c, d] = inverse(entry.parentWorld)
  entry.node.x = round(entry.node.x + a * delta.x + c * delta.y)
  entry.node.y = round(entry.node.y + b * delta.x + d * delta.y)
}

export function relocate(entry: Located, destination?: Located) {
  const parentMatrix = destination?.world ?? identity
  const world = entry.world
  const center = transform(inverse(parentMatrix), transform(world, { x: entry.node.w / 2, y: entry.node.h / 2 }))
  entry.node.x = round(center.x - entry.node.w / 2)
  entry.node.y = round(center.y - entry.node.h / 2)
  entry.node.rotation = round(angle((Math.atan2(world[1], world[0]) - Math.atan2(parentMatrix[1], parentMatrix[0])) * 180 / Math.PI))
}

export function contains(box: Box, point: Point) {
  return point.x >= box.x && point.y >= box.y && point.x <= box.x + box.w && point.y <= box.y + box.h
}

export function intersects(a: Box, b: Box) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y
}

export function applyLayouts(nodes: SceneNode[]) {
  for (const node of nodes) {
    if (node.type === 'instance' || !node.children) continue
    applyLayouts(node.children)
    const layout = node.layout
    const children = node.children.filter(child => child.visible && child.type !== 'connector')
    if (!layout) continue
    const horizontal = layout.direction === 'horizontal'
    const length = horizontal ? 'w' : 'h'
    const breadth = horizontal ? 'h' : 'w'
    const main = horizontal ? 'x' : 'y'
    const cross = horizontal ? 'y' : 'x'
    const contentLength = children.reduce((sum, child) => sum + child[length], 0) + Math.max(0, children.length - 1) * layout.gap
    const contentBreadth = Math.max(0, ...children.map(child => child[breadth]))
    if (layout.hug) {
      node[length] = Math.max(1, contentLength + 2 * layout.padding)
      node[breadth] = Math.max(1, contentBreadth + 2 * layout.padding)
    }
    let offset = layout.padding
    for (const child of children) {
      const free = node[breadth] - 2 * layout.padding - child[breadth]
      child[main] = round(offset)
      child[cross] = round(layout.padding + free * ({ start: 0, center: .5, end: 1 }[layout.align]))
      offset += child[length] + layout.gap
    }
  }
}

export function allComponents(file: DesignFile): Map<string, SceneNode> {
  const components = new Map<string, SceneNode>()
  for (const page of file.pages) for (const { node } of sceneIndex(page.nodes).values()) {
    if (node.type === 'component') components.set(node.id, node)
  }
  return components
}

export function copyNodes(nodes: SceneNode[]): SceneNode[] {
  const copies = clone(nodes)
  const ids = new Map<string, string>()
  function assign(items: SceneNode[]) {
    for (const node of items) {
      const id = uid()
      ids.set(node.id, id)
      node.id = id
      if (node.children) assign(node.children)
    }
  }
  function remap(items: SceneNode[]) {
    for (const node of items) {
      if (node.link) node.link = ids.get(node.link) ?? node.link
      if (node.sourceId) node.sourceId = ids.get(node.sourceId) ?? node.sourceId
      if (node.connector) for (const end of [node.connector.start, node.connector.end]) {
        if (end.target) end.target = ids.get(end.target)
      }
      if (node.children) remap(node.children)
    }
  }
  assign(copies)
  remap(copies)
  return copies
}

export function copyFile(file: DesignFile): DesignFile {
  // Clone the whole forest together so cross-page component references stay linked.
  const forests = copyNodes(file.pages.map(page => makeNode('group', { x: 0, y: 0, w: 1, h: 1 }, { children: page.nodes })))
  return {
    ...makeFile(`${file.name} copy`),
    kind: file.kind,
    pages: file.pages.map((page, index) => ({
      id: uid(), name: page.name, nodes: forests[index].children ?? [],
      start: copiedStart(page, forests[index].children ?? []),
    })),
  }
}

export function makeInstance(source: SceneNode, point: Point): SceneNode {
  return makeNode('instance', { ...point, w: source.w, h: source.h }, {
    name: source.name, fill: source.fill, sourceId: source.id,
    children: [copyNodes([source])[0]],
  })
}

export function scaleChildren(node: SceneNode, sx: number, sy: number) {
  for (const child of node.children ?? []) {
    child.x = round(child.x * sx)
    child.y = round(child.y * sy)
    child.w = Math.max(1, round(child.w * sx))
    child.h = Math.max(1, round(child.h * sy))
    if (child.noteMinHeight !== undefined) child.noteMinHeight = Math.max(1, round(child.noteMinHeight * sy))
    if (child.fontSize) child.fontSize = round(child.fontSize * Math.min(sx, sy))
    if (child.children && child.type !== 'instance') scaleChildren(child, sx, sy)
  }
}

export function detachInstance(node: SceneNode, components: Map<string, SceneNode>) {
  const source = components.get(node.sourceId ?? '') ?? node.children?.[0]
  if (!source) return
  const content = copyNodes([source])[0]
  const sized = content.w === node.w && content.h === node.h
  const { id, x, y, w, h, rotation: nodeRotation, opacity, name, visible, locked, link } = node
  Object.assign(node, content, { id, x, y, w, h, rotation: nodeRotation, opacity, name, visible, locked, link, type: 'frame' })
  delete node.sourceId
  if (!sized && node.children) {
    scaleChildren(node, w / content.w, h / content.h)
    delete node.layout
  }
}

export function regularName(nodes: SceneNode[], type: NodeType) {
  const base = nodeNames[type]
  const used = new Set(nodes.map(node => node.name))
  if (!used.has(base)) return base
  let number = 2
  while (used.has(`${base} ${number}`)) number++
  return `${base} ${number}`
}

export function vectorPath(points: Vertex[], closed: boolean): string {
  if (!points.length) return ''
  let path = `M ${points[0].x} ${points[0].y}`
  const segment = (previous: Vertex, next: Vertex) => {
    const a = previous.out ?? previous
    const b = next.in ?? next
    return previous.out || next.in ? ` C ${a.x} ${a.y} ${b.x} ${b.y} ${next.x} ${next.y}` : ` L ${next.x} ${next.y}`
  }
  for (let i = 1; i < points.length; i++) path += segment(points[i - 1], points[i])
  return closed ? `${path}${segment(points[points.length - 1], points[0])} Z` : path
}

export function relocateVertex(vertex: Vertex, delta: Point): Vertex {
  const move = (point: Point) => ({ x: round(point.x + delta.x), y: round(point.y + delta.y) })
  return { ...move(vertex), in: vertex.in && move(vertex.in), out: vertex.out && move(vertex.out) }
}

export function vectorNode(vertices: Vertex[], closed: boolean, name: string): SceneNode {
  const bounds = boundingBox(vertices.flatMap(vertex => [vertex, ...(vertex.in ? [vertex.in] : []), ...(vertex.out ? [vertex.out] : [])]))
  return makeNode('vector', bounds, {
    name, closed, fill: 'none', stroke: '#D8F68D', strokeWidth: 2,
    points: vertices.map(vertex => relocateVertex(vertex, { x: -bounds.x, y: -bounds.y })),
    pathSize: { w: bounds.w, h: bounds.h },
  })
}
