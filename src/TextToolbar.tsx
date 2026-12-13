import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { AlignStartVertical, Bold, List, Minus, Plus, Strikethrough, UserRound } from 'lucide-react'
import { clamp, round, stickyColors, type Box, type SceneNode } from './model'

export type TextPatch = Partial<Pick<SceneNode, 'text' | 'fontSize' | 'fontWeight' | 'textAlign' | 'fill' | 'fillEnd' | 'strike' | 'author'>>

export function boldWeight(node: SceneNode) {
  return (node.fontWeight ?? 400) >= 700 ? 400 : 700
}

const sizes = [1, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 42, 48, 56, 64, 72, 96, 120, 144, 192, 256, 384, 512, 768, 1024, 1600, 2400, 4000]
const preserveEditorFocus = (event: MouseEvent<HTMLButtonElement>) => event.preventDefault()

type Props = {
  node: SceneNode
  anchor: Box
  viewport: Pick<Box, 'w' | 'h'>
  bottomInset: number
  rulers: boolean
  onChange: (patch: TextPatch) => void
  onSizeEnter: () => void
}

export function TextToolbar({ node, anchor, viewport, bottomInset, rulers, onChange, onSizeEnter }: Props) {
  const bar = useRef<HTMLDivElement>(null)
  const sizeInput = useRef<HTMLInputElement>(null)
  const [extent, setExtent] = useState({ w: 0, h: 0, from: 0, to: 0 })
  const [signature, setSignature] = useState(false)
  useLayoutEffect(() => {
    const element = bar.current
    if (!element) return
    const heading = document.querySelector('.file-heading')
    const actions = document.querySelector('.header-actions')
    const measure = () => {
      const { offsetWidth: w, offsetHeight: h } = element
      const from = (heading?.getBoundingClientRect().right ?? 0) + 10
      const to = (actions?.getBoundingClientRect().left ?? 0) - 10
      setExtent(previous => previous.w === w && previous.h === h && previous.from === from && previous.to === to ? previous : { w, h, from, to })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (heading) observer.observe(heading)
    if (actions) observer.observe(actions)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [])

  const gutter = 8
  const above = anchor.y - extent.h - 28
  const below = anchor.y + anchor.h + 28
  const headerHeight = rulers ? 84 : 66
  const fitsBetween = extent.to - extent.from >= extent.w
  const topInset = fitsBetween ? (rulers ? 28 : gutter) : headerHeight
  const lastRow = Math.max(topInset, viewport.h - extent.h - bottomInset)
  const top = above < topInset && below <= lastRow && below >= topInset ? below : clamp(above, topInset, lastRow)
  const between = fitsBetween && top < headerHeight
  const left = clamp(anchor.x + anchor.w / 2 - extent.w / 2, between ? extent.from : gutter,
    between ? extent.to - extent.w : Math.max(gutter, viewport.w - extent.w - gutter))
  const fontSize = round(node.fontSize ?? 24)
  const bold = boldWeight(node) === 400
  const lines = (node.text ?? '').split('\n')
  const listed = lines.some(line => line.startsWith('• ')) && lines.every(line => !line.trim() || line.startsWith('• '))

  function toggleBullets() {
    const text = lines.map(line => listed ? line.replace(/^• /, '') :
      line.startsWith('• ') || (!line.trim() && lines.length > 1) ? line : '• ' + line).join('\n')
    if (text.length <= 50000) onChange({ text })
  }

  function stepSize(increase: boolean) {
    const pending = sizeInput.current?.valueAsNumber ?? fontSize
    const current = Number.isFinite(pending) ? pending : fontSize
    const next = increase ? sizes.find(size => size > current) : sizes.filter(size => size < current).at(-1)
    if (next !== undefined) onChange({ fontSize: next })
  }

  return <div ref={bar} className="text-toolbar" role="group" aria-label="Text formatting"
    style={{ left, top, maxWidth: Math.max(0, viewport.w - gutter * 2) }}>
    <button type="button" className="icon-button text-tool" aria-label="Bold" aria-pressed={bold} title="Bold (Ctrl+B)"
      onMouseDown={preserveEditorFocus} onClick={() => onChange({ fontWeight: boldWeight(node) })}><Bold size={16} /></button>
    <button type="button" className="icon-button text-tool" aria-label="Strikethrough" title="Strikethrough" aria-pressed={!!node.strike}
      onMouseDown={preserveEditorFocus} onClick={() => onChange({ strike: !node.strike })}><Strikethrough size={15} /></button>
    <button type="button" className="icon-button text-tool" aria-label="Bulleted list" title="Bulleted list" aria-pressed={listed}
      onMouseDown={preserveEditorFocus} onClick={toggleBullets}><List size={16} /></button>
    <div className="text-size-controls" role="group" aria-label="Font size controls">
      <button type="button" className="icon-button text-tool" aria-label="Smaller text" title="Smaller text" disabled={fontSize <= 1}
        onMouseDown={preserveEditorFocus} onClick={() => stepSize(false)}><Minus size={14} /></button>
      <input key={`${node.id}-${fontSize}`} ref={sizeInput} aria-label="Canvas font size" title="Font size in pixels" type="number" min={1} max={4000} step="any" defaultValue={fontSize}
        onFocus={event => event.currentTarget.select()} onBlur={event => {
          const field = event.currentTarget
          const value = field.valueAsNumber
          const next = Number.isFinite(value) ? round(clamp(value, 1, 4000)) : fontSize
          field.value = String(next)
          if (next !== fontSize) onChange({ fontSize: next })
        }} onKeyDown={event => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          event.stopPropagation()
          onSizeEnter()
        }} />
      <button type="button" className="icon-button text-tool" aria-label="Larger text" title="Larger text" disabled={fontSize >= 4000}
        onMouseDown={preserveEditorFocus} onClick={() => stepSize(true)}><Plus size={14} /></button>
    </div>
    <label className="text-align-control" title="Text alignment">
      <AlignStartVertical aria-hidden="true" size={14} />
      <select aria-label="Canvas text alignment" value={node.textAlign ?? 'start'}
        onChange={event => onChange({ textAlign: event.target.value as SceneNode['textAlign'] })}>
        <option value="start">Start</option><option value="center">Center</option><option value="end">End</option>
      </select>
    </label>
    {node.type === 'sticky' && <button type="button" className="icon-button text-tool" title="Sign this note" aria-label="Note author" aria-expanded={signature}
      onMouseDown={preserveEditorFocus} onClick={() => setSignature(!signature)}><UserRound size={15} /></button>}
    {node.type === 'sticky' && signature && <input className="note-author" dir="auto" aria-label="Author name" placeholder="Your name" autoFocus
      maxLength={40} defaultValue={node.author} onBlur={event => {
        const author = event.target.value.trim()
        if (author !== (node.author ?? '')) onChange({ author })
        setSignature(false)
      }} onKeyDown={event => {
        if (event.key === 'Escape') event.currentTarget.value = node.author ?? ''
        if (event.key === 'Enter' || event.key === 'Escape') { event.stopPropagation(); onSizeEnter() }
      }} />}
    {node.type === 'sticky' && !signature && <div className="sticky-colors" role="group" aria-label="Note colors">
      {stickyColors.map(({ name, fill }) => <button key={fill} type="button" className="note-swatch" title={`${name} note`} aria-label={`${name} note`}
        aria-pressed={node.fill === fill && !node.fillEnd} onMouseDown={preserveEditorFocus} onClick={() => onChange({ fill, fillEnd: undefined })}>
        <span style={{ backgroundColor: fill }} />
      </button>)}
    </div>}
  </div>
}
