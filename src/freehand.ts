import { boundingBox, makeNode, round, type Point } from './model'

export type Brush = 'pencil' | 'marker' | 'highlighter'
export type BrushSettings = { size: 0 | 1 | 2; color?: string }
export type Ink = { color: string; width: number; opacity: number }

export const brushes = {
  pencil: { label: 'Pencil', widths: [2, 4, 7], opacity: 1 },
  marker: { label: 'Marker', widths: [5, 9, 15], opacity: 1 },
  highlighter: { label: 'Highlighter', widths: [10, 20, 32], opacity: .38 },
} as const

export function freehandPath(points: Point[], origin: Point = { x: 0, y: 0 }) {
  const position = (point: Point) => `${round(point.x - origin.x)} ${round(point.y - origin.y)}`
  let path = `M ${position(points[0])}`
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    path += ` Q ${position(a)} ${position(middle)}`
  }
  const last = position(points[points.length - 1])
  return points.length > 2 ? `${path} Q ${last} ${last}` : `${path} L ${last}`
}

export function freehandNode(points: Point[], ink: Ink, name: string) {
  const bounds = boundingBox(points)
  const padding = ink.width / 2
  const box = { x: bounds.x - padding, y: bounds.y - padding, w: bounds.w + ink.width, h: bounds.h + ink.width }
  return makeNode('vector', box, {
    name, fill: 'none', stroke: ink.color, strokeWidth: ink.width, opacity: ink.opacity,
    path: freehandPath(points, box), pathSize: { w: box.w, h: box.h },
  })
}
