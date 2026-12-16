import { boundingBox, identity, inverse, isCanvasContainer, nodeMatrix, round, transform, type ConnectorEnd, type ConnectorRoute, type Located, type Matrix, type Point, type SceneNode } from './model.js'

export const connectorRoutes: { id: ConnectorRoute; label: string }[] = [
  { id: 'elbow', label: 'Elbow connector' }, { id: 'curve', label: 'Curved connector' }, { id: 'straight', label: 'Straight connector' },
]

const normals = {
  top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
}
const sides = Object.keys(normals) as (keyof typeof normals)[]
const vector = (from: Point, to: Point) => ({ x: to.x - from.x, y: to.y - from.y })
const offset = (point: Point, direction: Point, amount: number) => ({ x: point.x + direction.x * amount, y: point.y + direction.y * amount })
const length = ({ x, y }: Point) => Math.hypot(x, y)
const unit = (vector: Point) => offset({ x: 0, y: 0 }, vector, 1 / (length(vector) || 1))
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const axis = ({ x, y }: Point) => Math.abs(x) >= Math.abs(y) ? { x: Math.sign(x) || 1, y: 0 } : { x: 0, y: Math.sign(y) }

export function connectorEndPoint(node: SceneNode, end: ConnectorEnd): Point {
  return { x: end.x * node.w / (node.pathSize?.w ?? node.w), y: end.y * node.h / (node.pathSize?.h ?? node.h) }
}

export function connectorEndAt(entry: Located, point: Point, tolerance: number): ConnectorEnd {
  const { x, y } = transform(inverse(entry.world), point)
  const distances = [Math.abs(y), Math.abs(x - entry.node.w), Math.abs(y - entry.node.h), Math.abs(x)]
  const nearest = Math.min(...distances)
  return { ...point, target: entry.node.id, side: nearest <= tolerance ? sides[distances.indexOf(nearest)] : undefined }
}

export function connectorContainer(index: Map<string, Located>, start: ConnectorEnd, end: ConnectorEnd) {
  const ancestors = new Set<string>()
  for (let entry = start.target ? index.get(start.target) : undefined; entry?.parent; entry = index.get(entry.parent.id)) ancestors.add(entry.parent.id)
  for (let entry = end.target ? index.get(end.target) : undefined; entry?.parent; entry = index.get(entry.parent.id)) {
    const parent = index.get(entry.parent.id)
    if (parent?.editable && ancestors.has(parent.node.id) && isCanvasContainer(parent.node)) return parent
  }
}

function attachment(end: ConnectorEnd, target: Located, toward: Point, toParent: Matrix) {
  const { w, h } = target.node
  const center = { x: w / 2, y: h / 2 }
  const aim = vector(center, transform(inverse(target.world), toward))
  const ray = axis({ x: aim.x / w, y: aim.y / h })
  const normal = end.side ? normals[end.side] : ray
  const local = offset(center, normal, normal.x ? w / 2 : h / 2)
  const point = transform(toParent, transform(target.world, local))
  const tip = transform(toParent, transform(target.world, offset(local, normal, 1)))
  return { point, normal: unit(vector(point, tip)) }
}

function elbows(a: Point, b: Point, u: Point, v: Point, reach: number) {
  u = axis(u)
  v = axis(v)
  const start = offset(a, u, reach)
  const end = offset(b, v, reach)
  let bends: Point[]
  if (u.x !== 0 && v.x !== 0) {
    if (dot(vector(start, end), u) >= 0 && dot(vector(end, start), v) >= 0) {
      const x = (start.x + end.x) / 2
      bends = [{ x, y: start.y }, { x, y: end.y }]
    } else {
      const y = start.y === end.y ? start.y + reach : (start.y + end.y) / 2
      bends = [{ x: start.x, y }, { x: end.x, y }]
    }
  } else if (u.y !== 0 && v.y !== 0) {
    if (dot(vector(start, end), u) >= 0 && dot(vector(end, start), v) >= 0) {
      const y = (start.y + end.y) / 2
      bends = [{ x: start.x, y }, { x: end.x, y }]
    } else {
      const x = start.x === end.x ? start.x + reach : (start.x + end.x) / 2
      bends = [{ x, y: start.y }, { x, y: end.y }]
    }
  } else {
    const corner = u.x ? { x: end.x, y: start.y } : { x: start.x, y: end.y }
    const forward = dot(vector(start, corner), u) >= 0 && dot(vector(end, corner), v) >= 0
    bends = [forward ? corner : { x: start.x + end.x - corner.x, y: start.y + end.y - corner.y }]
  }
  return [a, start, ...bends, end, b].filter((point, i, points) => i === 0 || length(vector(points[i - 1], point)) > .001)
}

