import { makeNode, type Box, type SceneNode } from './model.js'

export const tableLimit = { rows: 100, columns: 30, characters: 2000 }
export const defaultTable = { w: 450, h: 156 }

export function readCells(rows: unknown): string[][] {
  if (!Array.isArray(rows) || !rows.length || rows.length > tableLimit.rows ||
    !rows.every(row => Array.isArray(row) && row.length <= tableLimit.columns &&
      row.every(value => typeof value === 'string' && value.length <= tableLimit.characters))) {
    throw Error('Use up to 100 rows, 30 columns and 2,000 characters per cell.')
  }
  const columns = Math.max(1, ...rows.map(row => row.length))
  return rows.map(row => Array.from({ length: columns }, (_, i) => row[i] ?? ''))
}

export function tabularText(text: string) {
  if (!text.includes('\t')) return
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t'))
  if (rows.some(row => row.length !== rows[0].length)) return
  return readCells(rows)
}

export function tableNode(bounds: Box, cells = Array.from({ length: 3 }, () => ['', '', ''])) {
  return makeNode('table', {
    ...bounds, w: Math.max(bounds.w, cells[0].length * 64), h: Math.max(bounds.h, cells.length * 36),
  }, { cells, fill: '#FFFFFF', stroke: '#A2ACAF', strokeWidth: 1, fontSize: 16 })
}

export function cellBox(table: SceneNode, row: number, column: number) {
  const cells = table.cells!
  const w = table.w / cells[0].length
  const h = table.h / cells.length
  return { x: column * w, y: row * h, w, h }
}

export function cellFont(table: SceneNode) {
  const { w, h } = cellBox(table, 0, 0)
  return Math.min(table.fontSize ?? 16, h / 2.2, w / 4)
}

export function resizeCells(table: SceneNode, rows: number, columns: number) {
  const cells = table.cells!
  const { w, h } = cellBox(table, 0, 0)
  table.cells = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: columns }, (_, c) => cells[r]?.[c] ?? ''))
  table.w = columns * w
  table.h = rows * h
}
