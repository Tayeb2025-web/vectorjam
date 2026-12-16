import type { CSSProperties } from 'react'
import { cellBox, cellFont } from './tables.js'
import { fontCss, nodeMatrix, round, stickySize, vectorPath, type SceneNode } from './model.js'

let measureContext: CanvasRenderingContext2D | null | undefined
export function textStyle(node: SceneNode): CSSProperties {
  return {
    fontFamily: fontCss[node.font ?? 'Inter'], fontSize: node.fontSize ?? 24, fontWeight: node.fontWeight ?? 400,
    lineHeight: node.lineHeight ?? 1.25, letterSpacing: node.tracking ?? 0,
    textDecoration: node.strike ? 'line-through' : undefined,
  }
}

export function textInset(node: SceneNode) {
  return node.type === 'sticky' ? Math.min(16, node.w / 8) : 0
}

export function contrastingInk(paper: string, fallback: string) {
  if (!/^#[\da-f]{6}$/i.test(paper)) return fallback
  const rgb = [1, 3, 5].map(start => {
    const channel = Number.parseInt(paper.slice(start, start + 2), 16) / 255
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
  })
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > .22 ? '#25251D' : '#F6F4EC'
}

export function textPaint(node: SceneNode, paint = node.fill) {
  return node.type === 'sticky' ? contrastingInk(node.fill, '#F6F4EC') : paint
}

function textFlow(node: SceneNode) {
  const style = textStyle(node)
  const fontSize = Number(style.fontSize)
  const step = fontSize * Number(style.lineHeight)
  const text = node.text ?? ''
  const inset = textInset(node)
  const maxWidth = node.w - inset * 2
  const fallback = textDirection(text)
  const lines: { text: string; direction: 'rtl' | 'ltr' }[] = []
  if (typeof document !== 'undefined') measureContext ??= document.createElement('canvas').getContext('2d')
  if (measureContext) measureContext.font = `${style.fontWeight} ${fontSize}px ${style.fontFamily}`
  const width = (value: string) => {
    const length = Array.from(value).length
    return (measureContext?.measureText(value).width ?? length * fontSize * .56) + Math.max(0, length - 1) * Number(style.letterSpacing)
  }
  for (const paragraph of text.split(/\r\n?|\n/)) {
    const direction = node.textDirection && node.textDirection !== 'auto' ? node.textDirection : textDirection(paragraph, fallback)
    const addLine = (line: string) => lines.push({ text: line.trimEnd(), direction })
    let line = ''
    for (const word of paragraph.match(/\S+\s*|\s+/gu) ?? []) {
      if (line && width((line + word).trimEnd()) > maxWidth) {
        addLine(line)
        line = ''
      }
      if (width(word.trimEnd()) <= maxWidth) {
        line += word
        continue
      }
      for (const character of word) {
        if (line && width(line + character) > maxWidth) {
          addLine(line)
          line = ''
        }
        line += character
      }
    }
    addLine(line)
  }
  return { style, step, lines, inset, baseline: fontSize * .79 + (step - fontSize) / 2 }
}

function textDirection(text: string, fallback: 'rtl' | 'ltr' = 'ltr') {
  const letter = text.match(/\p{L}/u)?.[0]
  return letter ? /[\u0590-\u08ff\ufb1d-\ufeff]/u.test(letter) ? 'rtl' : 'ltr' : fallback
}

function flowHeight(node: SceneNode) {
  const { lines, step, inset } = textFlow(node)
  return round(lines.length * step + inset * 2 + (node.author && node.type === 'sticky' ? 25 : 0))
}

export function noteMinHeight(node: SceneNode, contentHeight?: number) {
  if (node.noteMinHeight !== undefined) return node.noteMinHeight
  // Legacy notes used their computed height as their minimum. Keep larger manually sized notes.
  return node.h <= (contentHeight ?? flowHeight(node)) + .5 ? Math.min(node.h, stickySize.h) : node.h
}

export function textHeight(node: SceneNode) {
  const contentHeight = flowHeight(node)
  return Math.max(node.type === 'sticky' ? noteMinHeight(node, contentHeight) : node.h, contentHeight)
}

function Lettering({ node, paint }: { node: SceneNode; paint: string }) {
  const { style, step, lines, baseline, inset } = textFlow(node)
  const align = node.textAlign ?? 'start'
  const middle = align === 'center'
  const sticky = node.type === 'sticky'
  return <text fill={textPaint(node, paint)} stroke={sticky ? undefined : node.stroke} strokeWidth={sticky ? undefined : node.strokeWidth}
    aria-label={node.text || undefined} style={{ ...style, whiteSpace: 'pre' }} textAnchor={middle ? 'middle' : align}>
    {lines.map(({ text, direction }, index) => {
      const x = middle ? node.w / 2 : ((align === 'end') !== (direction === 'rtl')) ? node.w - inset : inset
      return <tspan key={index} x={x} y={inset + baseline + index * step} direction={direction} style={{ unicodeBidi: 'embed' }}>{text}</tspan>
    })}
  </text>
}

function cellText(node: SceneNode, row: number, text: string): SceneNode {
  const { w } = cellBox(node, 0, 0)
  const size = cellFont(node)
  return { ...node, type: 'text', w: w - size * 1.25, text, fontSize: size,
    stroke: 'none', fontWeight: row === 0 ? 650 : 400, textDirection: 'auto' }
}

export function fitTableRows(node: SceneNode) {
  if (!node.cells) return
  let height = node.h / node.cells.length
  const padding = cellFont(node)
  node.cells.forEach((row, r) => row.forEach(text => {
    if (text) height = Math.max(height, flowHeight(cellText(node, r, text)) + padding)
  }))
  node.h = round(height * node.cells.length)
}

type ShapeProps = { node: SceneNode; paint: string; hit: boolean; hideText: boolean }
function Shape({ node, paint, hit, hideText }: ShapeProps) {
  const { w, h, type, stroke, strokeWidth } = node
  const radius = Math.min(node.radius, w / 2, h / 2)
  const common = { fill: paint, stroke, strokeWidth }
  switch (type) {
    case 'table': {
      const ink = contrastingInk(node.fill, '#25251D')
      const size = cellFont(node)
      return <>{node.cells?.map((row, r) => row.map((value, c) => {
        const box = cellBox(node, r, c)
        return <g key={r + '-' + c} data-cell={hit ? r + '-' + c : undefined} transform={`translate(${box.x} ${box.y})`}>
          <rect width={box.w} height={box.h} {...common} fill={hit && paint === 'none' ? 'transparent' : paint} />
          {!r && <rect width={box.w} height={box.h} fill={ink} opacity=".07" />}
          {value && <svg x={size * .625} y={size / 2} width={box.w - size * 1.25} height={box.h - size / 2} overflow="hidden" pointerEvents="none">
            <Lettering node={cellText(node, r, value)} paint={ink} />
          </svg>}
        </g>
      }))}</>
    }
    case 'section':
      return <rect className="section-surface" width={w} height={h} rx={radius} {...common}
        fill={hit && paint === 'none' ? 'transparent' : paint} stroke={stroke === 'none' ? '#899481' : stroke}
        strokeWidth={stroke === 'none' ? 1 : strokeWidth} vectorEffect={stroke === 'none' ? 'non-scaling-stroke' : undefined} />
    case 'frame':
    case 'component':
    case 'rect':
      return <rect width={w} height={h} rx={radius} {...common} fill={hit && paint === 'none' ? 'transparent' : paint} />
    case 'ellipse':
      return <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...common} fill={hit && paint === 'none' ? 'transparent' : paint} />
    case 'line': {
      const y1 = node.flipY ? h : 0
      const y2 = node.flipY ? 0 : h
      return <>
        {hit && <line className="stroke-hit" x2={w} y1={y1} y2={y2} stroke="transparent" strokeWidth={Math.max(10, strokeWidth)} />}
        <line x2={w} y1={y1} y2={y2} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" />
      </>
    }
    case 'text':
      return <>
        {hit && <rect width={w} height={h} fill="transparent" />}
        {!hideText && <Lettering node={node} paint={paint} />}
      </>
    case 'sticky': {
      const foldWidth = round(Math.min(24, w / 5, h / 4))
      const foldHeight = round(foldWidth * .72)
      const foldTop = round(h - foldHeight)
      const paper = `M${radius} 0H${w - radius}Q${w} 0 ${w} ${radius}V${h - radius}Q${w} ${h} ${w - radius} ${h}H${foldWidth}L0 ${foldTop}V${radius}Q0 0 ${radius} 0Z`
      const fold = `M0 ${foldTop}Q${foldWidth * .42} ${foldTop + foldHeight * .12} ${foldWidth * .84} ${foldTop}Q${foldWidth * .75} ${foldTop + foldHeight * .56} ${foldWidth} ${h}Z`
      return <>
        {paint === 'none' ? <rect width={w} height={h} rx={radius} {...common} fill={hit ? 'transparent' : 'none'} /> : <>
          <path d={paper} {...common} />
          <path d={fold} fill={textPaint(node)} opacity=".2" pointerEvents="none" />
        </>}
        {!hideText && (node.text?.trim() || !hit ? <Lettering node={node} paint={paint} /> :
          <g opacity=".55" pointerEvents="none" aria-hidden="true"><Lettering node={{ ...node, text: 'Write a note…' }} paint={paint} /></g>)}
        {node.author && <text x={24} y={h - 14} direction={textDirection(node.author)}
          textAnchor={textDirection(node.author) === 'rtl' ? 'end' : 'start'} fill={textPaint(node)} opacity=".72"
          fontSize={12} fontWeight={500} fontFamily={fontCss.Inter} pointerEvents="none">
          {node.author.length * 7 > w - 36 ? node.author.slice(0, Math.max(1, Math.floor((w - 36) / 7) - 1)) + '…' : node.author}
        </text>}
      </>
    }
    case 'connector':
    case 'vector': {
      const d = node.points ? vectorPath(node.points, node.closed ?? false) : node.path
      const size = node.pathSize ?? node
      const transform = `scale(${w / size.w} ${h / size.h})`
      return <>
        {hit && <path className={`stroke-hit${type === 'connector' ? ' connector-hit' : ''}`} d={d} transform={transform} fill="none" stroke="transparent" strokeWidth={Math.max(strokeWidth, 9)} />}
        <path {...common} fill={type === 'connector' ? 'none' : common.fill} d={d} transform={transform} strokeLinecap="round" strokeLinejoin="round" />
      </>
    }
    case 'image':
      return <>
        <image href={node.src} width={w} height={h} preserveAspectRatio={node.imageFit === 'stretch' ? 'none' : node.imageFit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice'} />
        {stroke !== 'none' && <rect width={w} height={h} rx={radius} fill="none" stroke={stroke} strokeWidth={strokeWidth} />}
      </>
    default: return null
  }
}

type ArtworkProps = {
  nodes: SceneNode[]
  components: Map<string, SceneNode>
  scope: string
  interactive?: boolean
  links?: boolean
  editing?: Pick<SceneNode, 'id' | 'fill' | 'fillEnd' | 'h' | 'author'>
}

type LayerProps = Omit<ArtworkProps, 'nodes'> & { node: SceneNode; instances: Set<string> }
function Layer({ node: original, components, scope, interactive, links, editing, instances }: LayerProps) {
  const hideText = editing?.id === original.id
  const node = hideText ? { ...original, ...editing } : original
  if (!node.visible) return null
  const prefix = `${scope}-${node.id}`
  const clipId = `${prefix}-clip`
  const gradientId = `${prefix}-gradient`
  const shadowId = `${prefix}-shadow`
  const clipped = node.clip || node.type === 'image'
  const gradient = node.fillEnd && node.fill !== 'none'
  const linked = links ? node.link : undefined
  const transform = `matrix(${nodeMatrix(node).join(' ')})`

  if (node.type === 'instance') {
    const source = components.get(node.sourceId ?? '') ?? node.children?.[0]
    if (!source || instances.has(source.id) || instances.size > 24) return null
    const chain = new Set(instances).add(source.id)
    const content = { ...source, x: 0, y: 0, rotation: 0, visible: true, link: undefined }
    return <g transform={transform} opacity={node.opacity} data-layer={interactive ? node.id : undefined} data-target={linked}>
      {interactive && <rect width={node.w} height={node.h} fill="transparent" />}
      <g transform={`scale(${node.w / source.w} ${node.h / source.h})`}>
        <Layer node={content} components={components} scope={prefix} instances={chain} />
      </g>
    </g>
  }
  return <g transform={transform} opacity={node.opacity} data-layer={interactive ? node.id : undefined}
    data-layer-type={interactive ? node.type : undefined} data-target={linked}>
    {(clipped || gradient || node.shadow) && <defs>
      {clipped && <clipPath id={clipId}><rect width={node.w} height={node.h} rx={Math.min(node.radius, node.w / 2, node.h / 2)} /></clipPath>}
      {gradient && <linearGradient id={gradientId} x2="100%" y2="100%">
        <stop offset="0%" stopColor={node.fill} /><stop offset="100%" stopColor={node.fillEnd} />
      </linearGradient>}
      {node.shadow && <filter id={shadowId} x="-60%" y="-60%" width="220%" height="230%">
        <feDropShadow dx="0" dy={node.type === 'sticky' ? 3 : 8} stdDeviation={node.type === 'sticky' ? 4 : 10}
          floodColor="#101012" floodOpacity={node.type === 'sticky' ? .18 : .28} />
      </filter>}
    </defs>}
    <g filter={node.shadow ? `url(#${shadowId})` : undefined}>
      <g clipPath={node.type === 'image' ? `url(#${clipId})` : undefined}>
        <Shape node={node} paint={gradient ? `url(#${gradientId})` : node.fill} hit={Boolean(interactive || linked)} hideText={hideText} />
      </g>
      {node.children && <g clipPath={clipped ? `url(#${clipId})` : undefined}>
        {node.children.map(child => <Layer key={child.id} node={child} components={components} scope={scope} interactive={interactive} links={links} editing={editing} instances={instances} />)}
      </g>}
    </g>
  </g>
}

export function Artwork({ nodes, ...props }: ArtworkProps) {
  const instances = new Set<string>()
  return <>{nodes.map(node => <Layer key={node.id} node={node} instances={instances} {...props} />)}</>
}
