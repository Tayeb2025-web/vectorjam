import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, ArrowLeft, ChevronRight, Frame, Play, RotateCcw, X } from 'lucide-react'
import { Artwork } from './Scene'
import type { ExportFormat } from './export'
import { sceneIndex, selectionBounds, type Page, type SceneNode } from './model'

export function Dialog({ title, close, children, className = '' }: { title: string; close: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} className={`dialog ${className}`} aria-label={title} onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div className="dialog-content">
      <header className="dialog-header"><h2>{title}</h2><button aria-label="Close dialog" title="Close" className="icon-button" onClick={close}><X size={19} /></button></header>
      {children}
    </div>
  </dialog>
}

export function ExportDialog(props: {
  name: string; count: number; bounds: { w: number; h: number }; close: () => void
  onExport: (format: ExportFormat, scale: number) => Promise<void>; onDocument: () => void
}) {
  const [format, setFormat] = useState<ExportFormat>('PNG')
  const [scale, setScale] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <Dialog title="Export artwork" close={props.close}>
    <div className="export-body">
      <div className="export-summary"><span className="selection-icon"><Frame size={18} /></span><div><strong>{props.name}</strong><span>{props.count} {props.count === 1 ? 'layer' : 'layers'} · {Math.round(props.bounds.w)} × {Math.round(props.bounds.h)} px</span></div></div>
      <fieldset className="export-form" disabled={busy}>
        <legend>Format</legend><div className="format-options">
          {(['PNG', 'SVG', 'JPG'] as const).map(option => <button type="button" key={option} className={format === option ? 'chosen' : ''} aria-pressed={format === option} onClick={() => { setFormat(option); setError('') }}>{option}</button>)}
        </div>
        <label className="export-scale">Scale <select className="full-input" value={scale} onChange={event => setScale(Number(event.target.value))}><option value={.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option><option value={3}>3×</option><option value={4}>4×</option></select></label>
      </fieldset>
      {error && <p className="dialog-error" role="alert">{error}</p>}
    </div>
    <footer className="dialog-footer">
      <button className="secondary-button" onClick={props.onDocument}>Download project</button>
      <button className="accent-button" disabled={busy} onClick={async () => {
        setBusy(true); setError('')
        try { await props.onExport(format, scale) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Export failed.') }
        finally { setBusy(false) }
      }}><ArrowDownToLine size={16} /> {busy ? 'Exporting…' : `Export ${format}`}</button>
    </footer>
  </Dialog>
}

export function PrototypeDialog({ frames, start, components, close }: { frames: SceneNode[]; start: string; components: Map<string, SceneNode>; close: () => void }) {
  const [journey, setJourney] = useState([start])
  const current = frames.find(frame => frame.id === journey.at(-1)) ?? frames[0]
  const frame = { ...current, x: 0, y: 0, rotation: 0 }
  const destinations = new Set<string>()
  function hotspots(node: SceneNode) {
    if (!node.visible) return
    if (node.link) destinations.add(node.link)
    if (node.type !== 'instance') node.children?.forEach(hotspots)
  }
  hotspots(frame)
  const navigate = (id: string) => { if (frames.some(candidate => candidate.id === id)) setJourney(previous => [...previous, id]) }
  return <Dialog title="Prototype preview" close={close} className="prototype-dialog">
    <div className="preview-controls">
      <button className="icon-button" aria-label="Previous frame" title="Previous frame" disabled={journey.length < 2} onClick={() => setJourney(previous => previous.slice(0, -1))}><ArrowLeft size={18} /></button>
      <button className="icon-button" aria-label="Restart prototype" title="Restart prototype" onClick={() => setJourney([start])}><RotateCcw size={16} /></button>
      <select className="full-input" aria-label="Preview frame" value={current.id} onChange={event => navigate(event.target.value)}>{frames.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
    </div>
    <div className="preview-stage">
      <svg width={frame.w} height={frame.h} viewBox={`0 0 ${frame.w} ${frame.h}`} aria-label={`Preview of ${frame.name}`}
        onClick={event => { const target = (event.target as Element).closest('[data-target]')?.getAttribute('data-target'); if (target) navigate(target) }}>
        <Artwork scope="preview" nodes={[frame]} components={components} links />
      </svg>
    </div>
    <div className="preview-footer"><span><Play size={13} /> {current.name}</span>{frames.filter(item => destinations.has(item.id)).map(item => <button key={item.id} className="secondary-button" onClick={() => navigate(item.id)}>Go to {item.name} <ChevronRight size={14} /></button>)}</div>
  </Dialog>
}

export function BoardPresentation({ page, components, close }: { page: Page; components: Map<string, SceneNode>; close: () => void }) {
  const [step, setStep] = useState(0)
  const visible = [...sceneIndex(page.nodes).values()].filter(entry => entry.visible)
  const sections = visible.filter(({ node }) => node.type === 'section')
  const stops = sections.length ? sections : visible.filter(({ node }) => node.type === 'sticky' || node.type === 'table')
  const end = stops.length
  const target = stops[step - 1]?.node
  const bounds = target ? { x: 0, y: 0, w: target.w, h: target.h } : selectionBounds(visible)
  const margin = .05 * Math.max(bounds.w, bounds.h)
  const viewBox = [bounds.x - margin, bounds.y - margin, bounds.w + margin * 2, bounds.h + margin * 2].join(' ')
  useEffect(() => {
    const navigate = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLSelectElement) return
      if (event.key === 'ArrowRight') setStep(current => Math.min(end, current + 1))
      else if (event.key === 'ArrowLeft') setStep(current => Math.max(0, current - 1))
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  }, [end])
  return <Dialog title="Board presentation" close={close} className="present-board">
    <svg viewBox={viewBox} aria-label="Presented artwork">
      <Artwork nodes={target ? [{ ...target, x: 0, y: 0, rotation: 0 }] : page.nodes} components={components} scope="board-preview" />
    </svg>
    <div className="preview-controls">
      <button className="icon-button" title="Previous" aria-label="Previous item" disabled={!step} onClick={() => setStep(step - 1)}><ArrowLeft size={17} /></button>
      <select className="full-input" aria-label="Present item" value={step} onChange={event => setStep(Number(event.target.value))}>
        <option value={0}>Overview · {page.name}</option>
        {stops.map(({ node }, i) => <option key={node.id} value={i + 1}>{i + 1}. {node.name}</option>)}
      </select>
      <button className="icon-button" title="Next" aria-label="Next item" disabled={step >= end} onClick={() => setStep(step + 1)}><ChevronRight size={18} /></button>
    </div>
  </Dialog>
}

export function ShortcutsDialog({ close }: { close: () => void }) {
  const keys = [
    ['Select / Pan', 'V / H'], ['Pan temporarily', 'Space'], ['Frame / Rectangle / Ellipse', 'F / R / O'], ['Line / Pen / Text', 'L / P / T'],
    ['Draw freehand / Erase strokes', 'D / E'], ['Draw a section', 'Shift S'], ['Draw a connector', 'C'],
    ['Stamp / Table', 'J / G'], ['Find on page', 'Ctrl F'], ['Next / previous table cell', 'Tab / ⇧ Tab'],
    ['Place a sticky note', 'S'], ['Bold while editing text', 'Ctrl B'], ['Finish editing text', 'Ctrl Enter'],
    ['Place images', 'Ctrl ⇧ K'], ['Finish vector', 'Enter'], ['Duplicate selection', 'Ctrl D'], ['Move selection', 'Arrow keys'],
    ['Move by 10 pixels', '⇧ Arrow keys'], ['Group / Ungroup', 'Ctrl G / Ctrl ⇧ G'], ['Auto layout', '⇧ A'],
    ['Create component', 'Ctrl Alt K'], ['Undo / Redo', 'Ctrl Z / Ctrl ⇧ Z'], ['Zoom to all / Selection', '⇧ 1 / ⇧ 2'],
    ['Actual size', '⇧ 0'], ['Present board or prototype', 'Ctrl Enter'], ['Save project', 'Ctrl S'], ['Download project', 'Ctrl ⇧ S'],
  ]
  return <Dialog title="Keyboard shortcuts" close={close} className="shortcuts-dialog"><dl className="shortcuts-list">
    {keys.map(([label, key]) => <div key={label}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}
  </dl></Dialog>
}
