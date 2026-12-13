import { useRef } from 'react'
import { Columns3, Minus, Plus, Rows3 } from 'lucide-react'
import { clamp, multiply, type Matrix, type Point, type SceneNode } from './model'
import { cellBox, cellFont, resizeCells, tableLimit } from './tables'
import { contrastingInk } from './Scene'

export type ActiveCell = { id: string; row: number; column: number }
type Props = {
  table: SceneNode
  matrix: Matrix
  anchor: Point
  viewport: { w: number; h: number }
  active?: ActiveCell
  onFocus: (cell?: ActiveCell) => void
  onEdit: (edit: (node: SceneNode) => void) => void
}

export function TableTools({ table, matrix, anchor, viewport, active, onFocus, onEdit }: Props) {
  const cells = table.cells!
  const rows = cells.length
  const cols = cells[0].length
  const submitted = useRef(false)

  if (active?.id === table.id) {
    const { row, column } = active
    const value = cells[row]?.[column]
    if (value === undefined) return null
    const { x, y, w, h } = cellBox(table, row, column)
    const size = cellFont(table)
    const transform = multiply(matrix, [1, 0, 0, 1, x, y])
    const save = (next: string, move = 0) => {
      if (submitted.current) return
      submitted.current = true
      const index = row * cols + column + move
      const grow = move === 1 && index === rows * cols && rows < tableLimit.rows
      if (value !== next || grow) onEdit(node => {
        if (grow) resizeCells(node, rows + 1, cols)
        node.cells![row][column] = next
      })
      if (move && index >= 0 && (grow || index < rows * cols)) {
        onFocus({ id: table.id, row: Math.floor(index / cols), column: index % cols })
      } else onFocus()
    }
    return <textarea aria-label="Edit table cell" data-edit-id={table.id} autoFocus dir="auto" className="canvas-text-edit table-cell-input"
      defaultValue={value} maxLength={tableLimit.characters} onFocus={event => event.target.select()}
      style={{ width: w, height: h, padding: `${size / 2}px ${size * .625}px`, fontSize: size, lineHeight: 1.25,
        fontWeight: row === 0 ? 650 : 400, background: table.fill === 'none' ? '#FFFFFF' : table.fill,
        color: contrastingInk(table.fill, '#25251D'), transform: `matrix(${transform.join(',')})` }}
      onBlur={event => save(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Tab' || event.key === 'Escape' || event.key === 'Enter' && !event.shiftKey ||
          (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault()
          event.stopPropagation()
          save(event.key === 'Escape' ? value : event.currentTarget.value, event.key === 'Tab' ? event.shiftKey ? -1 : 1 : 0)
        }
      }} />
  }

  const change = (r: number, c: number) => onEdit(node => resizeCells(node, r, c))
  return <div className="table-tools" role="group" aria-label="Table tools"
    style={{ left: clamp(anchor.x, 130, Math.max(130, viewport.w - 130)), top: clamp(anchor.y - 68, 68, viewport.h - 132) }}>
    <Rows3 size={15} /><button className="icon-button small" aria-label="Remove last row" title="Remove empty last row" disabled={rows === 1 || cells[rows - 1].some(Boolean)}
      onClick={() => change(rows - 1, cols)}><Minus size={14} /></button>
    <span>{rows}</span>
    <button className="icon-button small" aria-label="Add row" title="Add row" disabled={rows >= tableLimit.rows}
      onClick={() => change(rows + 1, cols)}><Plus size={14} /></button>
    <div className="header-divider" />
    <Columns3 size={15} /><button className="icon-button small" aria-label="Remove last column" title="Remove empty last column" disabled={cols === 1 || cells.some(row => row[cols - 1])}
      onClick={() => change(rows, cols - 1)}><Minus size={14} /></button>
    <span>{cols}</span>
    <button className="icon-button small" aria-label="Add column" title="Add column" disabled={cols >= tableLimit.columns}
      onClick={() => change(rows, cols + 1)}><Plus size={14} /></button>
  </div>
}
