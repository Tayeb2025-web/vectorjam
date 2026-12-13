import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { AlignHorizontalDistributeCenter, AlignHorizontalJustifyCenter, AlignHorizontalJustifyEnd, AlignHorizontalJustifyStart, AlignVerticalDistributeCenter, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, ArrowDownToLine, ArrowDownUp, ArrowRight, ChevronDown, ChevronRight, Circle, Component, Diamond, Eye, EyeOff, Folder, Frame, Image, Layers3, LockKeyhole, LockKeyholeOpen, Minus, MousePointer2, Move, PenTool, Plus, Scan, Search, Square, StickyNote, Table2, Type, X } from 'lucide-react'
import { boardFrames, canHaveFill, clamp, fonts, isContainer, isFrame, isTextLayer, nodeNames, round, sceneIndex, type Box, type NodeType, type Page, type Point, type SceneNode, type Tool } from './model'
import { connectorRoutes } from './connectors'

const icons = { frame: Frame, section: Scan, group: Folder, rect: Square, ellipse: Circle, line: Minus, connector: ArrowRight, text: Type, sticky: StickyNote, vector: PenTool, image: Image, component: Component, instance: Diamond, table: Table2 }
export function NodeIcon({ type, size = 15 }: { type: NodeType; size?: number }) {
  const Icon = icons[type]
  return <Icon className={type === 'component' || type === 'instance' ? 'asset-type' : undefined} size={size} aria-hidden="true" />
}

export type DropPlace = 'before' | 'inside' | 'after'
type LayerProps = {
  pages: Page[]; page: Page; selection: string[]; onSelect: (ids: string[]) => void
  findRequest: number; onLocate: (id: string) => void
  onPage: (id: string) => void; onAddPage: () => void; onRenamePage: (id: string, name: string) => void
  onRename: (id: string, name: string) => void; renameLayer?: string; onRenameDone: () => void
  onVisibility: (node: SceneNode) => void; onLock: (node: SceneNode) => void
  onDrop: (dragged: string, target: string, place: DropPlace) => void
  onContext: (point: Point, id: string) => void; onPageContext: (point: Point, id: string) => void
  components: Map<string, SceneNode>; onInstance: (node: SceneNode) => void
}

