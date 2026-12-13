import interFont from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url'
import spaceFont from '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2?url'
import { Artwork } from './Scene'
import { clone, relocate, round, selectionBounds, type DesignFile, type Located, type SceneNode } from './model'

export type ExportFormat = 'SVG' | 'PNG' | 'JPG'

function safeName(name: string) {
  return name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\.+$/, '') || 'vectorjam'
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export function downloadDocument(file: DesignFile) {
  download(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }), `${safeName(file.name)}.vectorjam`)
}

export function portableFile(name: string, data: object) {
  return new File([JSON.stringify(data)], `${safeName(name)}.vectorjam`, { type: 'application/json' })
}

export function downloadPortable(file: File) {
  download(file, file.name)
}

let fontStyles: Promise<string> | undefined
function portableFonts() {
  fontStyles ??= Promise.all([[interFont, 'Inter Variable'], [spaceFont, 'Space Grotesk Variable']].map(async ([url, family]) => {
    const response = await fetch(url)
    if (!response.ok) throw Error('An export font could not be read.')
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      response.blob().then(blob => reader.readAsDataURL(blob)).catch(reject)
    })
    return `@font-face{font-family:"${family}";src:url("${data}") format("woff2");font-style:normal;font-weight:100 900;}`
  })).then(styles => styles.join('\n')).catch(error => { fontStyles = undefined; throw error })
  return fontStyles
}

export async function exportArtwork(entries: Located[], components: Map<string, SceneNode>, name: string, format: ExportFormat, scale: number) {
  if (!entries.length) throw Error('Add a layer before exporting.')
  await document.fonts.ready
  const [{ renderToStaticMarkup }, css] = await Promise.all([import('react-dom/server'), portableFonts()])
  const crop = selectionBounds(entries)
  const pad = entries.length === 1 && ['frame', 'component'].includes(entries[0].node.type) ? 0 : 3
  const nodes = entries.map(entry => {
    const node = clone(entry.node)
    relocate({ ...entry, node })
    return node
  })
  const w = Math.max(1, Math.ceil((crop.w + pad * 2) * scale))
  const h = Math.max(1, Math.ceil((crop.h + pad * 2) * scale))
  const markup = renderToStaticMarkup(<svg xmlns="http://www.w3.org/2000/svg" width={w} height={h}
    viewBox={[crop.x - pad, crop.y - pad, crop.w + 2 * pad, crop.h + 2 * pad].map(value => round(value)).join(' ')}>
    <style>{css}</style><Artwork scope="export" nodes={nodes} components={components} />
  </svg>)
  const svg = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' })
  const filename = `${safeName(name)}.${format.toLowerCase()}`
  if (format === 'SVG') { download(svg, filename); return }
  if (w > 16000 || h > 16000 || w * h > 45000000) throw Error('Use a smaller export scale or select a smaller area.')
  const url = URL.createObjectURL(svg)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const context = canvas.getContext('2d')
    if (!context) throw Error('This browser could not create a raster export.')
    if (format === 'JPG') { context.fillStyle = '#FFFFFF'; context.fillRect(0, 0, w, h) }
    context.drawImage(image, 0, 0)
    const mime = format === 'PNG' ? 'image/png' : 'image/jpeg'
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(Error('The image could not be encoded.')), mime, .94))
    download(blob, filename)
  } finally { URL.revokeObjectURL(url) }
}