function updateConnector(node: SceneNode, start: ConnectorEnd, end: ConnectorEnd, parentWorld: Matrix, index: Map<string, Located>) {
  if (!node.connector) return
  const toParent = inverse(parentWorld)
  const find = (end: ConnectorEnd) => {
    const target = end.target ? index.get(end.target) : undefined
    return target?.node.type === 'connector' ? undefined : target
  }
  const source = find(start)
  const destination = find(end)
  const center = (entry: Located) => transform(entry.world, { x: entry.node.w / 2, y: entry.node.h / 2 })
  const from = source && attachment(start, source, destination ? center(destination) : transform(parentWorld, end), toParent)
  const to = destination && attachment(end, destination, source ? center(source) : transform(parentWorld, start), toParent)
  const a = from?.point ?? start
  const b = to?.point ?? end
  const difference = vector(a, b)
  const span = length(difference)
  const u = from?.normal ?? axis(difference)
  const v = to?.normal ?? axis(vector(b, a))
  const route = node.connector.route
  const reach = Math.max(6, Math.min(24, span * .20))
  const points = route === 'elbow' ? elbows(a, b, u, v, reach) : route === 'curve' ? [a, offset(a, u, span * .35), offset(b, v, span * .35), b] : [a, b]
  const previous = points.at(-2) ?? a
  const backward = unit(vector(b, previous))
  const arrowSize = Math.min(Math.max(8, node.strokeWidth * 3.5), length(vector(b, previous)) * .75)
  const base = offset(b, backward, arrowSize)
  const normal = { x: -backward.y, y: backward.x }
  const wings = [offset(base, normal, arrowSize * .48), offset(base, normal, -arrowSize * .48)]
  const { x, y, w, h } = boundingBox([...points, ...wings])
  const local = (point: Point) => ({ x: round(point.x - x), y: round(point.y - y) })
  const coordinates = (point: Point) => { const { x, y } = local(point); return `${x} ${y}` }
  let path = `M${coordinates(a)}`
  if (route === 'curve') path += ` C${points.slice(1).map(coordinates).join(' ')}`
  else {
    for (let i = 1; i < points.length - 1; i++) {
      const corner = points[i]
      const approach = vector(corner, points[i - 1])
      const departure = vector(corner, points[i + 1])
      const radius = Math.min(8, length(approach) / 2, length(departure) / 2)
      path += ` L${coordinates(offset(corner, unit(approach), radius))} Q${coordinates(corner)} ${coordinates(offset(corner, unit(departure), radius))}`
    }
    path += ` L${coordinates(b)}`
  }
  path += ` M${coordinates(wings[0])} L${coordinates(b)} L${coordinates(wings[1])}`
  Object.assign(node, { x: round(x), y: round(y), w: round(w), h: round(h), rotation: 0, path, pathSize: { w: round(w), h: round(h) } })
  node.connector = {
    route,
    start: { ...start, ...local(a), target: source?.node.id },
    end: { ...end, ...local(b), target: destination?.node.id },
  }
}

export function placeConnector(node: SceneNode, start: ConnectorEnd, end: ConnectorEnd, index: Map<string, Located>, parent?: Located) {
  const parentWorld = parent?.world ?? identity
  const local = inverse(parentWorld)
  updateConnector(node, { ...start, ...transform(local, start) }, { ...end, ...transform(local, end) }, parentWorld, index)
}

export function syncConnectors(index: Map<string, Located>) {
  for (const { node, parentWorld } of index.values()) {
    if (!node.connector) continue
    const { start, end } = node.connector
    const matrix = nodeMatrix(node)
    const local = (point: ConnectorEnd) => ({ ...point, ...transform(matrix, connectorEndPoint(node, point)) })
    updateConnector(node, local(start), local(end), parentWorld, index)
  }
}