export function LayersPanel(props: LayerProps) {
  const { page, selection } = props
  const [activeTab, setTab] = useState<'layers' | 'assets'>('layers')
  const [search, setSearch] = useState(false)
  useEffect(() => {
    if (!props.findRequest) return
    setTab('layers')
    setSearch(true)
  }, [props.findRequest])
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [renamePage, setRenamePage] = useState<string>()
  const [drop, setDrop] = useState<{ id: string; place: DropPlace }>()
  const index = useMemo(() => sceneIndex(page.nodes), [page.nodes])
  const tab = props.renameLayer ? 'layers' : activeTab
  const normalize = (text: string) => text.toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\s]+/g, ' ')
  const filter = props.renameLayer ? '' : normalize(query.trim())
  const results: string[] = []
  const ancestors = new Set<string>()
  selection.forEach(id => {
    let current = index.get(id)?.parent
    while (current) { ancestors.add(current.id); current = index.get(current.id)?.parent }
  })

  function rows(nodes: SceneNode[], depth = 0): ReactNode[] {
    return [...nodes].reverse().flatMap(node => {
      const selected = selection.includes(node.id)
      const hasChildren = Boolean(node.children?.length && node.type !== 'instance')
      const expanded = Boolean(props.renameLayer && ancestors.has(node.id)) || (open[node.id] ?? (ancestors.has(node.id) || depth === 0 && node === page.nodes[0]))
      const match = filter && [node.name, nodeNames[node.type], node.text, node.author, ...(node.cells?.flat() ?? [])]
        .find(text => text && normalize(text).includes(filter))
      const matches = !filter || Boolean(match)
      if (match && index.get(node.id)?.visible) results.push(node.id)
      const renderedChildren = hasChildren && (expanded || search && filter) ? rows(node.children ?? [], depth + 1) : []
      if (!matches && !renderedChildren.length) return []
      const target = drop?.id === node.id ? `drop-${drop.place}` : ''
      function place(event: React.DragEvent<HTMLDivElement>): DropPlace {
        const rect = event.currentTarget.getBoundingClientRect()
        const fraction = (event.clientY - rect.top) / rect.height
        if (fraction > .25 && fraction < .75 && isContainer(node)) return 'inside'
        return fraction < .5 ? 'before' : 'after'
      }
      return [<div key={node.id} className={`layer-row ${selected ? 'selected' : ''} ${node.visible ? '' : 'hidden-layer'} ${target}`}
        style={{ '--depth': depth } as CSSProperties} role="treeitem" aria-level={depth + 1} aria-selected={selected} aria-expanded={hasChildren ? expanded : undefined}
        onContextMenu={event => { event.preventDefault(); props.onContext({ x: event.clientX, y: event.clientY }, node.id) }}
        onDragOver={event => { if (event.dataTransfer.types.includes('application/x-vectorroom-layer')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDrop({ id: node.id, place: place(event) }) } }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined) }}
        onDrop={event => { event.preventDefault(); const id = event.dataTransfer.getData('application/x-vectorroom-layer'); if (id) props.onDrop(id, node.id, place(event)); setDrop(undefined) }}>
        <button className="disclosure" onClick={() => setOpen(previous => ({ ...previous, [node.id]: !expanded }))} tabIndex={hasChildren ? 0 : -1} disabled={!hasChildren} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.name}`}>
          {hasChildren && (expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />)}
        </button>
        {props.renameLayer === node.id ? <input autoFocus className="inline-rename" aria-label="Layer name" defaultValue={node.name} onFocus={event => event.currentTarget.select()}
          onBlur={event => { props.onRename(node.id, event.currentTarget.value); props.onRenameDone() }}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = node.name; event.currentTarget.blur() } }} /> :
          <button className="layer-name" draggable onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-vectorroom-layer', node.id) }} onDragEnd={() => setDrop(undefined)}
            onClick={event => {
              if (match && !event.shiftKey && index.get(node.id)?.visible) props.onLocate(node.id)
              else props.onSelect(event.shiftKey ? (selected ? selection.filter(id => id !== node.id) : [...selection, node.id]) : [node.id])
            }} title={match || node.name}>
            <NodeIcon type={node.type} /><span dir="auto">{match || node.name}</span>
          </button>}
        <div className="layer-actions">
          <button type="button" aria-label={`${node.visible ? 'Hide' : 'Show'} ${node.name}`} title={node.visible ? 'Hide layer' : 'Show layer'} className={!node.visible ? 'forced' : ''} onClick={() => props.onVisibility(node)}>{node.visible ? <Eye size={13} /> : <EyeOff size={13} />}</button>
          <button type="button" aria-label={`${node.locked ? 'Unlock' : 'Lock'} ${node.name}`} title={node.locked ? 'Unlock layer' : 'Lock layer'} className={node.locked ? 'forced' : ''} onClick={() => props.onLock(node)}>{node.locked ? <LockKeyhole size={12} /> : <LockKeyholeOpen size={12} />}</button>
        </div>
      </div>, ...renderedChildren]
    })
  }

  const content = tab === 'layers' ? rows(page.nodes) : []
  return <aside className="layers-panel" id="layers-panel" aria-label="Pages and layers">
    <section className="pages-block">
      <div className="panel-heading"><h2>Pages</h2><button className="icon-button small" title="Add page" aria-label="Add page" onClick={props.onAddPage}><Plus size={16} /></button></div>
      <div className="page-list">
        {props.pages.map(item => <div className={`page-row ${item.id === page.id ? 'active-page' : ''}`} key={item.id}
          onContextMenu={event => { event.preventDefault(); props.onPageContext({ x: event.clientX, y: event.clientY }, item.id) }}>
          {renamePage === item.id ? <input autoFocus className="inline-rename" aria-label="Page name" defaultValue={item.name} onFocus={event => event.currentTarget.select()}
            onBlur={event => { props.onRenamePage(item.id, event.currentTarget.value); setRenamePage(undefined) }}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = item.name; event.currentTarget.blur() } }} /> :
            <button onClick={() => { props.onPage(item.id); setQuery('') }} onDoubleClick={() => setRenamePage(item.id)} title="Double-click to rename" aria-current={item.id === page.id ? 'page' : undefined}>
              <span className="page-indicator" /><span>{item.name}</span>
            </button>}
        </div>)}
      </div>
    </section>
    <section className="navigator-block">
      <div className="panel-heading navigator-header"><div className="navigator-tabs" aria-label="Layer navigator">
        <button className={tab === 'layers' ? 'current' : ''} aria-pressed={tab === 'layers'} onClick={() => { setTab('layers'); setQuery('') }}><Layers3 size={14} /> Layers</button>
        <button className={tab === 'assets' ? 'current' : ''} aria-pressed={tab === 'assets'} onClick={() => { setTab('assets'); setSearch(false); setQuery('') }}><Component size={14} /> Assets</button>
      </div>{tab === 'layers' && <button className="icon-button small" title={search ? 'Close search' : 'Search layers'} aria-label={search ? 'Close search' : 'Search layers'} onClick={() => { setSearch(!search); setQuery('') }}>{search ? <X size={15} /> : <Search size={15} />}</button>}</div>
      {search && <div className="layer-search"><Search size={14} /><input key={props.findRequest} autoFocus dir="auto" type="search" aria-label="Find a layer" placeholder="Find notes, text, layers" value={query}
        onFocus={event => event.target.select()} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape') { setSearch(false); setQuery('') }
          if (event.key === 'Enter' && results.length && !event.nativeEvent.isComposing) {
            const next = (results.indexOf(selection[0]) + 1) % results.length
            props.onLocate(results[next])
          }
        }} /></div>}
      <div className="layer-scroll">
        {tab === 'layers' ? <div role="tree" aria-label="Layer hierarchy" aria-multiselectable="true">
          {content.length ? content : <p className="panel-empty">{query ? 'No matching layers.' : 'Your layers will appear here.'}</p>}
        </div> : <div className="assets-list">
          {[...props.components.values()].map(node => <button className="asset-card" key={node.id} onClick={() => props.onInstance(node)} title={`Insert ${node.name}`}>
            <span className="asset-thumb"><Component size={25} /></span><span>{node.name}</span><Plus size={15} />
          </button>)}
          {!props.components.size && <p className="panel-empty">Create a component from a layer to reuse it here.</p>}
        </div>}
      </div>
    </section>
  </aside>
}

type NumericProps = { label: string; symbol?: ReactNode; value: number; change: (value: number) => void; min?: number; max?: number; suffix?: string; step?: number }
export function Numeric({ label, symbol, value, change, min = -1000000, max = 1000000, suffix, step = 1 }: NumericProps) {
  const rounded = round(value)
  return <label className="numeric" title={label}>
    {symbol && <span aria-hidden="true" className="field-symbol">{symbol}</span>}
    <input key={rounded} type="number" aria-label={label} defaultValue={rounded} min={min} max={max} step={step}
      onFocus={event => event.currentTarget.select()} onBlur={event => {
        const current = event.currentTarget
        const next = current.valueAsNumber
        if (Number.isFinite(next) && rounded !== next) change(clamp(next, min, max))
        else current.value = String(rounded)
      }} onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') { event.currentTarget.value = String(rounded); event.currentTarget.blur() }
      }} />
    {suffix && <span className="numeric-suffix" aria-hidden="true">{suffix}</span>}
  </label>
}

function Paint({ label, color, change }: { label: string; color: string; change: (value: string) => void }) {
  return <div className="paint-field">
    <input type="color" aria-label={`${label} color`} value={color === 'none' ? '#222222' : color} onChange={event => change(event.currentTarget.value.toUpperCase())} />
    <input type="text" key={color} aria-label={`${label} hex`} defaultValue={color.replace('#', '').toUpperCase()} maxLength={7}
      onFocus={event => event.currentTarget.select()} onBlur={event => {
        const current = event.currentTarget
        const value = current.value.trim().replace(/^#/, '')
        const expanded = value.length === 3 ? Array.from(value, char => char + char).join('') : value
        if (/^[\da-f]{6}$/i.test(expanded)) change(`#${expanded.toUpperCase()}`)
        else current.value = color.replace('#', '').toUpperCase()
      }} onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') { event.currentTarget.value = color; event.currentTarget.blur() }
      }} spellCheck={false} />
  </div>
}

