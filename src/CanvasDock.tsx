import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, ChevronDown, Circle, CornerUpRight, Eraser, Focus, Frame, Hand, ImagePlus, Magnet, Minus, MousePointer2, Pencil, PenTool, Plus, Ruler, Scan, Search, Shapes, Spline, Square, Stamp as StampIcon, StickyNote, Table2, Type, X } from 'lucide-react'
import { BrushToolbar } from './BrushToolbar'
import { connectorRoutes } from './connectors'
import type { Brush, BrushSettings } from './freehand'
import { stickyColors, type ConnectorRoute, type Tool } from './model'
import { shapes, stamps, type Shape, type Stamp } from './symbols'

const drawingTools = [
  { id: 'select', icon: MousePointer2, label: 'Select', key: 'V' },
  { id: 'hand', icon: Hand, label: 'Pan', key: 'H' },
  { id: 'freehand', icon: Pencil, label: 'Draw', key: 'D' },
  { id: 'sticky', icon: StickyNote, label: 'Sticky note', key: 'S' },
  { id: 'text', icon: Type, label: 'Text', key: 'T' },
  { id: 'pen', icon: PenTool, label: 'Pen', key: 'P' },
  { id: 'eraser', icon: Eraser, label: 'Eraser', key: 'E' },
  { id: 'section', icon: Scan, label: 'Section', key: 'Shift+S' },
  { id: 'table', icon: Table2, label: 'Table', key: 'G' },
  { id: 'stamp', icon: StampIcon, label: 'Stamp', key: 'J' },
] as const

const shapeTools = [
  { id: 'frame', icon: Frame, label: 'Frame', key: 'F' },
  { id: 'rect', icon: Square, label: 'Rectangle', key: 'R' },
  { id: 'ellipse', icon: Circle, label: 'Ellipse', key: 'O' },
  { id: 'line', icon: Minus, label: 'Line', key: 'L' },
] as const

const connectorTool = { id: 'connector', label: 'Connector', key: 'C' } as const
const connectorIcons = { elbow: CornerUpRight, curve: Spline, straight: ArrowUpRight }
export const canvasTools = [...drawingTools, ...shapeTools, connectorTool]
export type CanvasMenu = 'shapes' | 'view'

type Props = {
  tool: Tool
  onTool: (tool: Tool) => void
  onImage: () => void
  menu?: CanvasMenu
  onMenu: (menu?: CanvasMenu) => void
  zoom: number
  onZoom: (zoom: number) => void
  hasSelection: boolean
  fit: (selectionOnly?: boolean) => void
  rulers: boolean
  onRulers: (value: boolean) => void
  snap: boolean
  onSnap: (value: boolean) => void
  brush: Brush
  brushSettings: BrushSettings
  canvasInk: string
  onBrush: (brush: Brush) => void
  onBrushChange: (change: Partial<BrushSettings>) => void
  connectorRoute: ConnectorRoute
  onConnector: (route: ConnectorRoute) => void
  paper: string
  onPaper: (fill: string) => void
  shape: Shape
  onShape: (shape: Shape) => void
  stamp: Stamp
  onStamp: (stamp: Stamp) => void
}

function ShapePalette(props: Props) {
  const [query, setQuery] = useState('')
  const matches = (label: string) => label.toLowerCase().includes(query.toLowerCase().trim())
  const connectors = connectorRoutes.map(({ id, label }) => {
    const Icon = connectorIcons[id]
    return { label, icon: <Icon size={22} />, action: () => props.onConnector(id), active: props.tool === 'connector' && props.connectorRoute === id }
  })
  const primitives = shapeTools.map(({ id, label, icon: Icon, key }) => ({
    label, icon: <Icon size={21} />, action: () => props.onTool(id), active: props.tool === id, key,
  }))
  function symbols(flow: boolean) {
    return shapes.filter(shape => Boolean(shape.flow) === flow).map(shape => ({
      label: shape.name, action: () => props.onShape(shape), active: props.tool === 'shape' && props.shape === shape,
      icon: <svg aria-hidden="true" width="23" height="23" viewBox="-6 -6 112 112" fill="none" stroke="currentColor" strokeWidth="6" strokeLinejoin="round">
        <path d={shape.path} transform={shape.wide ? 'translate(0 16) scale(1 .68)' : undefined} />
      </svg>,
    }))
  }
  const groups = [
    { name: 'Connections', items: [...connectors, primitives[3]] },
    { name: 'Basic', items: [...primitives.slice(1, 3), ...symbols(false)] },
    { name: 'Flowchart', items: symbols(true) },
    { name: 'More', items: [primitives[0], { label: 'Place image', icon: <ImagePlus size={21} />, active: false,
      action: () => { props.onMenu(undefined); props.onImage() } }] },
  ].map(group => ({ ...group, items: group.items.filter(item => matches(item.label) || matches(group.name)) })).filter(group => group.items.length)
  return <div className="shape-panel" id="drawing-shapes" role="group" aria-label="Shape tools">
    <div className="board-panel-title"><strong>Shapes</strong>
      <button className="icon-button small" aria-label="Close shapes" onClick={() => props.onMenu(undefined)}><X size={16} /></button>
    </div>
    <label className="shape-search"><Search size={15} />
      <input aria-label="Search shapes" autoFocus placeholder="Search shapes" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) groups[0]?.items[0].action() }} />
    </label>
    <div className="shape-list">
      {!groups.length && <p>No matching shapes</p>}
      {groups.map(group => <div key={group.name} className="shape-group">
        <strong>{group.name}</strong>
        <div className="shape-grid">
          {group.items.map(item => <button type="button" key={item.label} title={item.label} aria-label={item.label}
            aria-pressed={item.active} onClick={item.action}>{item.icon}</button>)}
        </div>
      </div>)}
    </div>
  </div>
}

