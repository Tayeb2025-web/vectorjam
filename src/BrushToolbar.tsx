import type { CSSProperties } from 'react'
import { Blend, Highlighter, Pencil, PenLine } from 'lucide-react'
import { brushes, type Brush, type BrushSettings } from './freehand'

const brushIcons = { pencil: Pencil, marker: PenLine, highlighter: Highlighter }
const sizes = [0, 1, 2] as const
const sizeLabels = ['Fine', 'Medium', 'Wide']
const colors = [
  ['Red', '#DB413F'], ['Orange', '#F07C39'], ['Yellow', '#F5C542'], ['Green', '#35A86B'],
  ['Blue', '#3589DB'], ['Violet', '#8656DF'], ['White', '#FFFFFF'],
] as const

type Props = {
  brush: Brush
  settings: BrushSettings
  neutral: string
  onBrush: (brush: Brush) => void
  onChange: (change: Partial<BrushSettings>) => void
}

export function BrushToolbar({ brush, settings, neutral, onBrush, onChange }: Props) {
  const color = settings.color ?? neutral
  const palette = [['Default ink', neutral] as const, ...colors]

  return <div className="brush-toolbar" role="group" aria-label="Brush settings">
    <div className="brush-group" role="group" aria-label="Brush type">
      {(Object.keys(brushes) as Brush[]).map(key => {
        const Icon = brushIcons[key]
        const { label } = brushes[key]
        return <button key={key} type="button" className="icon-button brush-button" title={label} aria-label={label}
          aria-pressed={key === brush} onClick={() => onBrush(key)}><Icon size={16} /></button>
      })}
    </div>
    <div className="brush-group" role="group" aria-label="Stroke width">
      {sizes.map(size => <button key={size} type="button" className="icon-button brush-button" aria-label={sizeLabels[size]}
        aria-pressed={size === settings.size} title={`${sizeLabels[size]} · ${brushes[brush].widths[size]} px`}
        onClick={() => onChange({ size })}>
        <span className="brush-width" style={{ height: 2 + size * 2 }} />
      </button>)}
    </div>
    <div className="brush-group brush-palette" role="group" aria-label="Stroke color">
      {palette.map(([label, swatch], index) => <button key={label} type="button" className="icon-button brush-swatch" title={label}
        aria-label={label} aria-pressed={index === 0 ? !settings.color : settings.color?.toLowerCase() === swatch.toLowerCase()}
        onClick={() => onChange({ color: index ? swatch : undefined })}>
        <span style={{ '--swatch': swatch } as CSSProperties} />
      </button>)}
      <label className={`brush-custom${palette.some(([, swatch]) => swatch.toLowerCase() === color.toLowerCase()) ? '' : ' active'}`} title="Custom ink color">
        <Blend size={17} aria-hidden="true" />
        <input type="color" aria-label="Custom ink color" value={color} onChange={event => onChange({ color: event.currentTarget.value })} />
      </label>
    </div>
  </div>
}