function Section({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <section className="inspector-section"><header><h3>{title}</h3>{action}</header>{children}</section>
}

export const alignments = [
  { value: 'left', title: 'Align left', icon: AlignHorizontalJustifyStart },
  { value: 'center-x', title: 'Align horizontal centers', icon: AlignHorizontalJustifyCenter },
  { value: 'right', title: 'Align right', icon: AlignHorizontalJustifyEnd },
  { value: 'top', title: 'Align top', icon: AlignVerticalJustifyStart },
  { value: 'center-y', title: 'Align vertical centers', icon: AlignVerticalJustifyCenter },
  { value: 'bottom', title: 'Align bottom', icon: AlignVerticalJustifyEnd },
  { value: 'distribute-x', title: 'Distribute horizontally', icon: AlignHorizontalDistributeCenter },
  { value: 'distribute-y', title: 'Distribute vertically', icon: AlignVerticalDistributeCenter },
] as const
export type Alignment = typeof alignments[number]['value']

type InspectorProps = {
  node?: SceneNode; selected: SceneNode[]; bounds?: Box; editable: boolean; tool: Tool; page: Page
  tab: 'design' | 'prototype'; onTab: (tab: 'design' | 'prototype') => void
  onPatch: (patch: Partial<SceneNode>) => void; onAlign: (alignment: Alignment) => void
  onExport: () => void; onGroup: () => void; onUngroup: () => void; onComponent: () => void; onAutoLayout: () => void
  onInstance: (node: SceneNode) => void; onDetach: () => void; onStart: (id?: string) => void
  onPreview: () => void; onPreset: (name: string, w: number, h: number) => void
  onRename: (name: string) => void; onTextEdit: (id: string) => void
}

export function Inspector(props: InspectorProps) {
  const { node, selected, bounds, editable, tab, page, onPatch } = props
  const artboards = boardFrames(page.nodes)
  const isStart = node && artboards.some(candidate => candidate.id === node.id)
  const input = (property: 'x' | 'y' | 'w' | 'h', label: string, symbol: string) => <Numeric label={label} symbol={symbol} value={node?.[property] ?? 0} min={property === 'w' || property === 'h' ? 1 : undefined} max={100000} change={value => onPatch({ [property]: value })} />
  const iconAction = (label: string, action: () => void, remove?: boolean) => <button type="button" className="icon-button small" title={label} aria-label={label} onClick={action}>{remove ? <Minus size={15} /> : <Plus size={15} />}</button>

  function alignmentRow(single = false) {
    return <div className="alignment-row">{alignments.map(({ value, title, icon: Icon }) => <button className="icon-button small" key={value} aria-label={title} title={title}
      disabled={value.startsWith('distribute') ? selected.length < 3 : single && !editable} onClick={() => props.onAlign(value)}><Icon size={15} /></button>)}</div>
  }

  return <aside className="inspector" id="inspector-panel" aria-label="Inspector">
    <div className="inspector-tabs" role="tablist" aria-label="Inspector tools">
      <button aria-selected={tab === 'design'} role="tab" onClick={() => props.onTab('design')}>Design</button>
      <button aria-selected={tab === 'prototype'} role="tab" onClick={() => props.onTab('prototype')}>Prototype</button>
    </div>
    <div className="inspector-scroll">
      {tab === 'prototype' ? <>
        <Section title="Flow start">
          <select aria-label="Flow starting frame" className="full-input" value={page.start ?? ''} onChange={event => props.onStart(event.target.value || undefined)}>
            <option value="">First frame on page</option>{artboards.map(frame => <option key={frame.id} value={frame.id}>{frame.name}</option>)}
          </select>
          {isStart && node && page.start !== node.id && <button className="secondary-button full-button" onClick={() => props.onStart(node.id)}>Start from {node.name}</button>}
        </Section>
        <Section title="Interaction">
          {node ? <fieldset disabled={!editable} className="inspector-fields">
            <div className="field-row"><MousePointer2 size={15} /> <span>On click</span><ArrowRight size={14} /><span>Navigate to</span></div>
            <select aria-label="Navigate to frame" className="full-input" value={node.link ?? ''} onChange={event => onPatch({ link: event.target.value || undefined })}>
              <option value="">Choose destination</option>{artboards.filter(frame => frame.id !== node.id).map(frame => <option key={frame.id} value={frame.id}>{frame.name}</option>)}
            </select>
          </fieldset> : <p className="panel-empty inset">Select a layer inside a frame to make it clickable.</p>}
        </Section>
        <Section title="Preview"><button className="secondary-button full-button" disabled={!artboards.length} onClick={props.onPreview}>Play prototype <ArrowRight size={15} /></button></Section>
      </> : node ? <>
        <div className="inspector-selection"><span className="selection-icon"><NodeIcon type={node.type} size={17} /></span>
          <div><input key={node.name} aria-label="Selected layer name" defaultValue={node.name} disabled={!editable}
            onFocus={event => event.currentTarget.select()} onBlur={event => { const name = event.currentTarget.value.trim(); if (name && name !== node.name) props.onRename(name); else event.currentTarget.value = node.name }}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = node.name; event.currentTarget.blur() } }} />
            <span>{nodeNames[node.type]}{!editable && ' · Locked'}</span>
          </div>
        </div>
        <fieldset className="inspector-fields" disabled={!editable}>
          {node.connector ? <Section title="Connection">
            <select aria-label="Connector path" className="full-input" value={node.connector.route} onChange={event => {
              const route = connectorRoutes.find(item => item.id === event.target.value)
              if (route && node.connector) onPatch({ connector: { ...node.connector, route: route.id } })
            }}>{connectorRoutes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select>
            <div className="below"><Numeric label="Opacity" symbol="◐" min={0} max={100} value={node.opacity * 100} change={opacity => onPatch({ opacity: opacity / 100 })} suffix="%" /></div>
          </Section> : <Section title="Transform">
            {alignmentRow(true)}
            <div className="field-grid">{input('x', 'X position', 'X')}{input('y', 'Y position', 'Y')}{input('w', 'Width', 'W')}{input('h', 'Height', 'H')}
              <Numeric label="Rotation" symbol="∠" value={node.rotation} change={rotation => onPatch({ rotation })} suffix="°" />
              <Numeric label="Opacity" symbol="◐" min={0} max={100} value={node.opacity * 100} change={opacity => onPatch({ opacity: opacity / 100 })} suffix="%" />
            </div>
            {node.type !== 'text' && node.type !== 'line' && node.type !== 'vector' && node.type !== 'group' && node.type !== 'ellipse' && node.type !== 'instance' &&
              <div className="field-grid below"><Numeric label="Corner radius" symbol="⌜" min={0} max={50000} value={node.radius} change={radius => onPatch({ radius })} />
                {isFrame(node) && <label className="toggle-label"><input type="checkbox" checked={node.clip ?? false} onChange={event => onPatch({ clip: event.target.checked })} /> Clip</label>}
              </div>}
          </Section>}
          {isTextLayer(node) && <Section title="Typography">
            <select className="full-input" aria-label="Font family" value={node.font ?? 'Inter'} onChange={event => onPatch({ font: fonts.find(font => font === event.target.value) })}>{fonts.map(font => <option key={font}>{font}</option>)}</select>
            <div className="field-grid below">
              <Numeric label="Font size" symbol="Aa" value={node.fontSize ?? 24} min={1} max={4000} change={fontSize => onPatch({ fontSize })} />
              <select className="full-input" aria-label="Font weight" value={node.fontWeight ?? 400} onChange={event => onPatch({ fontWeight: Number(event.target.value) })}>
                {[['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <Numeric label="Line height multiplier" symbol="↕" value={node.lineHeight ?? 1.25} min={.5} max={5} step={.05} change={lineHeight => onPatch({ lineHeight })} />
              <Numeric label="Letter spacing" symbol="↔" value={node.tracking ?? 0} min={-300} max={1000} step={.1} change={tracking => onPatch({ tracking })} />
              <select className="full-input" aria-label="Text alignment" value={node.textAlign ?? 'start'} onChange={event => onPatch({ textAlign: event.target.value as SceneNode['textAlign'] })}><option value="start">Start</option><option value="center">Center</option><option value="end">End</option></select>
              <select className="full-input" aria-label="Text direction" value={node.textDirection ?? 'auto'} onChange={event => onPatch({ textDirection: event.target.value as SceneNode['textDirection'] })}><option value="auto">Auto dir.</option><option value="ltr">LTR</option><option value="rtl">RTL</option></select>
            </div>
            <button className="secondary-button full-button below" onClick={() => props.onTextEdit(node.id)}>Edit text</button>
          </Section>}
          {canHaveFill(node) && <Section title="Fill" action={iconAction(node.fill === 'none' ? 'Add fill' : 'Remove fill', () => onPatch(node.fill === 'none' ? { fill: '#C8D2ED' } : { fill: 'none', fillEnd: undefined }), node.fill !== 'none')}>
            {node.fill !== 'none' && <>
              <div className="paint-row"><Paint label="Fill" color={node.fill} change={fill => onPatch({ fill })} />
                <select className="full-input" aria-label="Fill type" value={node.fillEnd ? 'gradient' : 'solid'} onChange={event => onPatch({ fillEnd: event.target.value === 'gradient' ? '#D9FA83' : undefined })}><option value="solid">Solid</option><option value="gradient">Linear</option></select>
              </div>
              {node.fillEnd && <div className="below"><Paint label="Gradient end" color={node.fillEnd} change={fillEnd => onPatch({ fillEnd })} /></div>}
            </>}
          </Section>}
          {node.type !== 'group' && node.type !== 'instance' && <Section title="Stroke" action={iconAction(node.stroke === 'none' ? 'Add stroke' : 'Remove stroke', () => onPatch({ stroke: node.stroke === 'none' ? '#788087' : 'none' }), node.stroke !== 'none')}>
            {node.stroke !== 'none' && <div className="paint-row"><Paint label="Stroke" color={node.stroke} change={stroke => onPatch({ stroke })} />
              <Numeric label="Stroke width" value={node.strokeWidth} min={0} max={5000} step={.25} change={strokeWidth => onPatch({ strokeWidth })} suffix="px" /></div>}
          </Section>}
          {node.type === 'image' && <Section title="Image"><select className="full-input" aria-label="Image sizing" value={node.imageFit ?? 'cover'} onChange={event => onPatch({ imageFit: event.target.value as SceneNode['imageFit'] })}><option value="cover">Fill bounds</option><option value="contain">Fit image</option><option value="stretch">Stretch</option></select></Section>}
          {node.type !== 'instance' && <Section title="Effects" action={iconAction(node.shadow ? 'Remove drop shadow' : 'Add drop shadow', () => onPatch({ shadow: !node.shadow }), node.shadow)}>
            {node.shadow && <div className="field-row"><Circle size={13} /> Drop shadow</div>}
          </Section>}
          {isFrame(node) && <Section title="Auto layout" action={iconAction(node.layout ? 'Remove auto layout' : 'Add auto layout', () => node.layout ? onPatch({ layout: undefined }) : props.onAutoLayout(), Boolean(node.layout))}>
            {node.layout && <>
              <div className="field-grid">
                <select className="full-input" aria-label="Layout direction" value={node.layout.direction} onChange={event => onPatch({ layout: { ...node.layout!, direction: event.target.value as 'horizontal' | 'vertical' } })}><option value="vertical">Vertical</option><option value="horizontal">Horizontal</option></select>
                <select className="full-input" aria-label="Layout cross-axis alignment" value={node.layout.align} onChange={event => onPatch({ layout: { ...node.layout!, align: event.target.value as 'start' | 'center' | 'end' } })}><option value="start">Start</option><option value="center">Center</option><option value="end">End</option></select>
                <Numeric label="Layout gap" symbol="Gap" value={node.layout.gap} min={0} max={5000} change={gap => onPatch({ layout: { ...node.layout!, gap } })} />
                <Numeric label="Layout padding" symbol="Pad" value={node.layout.padding} min={0} max={5000} change={padding => onPatch({ layout: { ...node.layout!, padding } })} />
              </div>
              <label className="toggle-label below"><input type="checkbox" checked={node.layout.hug} onChange={event => onPatch({ layout: { ...node.layout!, hug: event.target.checked } })} /> Hug content</label>
            </>}
          </Section>}
          <Section title="Layer">
            {node.type === 'component' ? <button className="secondary-button full-button" onClick={() => props.onInstance(node)}><Diamond size={14} /> Insert instance</button> :
              node.type === 'instance' ? <button className="secondary-button full-button" onClick={props.onDetach}>Detach instance</button> :
                <button className="secondary-button full-button" onClick={props.onComponent}><Component size={15} /> Create component</button>}
            {node.type === 'group' && <button className="secondary-button full-button below" onClick={props.onUngroup}>Ungroup</button>}
          </Section>
        </fieldset>
      </> : selected.length > 1 ? <>
        <div className="inspector-selection"><span className="selection-icon"><Layers3 size={16} /></span><div><strong>{selected.length} layers</strong><span>Multiple selection</span></div></div>
        <Section title="Arrange">{alignmentRow()}{bounds && <div className="field-row">{round(bounds.w)} × {round(bounds.h)} px</div>}</Section>
        <Section title="Group"><div className="field-grid"><button className="secondary-button" onClick={props.onGroup}>Group</button><button className="secondary-button" onClick={props.onAutoLayout}><ArrowDownUp size={14} /> Auto layout</button></div>
          <button className="secondary-button full-button below" onClick={props.onComponent}><Component size={15} /> Create component</button>
        </Section>
      </> : <>
        <div className="inspector-selection"><span className="selection-icon"><Move size={17} /></span><div><strong>{props.tool === 'frame' ? 'Draw a frame' : 'Canvas'}</strong><span>{page.name}</span></div></div>
        <Section title="Frame presets"><div className="presets">
          {[['Desktop', 1440, 900], ['Tablet', 768, 1024], ['Phone', 390, 844], ['Square', 1080, 1080]].map(([name, w, h]) => <button className="secondary-button" key={name} onClick={() => props.onPreset(String(name), Number(w), Number(h))}>{name}<span>{w} × {h}</span></button>)}
        </div></Section>
        <p className="panel-empty inset">Select a layer to edit its position and appearance.</p>
      </>}
      {tab === 'design' && <Section title="Export"><button className="secondary-button full-button" onClick={props.onExport}><ArrowDownToLine size={15} /> Export {selected.length ? 'selection' : 'page'}</button></Section>}
    </div>
  </aside>
}