export function CanvasDock(props: Props) {
  const { tool, menu, onMenu, zoom } = props
  const chrome = useRef<HTMLDivElement>(null)
  const shapesTrigger = useRef<HTMLButtonElement>(null)
  const viewTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!menu) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !chrome.current?.contains(event.target)) onMenu(undefined)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [menu, onMenu])

  const activeShape = shapeTools.find(item => item.id === tool)
  const connecting = tool === 'connector'
  const ShapeIcon = connecting ? connectorIcons[props.connectorRoute] : activeShape?.icon ?? Shapes
  const zoomPercent = Math.round(zoom * 100)

  function applyView(action: () => void) {
    action()
    onMenu(undefined)
    viewTrigger.current?.focus({ preventScroll: true })
  }

  return <div className="canvas-chrome" ref={chrome} onKeyDown={event => {
    if (event.key !== 'Escape' || !menu) return
    event.stopPropagation()
    onMenu(undefined)
    const trigger = menu === 'shapes' ? shapesTrigger.current : viewTrigger.current
    trigger?.focus({ preventScroll: true })
  }}>
    {tool === 'freehand' && !menu && <BrushToolbar brush={props.brush} settings={props.brushSettings} neutral={props.canvasInk}
      onBrush={props.onBrush} onChange={props.onBrushChange} />}
    {tool === 'sticky' && !menu && <div className="brush-toolbar paper-tray" role="group" aria-label="Sticky colors">
      {stickyColors.map(({ name, fill }) => <button key={fill} title={name} aria-label={name + ' paper'}
        aria-pressed={props.paper === fill} onClick={() => props.onPaper(fill)}>
        <span className="paper" style={{ backgroundColor: fill }}>{props.paper === fill && <Check size={14} />}</span>
      </button>)}
    </div>}
    {tool === 'stamp' && !menu && <div className="brush-toolbar stamp-tray" role="group" aria-label="Stamps">
      {stamps.map(stamp => <button key={stamp.name} title={stamp.name} aria-label={stamp.name + ' stamp'}
        aria-pressed={props.stamp === stamp} onClick={() => props.onStamp(stamp)}>
        <svg viewBox="-6 -6 112 112" width="26" height="26" aria-hidden="true"><path d={stamp.path} fill={stamp.color}/></svg>
      </button>)}
    </div>}
    {menu === 'shapes' && <ShapePalette {...props} />}
    <div className="drawing-dock" role="group" aria-label="Drawing tools">
      {drawingTools.map(({ id, icon: Icon, label, key }) => <button key={id} type="button"
        className={`icon-button dock-button dock-${id}${tool === id ? ' active' : ''}`}
        aria-label={label} aria-pressed={tool === id} data-tooltip={`${label} · ${key}`} onClick={() => props.onTool(id)}>
        {id === 'sticky' ? <span className="paper-stack"><span className="paper" style={{ backgroundColor: props.paper }} /></span> : <Icon size={18} />}
      </button>)}
      <div className="shapes-wrap">
        <button type="button" ref={shapesTrigger} className={`icon-button dock-button shapes-button${activeShape || connecting || menu === 'shapes' || tool === 'shape' ? ' active' : ''}`} aria-label="Shapes"
          aria-expanded={menu === 'shapes'} aria-controls="drawing-shapes" data-tooltip={connecting ? 'Connector · C' : activeShape?.label ?? 'Shapes and image'}
          onClick={() => onMenu(menu === 'shapes' ? undefined : 'shapes')}><ShapeIcon size={17} /><ChevronDown size={12} /></button>
      </div>
    </div>

    <div className="canvas-zoom" role="group" aria-label="Canvas view">
      <button className="icon-button" title="Zoom out" aria-label="Zoom out" onClick={() => props.onZoom(zoom / 1.25)}><Minus size={15} /></button>
      <div className="zoom-wrap">
        <button className="zoom-trigger" ref={viewTrigger} aria-label={`Zoom ${zoomPercent}% and view options`} aria-expanded={menu === 'view'} aria-controls="canvas-view-menu"
          onClick={() => onMenu(menu === 'view' ? undefined : 'view')}>{zoomPercent}% <ChevronDown size={11} /></button>
        {menu === 'view' && <div className="popover zoom-menu" id="canvas-view-menu" role="group" aria-label="View options">
          <button onClick={() => applyView(() => props.fit())}><Focus size={15} /><span>Fit all</span><kbd aria-hidden="true">Shift 1</kbd></button>
          <button disabled={!props.hasSelection} onClick={() => applyView(() => props.fit(true))}><Focus size={15} /><span>Fit selection</span><kbd aria-hidden="true">Shift 2</kbd></button>
          <button onClick={() => applyView(() => props.onZoom(1))}><span>Actual size</span><kbd aria-hidden="true">Shift 0</kbd></button>
          <div className="menu-line" />
          <button aria-label="Toggle snapping" aria-pressed={props.snap} onClick={() => props.onSnap(!props.snap)}><Magnet size={15} /><span>Snapping</span>{props.snap && <Check size={14} />}</button>
          <button aria-label="Toggle rulers" aria-pressed={props.rulers} onClick={() => props.onRulers(!props.rulers)}><Ruler size={15} /><span>Rulers</span>{props.rulers && <Check size={14} />}</button>
        </div>}
      </div>
      <button className="icon-button" title="Zoom in" aria-label="Zoom in" onClick={() => props.onZoom(zoom * 1.25)}><Plus size={15} /></button>
    </div>
  </div>
}
