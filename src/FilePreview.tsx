import { memo, useEffect, useId, useRef, useState } from 'react'
import { PenTool, StickyNote } from 'lucide-react'
import { allComponents, sceneIndex, selectionBounds, type DesignFile } from './model'
import { fileKind, type FileKind } from './library'
import { Artwork } from './Scene'
import { loadBoardFile } from './cloud/workspace'

export function TypeIcon({ kind }: { kind: FileKind }) {
  return <span className={'lib-icon ' + kind} aria-hidden="true">{kind === 'jam' ? <StickyNote /> : <PenTool />}</span>
}

type PreviewProps = { file: DesignFile; pageId?: string; online?: boolean }

function Thumbnail({ file, pageId }: PreviewProps) {
  const scope = useId()
  const page = file.pages.find(item => item.id === pageId) ?? file.pages.find(item => item.nodes.some(node => node.visible))
  if (!page) return null
  const entries = [...sceneIndex(page.nodes).values()].filter(entry => entry.visible)
  if (!entries.length) return null
  const { x, y, w, h } = selectionBounds(entries)
  const gap = Math.max(w, h, 30) * .055
  return <svg aria-hidden="true" viewBox={[x - gap, y - gap, w + gap * 2, h + gap * 2].join(' ')} width="100%" height="100%">
    <Artwork nodes={page.nodes} components={allComponents(file)} scope={scope} />
  </svg>
}

// Large libraries only mount SVG artwork for cards near the visible part of the grid.
export const FilePreview = memo(function FilePreview({ file, pageId, online }: PreviewProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [loaded, setLoaded] = useState<{ revision: number; file: DesignFile }>()
  useEffect(() => {
    const node = ref.current
    if (!node || !('IntersectionObserver' in window)) { setVisible(true); return }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '220px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!online || !visible || (loaded?.file.id === file.id && loaded.revision === file.updated)) return
    const request = new AbortController()
    loadBoardFile(file.id, request.signal).then(document => {
      if (!request.signal.aborted) setLoaded({ revision: file.updated, file: document })
    }).catch(() => { /* The card still shows the board name and type. */ })
    return () => request.abort()
  }, [online, visible, file.id, file.updated, loaded])
  const preview = online ? loaded?.file : file
  return <span ref={ref} className={'lib-preview ' + fileKind(file)} aria-hidden="true">{visible && preview && <Thumbnail file={preview} pageId={pageId} />}</span>
})
