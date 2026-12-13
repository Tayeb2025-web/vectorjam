import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, ArrowDownToDot, ArrowUpToLine, Check, ChevronDown, CircleHelp, CloudAlert, CloudUpload, Component, Copy, Diamond, FilePlus2, FileUp, FolderOpen, Group, Link2, MessageSquare, Moon, PanelLeft, PanelRight, Pencil, Play, Redo2, Scan, Share, Sun, Trash2, Undo2, Ungroup, X } from 'lucide-react'
import { Canvas, type CanvasControl, type TextPreview } from './Canvas'
import { BoardTimer } from './BoardTimer'
import { canvasTools } from './CanvasDock'
import { BoardPresentation, Dialog, ExportDialog, PrototypeDialog, ShortcutsDialog } from './Dialogs'
import { Dashboard } from './Dashboard'
import { BoardComments, CloudHub, ShareBoard, useCloudAuth } from './cloud/CloudUI'
import { canEdit, cloudClient, createBoard, errorText, roleLabel } from './cloud/api'
import { BoardRoom, emptyRoom, type RoomView } from './cloud/room'
import { fileEntry, goTo, indexLibrary, isFile, mergeById, metadata, revision, routeFromHash, type Changes, type Entry, type FileKind, type Route } from './library'
import { Inspector, LayersPanel, type Alignment, type DropPlace } from './Panels'
import { fitTableRows, noteMinHeight, textHeight } from './Scene'
import { tableNode, tabularText } from './tables'
import { downloadDocument, exportArtwork } from './export'
import { syncConnectors } from './connectors'
import { allComponents, angle, applyLayouts, boardFrames, boundingBox, boundsOf, clone, containerAt, copiedStart, copyNodes, corners, detachInstance, inverse, isContainer, isTextLayer, makeFile, makeInstance, makeNode, makePage, moveWorld, multiply, relocate, round, scaleChildren, sceneIndex, selectionBounds, selectionEntries, transform, type DesignFile, type Layout, type Located, type Page, type Point, type SceneNode, type Tool } from './model'
import { createJam } from './sample'
import { importImage, parseClipboard, parseDesign, readLibrary, recordPendingEdit, recoverPendingEdit, rememberFile, rememberPage, saveFile, writeLibrary } from './storage'

type Modal = 'export' | 'preview' | 'present' | 'help' | 'rename' | 'cloud-share' | 'cloud-comments' | 'cloud-copy' | undefined
type Context = { point: Point; id?: string; page?: boolean }
type Snapshot = { document: DesignFile; pageId: string; selection: string[] }
type Theme = 'light' | 'dark'

function BrandMark() {
  return <svg width="19" height="19" viewBox="0 0 20 20" aria-hidden="true" fill="none">
    <path d="M2.5 3.5h4l3.5 8.2 3.5-8.2h4L10 17 2.5 3.5Z" fill="currentColor" /><path d="m7.9 3.5 2.1 4.7 2.1-4.7H7.9Z" fill="currentColor" opacity=".55" />
  </svg>
}

function operationError(cause: unknown, fallback: string) { return cause instanceof Error ? cause.message : fallback }
function defaultLayout(): Layout { return { direction: 'vertical', gap: 12, padding: 16, align: 'start', hug: true } }

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
  const [starter] = useState(() => makeFile())
  const [file, setFile] = useState(starter)
  const session = useCloudAuth()
  const account = session?.user.id
  const [cloud, setCloud] = useState<{ id?: string; invite?: string }>()
  const [roomView, setRoomView] = useState<RoomView>(emptyRoom)
  const [publishing, setPublishing] = useState(false)
  const room = useRef<BoardRoom>(null)
  const copyAfterSignIn = useRef<DesignFile>(undefined)
  const inBoard = !!(cloud?.id && roomView.file && roomView.role && account && file.id === cloud.id)
  const readOnly = inBoard && !canEdit(roomView.role)
  const [library, setLibrary] = useState<DesignFile[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [screen, setScreen] = useState<Route | null>({ section: 'recents' })
  const [blocked, setBlocked] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const catalog = useMemo(() => indexLibrary(entries, library), [entries, library])
  const backTo = useRef('recents')
  const currentHash = useRef<string>(undefined)
  const checkpoint = useRef(false)
  const [pageId, setPageId] = useState(starter.pages[0].id)
  const [selection, setSelection] = useState<string[]>([])
  const [textPreview, setTextPreview] = useState<TextPreview>()
  const [ready, setReady] = useState(false)
  const [spotlight, setSpotlight] = useState<{ id: string }>()
  const [status, setStatus] = useState<'saved' | 'saving' | 'error'>('saved')
  const [tool, setTool] = useState<Tool>('select')
  const [tab, setTab] = useState<'design' | 'prototype'>('design')
  const [modal, setModal] = useState<Modal>()
  const [context, setContext] = useState<Context>()
  const [fileMenu, setFileMenu] = useState(false)
  const [renameLayer, setRenameLayer] = useState<string>()
  const [findRequest, setFindRequest] = useState(0)
  const [rulers, setRulers] = useState(false)
  const [snap, setSnap] = useState(true)
  const [notice, setNotice] = useState('')
  const [visiblePanel, setVisiblePanel] = useState<'layers' | 'inspector'>()
  const canvas = useRef<CanvasControl>(null)
  const layersToggle = useRef<HTMLButtonElement>(null)
  const inspectorToggle = useRef<HTMLButtonElement>(null)
  const projectInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const fileRef = useRef(file)
  const pageRef = useRef(pageId)
  pageRef.current = pageId
  const savedRevision = useRef(0)
  const noticeTimer = useRef<number>(undefined)
  const history = useRef<{ past: Snapshot[]; future: Snapshot[] }>({ past: [], future: [] })
  const canvasInk = theme === 'dark' ? '#EDEFE8' : '#25272D'
  const themeAction = theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'
  const page = file.pages.find(item => item.id === pageId) ?? file.pages[0]
  const index = useMemo(() => sceneIndex(page.nodes), [page.nodes])
  const components = useMemo(() => allComponents(file), [file])
  const picked = selectionEntries(index, selection)
  const active = picked.length === 1 ? picked[0] : undefined
  const inspected = active && (textPreview?.id === active.node.id ? { ...active.node, ...textPreview } : active.node)
  const exportEntries = (picked.length ? picked : page.nodes.flatMap(node => index.get(node.id) ?? [])).filter(entry => entry.visible)
  const frames = boardFrames(page.nodes)
  const close = () => setModal(undefined)

  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--header').trim())
    try { localStorage.setItem('vectorroom:theme', theme) } catch { /* The session can still switch themes. */ }
  }, [theme])

  function message(text: string) {
    setNotice(text)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3800)
  }

  function persist(next: DesignFile, announce = false) {
    if (cloud?.id === next.id) {
      room.current?.request()
      return
    }
    const revision = ++savedRevision.current
    setStatus('saving')
    saveFile(next).then(() => {
      if (revision === savedRevision.current) { setStatus('saved'); if (announce) message('Project saved locally') }
    }).catch(() => {
      if (revision === savedRevision.current) { setStatus('error'); message('Local storage failed. Download the project before closing this tab.') }
    })
  }

  function publish(next: DesignFile, save: boolean) {
    fileRef.current = next
    setFile(next)
    setLibrary(previous => [...previous.filter(item => item.id !== next.id), next])
    rememberFile(next.id)
    if (save) persist(next)
    else { ++savedRevision.current; setStatus('saved') }
  }

  async function changeLibrary(changes: Changes) {
    try {
      await writeLibrary(changes)
    } catch {
      message('Could not save this change. Check storage space in your browser.')
      return false
    }
    setEntries(previous => mergeById(previous, changes.entries, changes.purge))
    setLibrary(previous => mergeById(previous, changes.documents, changes.purge))
    return true
  }

  useEffect(() => {
    let alive = true
    readLibrary(() => { if (alive) setBlocked(true) }).then(({ files, entries }) => {
      if (!alive) return
      const recovered = recoverPendingEdit(files)
      if (recovered) persist(recovered)
      setEntries(entries)
      setLibrary(files)
      setReady(true)
    }).catch(() => {
      if (!alive) return
      setUnavailable(true)
      setReady(true)
    })
    return () => { alive = false; window.clearTimeout(noticeTimer.current) }
  }, [])

  useEffect(() => {
    if (!screen && ready) rememberPage(file.id, page.id)
  }, [ready, screen, file.id, page.id])

  useEffect(() => {
    const id = cloud?.id
    setRoomView(emptyRoom)
    if (!id || !account || !session || !cloudClient) return
    const live = new BoardRoom(id, session, () => Boolean(canvas.current?.isEditing()), setRoomView)
    room.current = live
    return () => { live.close(); room.current = null }
  }, [cloud?.id, account])

  useLayoutEffect(() => {
    const document = roomView.file
    if (!document || cloud?.id !== document.id) return
    const changed = fileRef.current.id !== document.id
    fileRef.current = document
    setFile(document)
    if (changed) {
      setPageId(document.pages.find(page => page.id === rememberPage(document.id))?.id ?? document.pages[0].id)
      setSelection([])
      setTool('select')
    }
    setScreen(null)
  }, [roomView.file, cloud?.id])

  useEffect(() => {
    if (!screen || cloud || !ready || unavailable || status !== 'saved') return
    let alive = true
    const refresh = () => {
      if (document.hidden) return
      readLibrary().then(({ files, entries }) => {
        if (alive) { setEntries(entries); setLibrary(files) }
      }).catch(() => message('Could not refresh local files.'))
    }
    document.addEventListener('visibilitychange', refresh)
    return () => { alive = false; document.removeEventListener('visibilitychange', refresh) }
  }, [ready, screen, unavailable, status, cloud])

  useEffect(() => {
    function savePending() {
      const input = document.querySelector<HTMLTextAreaElement>('.canvas-text-edit')
      const id = input?.dataset.editId
      if (!input || !id) return
      const before = fileRef.current
      if (input.classList.contains('table-cell-input')) input.blur()
      else canvas.current?.finishActive(false)
      if (!location.hash.startsWith('#/cloud/')) recordPendingEdit(before, fileRef.current, pageRef.current, id)
    }
    window.addEventListener('pagehide', savePending)
    return () => window.removeEventListener('pagehide', savePending)
  }, [])

  useEffect(() => {
    if (!ready && !blocked) return
    const launch = document.getElementById('launch')
    if (!launch) return
    launch.classList.add('ready')
    const timer = window.setTimeout(() => launch.remove(), 380)
    return () => window.clearTimeout(timer)
  }, [ready, blocked])

  useLayoutEffect(() => {
    if (!ready || unavailable) return
    function navigate() {
      if (currentHash.current === location.hash) return
      currentHash.current = location.hash
      // Browser Back can run before a focused text field receives a blur event.
      document.querySelector<HTMLTextAreaElement>('.canvas-text-edit')?.blur()
      canvas.current?.finishActive(false)
      setContext(undefined)
      setFileMenu(false)
      setVisiblePanel(undefined)
      setTextPreview(undefined)
      setSpotlight(undefined)
      close()
      const cloudRoute = location.hash.match(/^#\/cloud(?:\/([\da-f-]{36}))?$/i)
      const invitation = location.hash.match(/^#\/invite\/([\da-f]{64})$/)
      if (cloudRoute || invitation) {
        setCloud({ id: cloudRoute?.[1], invite: invitation?.[1] })
        setScreen({ section: 'recents' })
        return
      }
      setCloud(undefined)
      const params = new URLSearchParams(location.hash.slice(1))
      const layerLink = params.has('board')
      const fileId = layerLink ? params.get('board') : location.hash.match(/^#\/file\/([^/]+)$/)?.[1]
      const target = catalog.live.find(item => item.id === fileId)
      const sheet = target && isFile(target) && target.file.pages.find(item => item.id === params.get('page'))
      const id = params.get('layer') ?? ''
      if (layerLink && (!sheet || !sceneIndex(sheet.nodes).get(id)?.visible)) {
        message('This layer is unavailable. Local links only open in the browser that saved the project.')
      } else if (target && isFile(target)) {
        if (layerLink) {
          currentHash.current = '#/file/' + target.id
          window.history.replaceState(null, '', currentHash.current)
        }
        if (target.file !== fileRef.current) {
          history.current = { past: [], future: [] }
          publish(target.file, false)
          setPageId(target.file.pages.find(item => item.id === rememberPage(target.id))?.id ?? target.file.pages[0].id)
        }
        checkpoint.current = false
        setSelection(layerLink ? [id] : [])
        setTool('select')
        setTab('design')
        setScreen(null)
        if (sheet && layerLink) {
          setPageId(sheet.id)
          setSpotlight({ id })
        }
        void changeLibrary({ entries: [{ ...metadata(target), viewed: Date.now(), hidden: false }] })
        return
      } else if (fileId) message('This file is unavailable. Check Trash or open the link in the original browser.')
      const requested = routeFromHash()
      let route = requested
      if (route.section === 'folder' && !catalog.locations.some(folder => folder.id === route.id)) {
        route = { section: 'folders' }
        message('This folder is unavailable. Check Trash or the original browser.')
      }
      backTo.current = route.section === 'folder' ? 'folder/' + route.id : route.section
      if (fileId || layerLink || route !== requested) {
        currentHash.current = '#/' + backTo.current
        window.history.replaceState(null, '', currentHash.current)
      }
      setScreen(route)
    }
    navigate()
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [ready, unavailable, catalog])

  useEffect(() => {
    const name = cloud ? (inBoard ? file.name : 'Cloud boards') : screen && (catalog.byId.get(screen.id ?? '')?.name ?? (screen.section[0].toUpperCase() + screen.section.slice(1)).replace('-', ' '))
    document.title = (name ?? file.name) + ' – vectorjam'
  }, [cloud, inBoard, screen, file.name, catalog])

  async function copyLayerLink(id: string) {
    const url = new URL(location.href)
    url.hash = new URLSearchParams({ board: file.id, page: page.id, layer: id }).toString()
    try {
      await navigator.clipboard.writeText(url.href)
      message('Layer link copied. Opens in this browser profile only.')
    } catch { message('Could not copy this link. Allow clipboard access and try again.') }
  }

  async function createFromEditor(next: DesignFile) {
    const parent = catalog.live.find(item => item.id === file.id)?.parent
    if (await changeLibrary({ entries: [fileEntry(next, parent)], documents: [next] })) goTo('file/' + next.id)
  }

  function backToFiles() {
    canvas.current?.finishActive(false)
    goTo(inBoard ? 'cloud' : backTo.current)
  }

  async function publishToCloud(source: DesignFile) {
    if (!session || publishing) return
    setPublishing(true)
    try {
      const id = await createBoard(source, session)
      goTo('cloud/' + id)
    } catch (error) { message(errorText(error, 'Could not create the online board.')) }
    finally { setPublishing(false) }
  }

  async function newCloudBoard(kind: FileKind) {
    const file = { ...makeFile(kind === 'jam' ? 'Untitled board' : 'Untitled design'), kind }
    if (kind === 'jam') file.pages[0].name = 'Page 1'
    else file.pages[0].nodes.push(makeNode('frame', { x: 0, y: 0, w: 1440, h: 1024 }, { name: 'Desktop', fill: '#FFFFFF' }))
    await publishToCloud(file)
  }

  useEffect(() => {
    const source = copyAfterSignIn.current
    if (session && cloud && !cloud.id && !cloud.invite && source) {
      copyAfterSignIn.current = undefined
      void publishToCloud(source)
    }
  }, [account, cloud])

  function updateFile(change: (next: DesignFile) => void, nextSelection = selection, nextPageId = page.id) {
    if (readOnly) return
    const previous = fileRef.current
    if (!inBoard && !checkpoint.current) {
      checkpoint.current = true
      void writeLibrary({ versions: [revision(previous, 'Before editing')] })
        .catch(() => message('Could not save a history snapshot. Check available storage.'))
    }
    const next = clone(previous)
    change(next)
    const remaining = components.size ? allComponents(next) : components
    if ([...components.keys()].some(id => !remaining.has(id))) {
      for (const updated of next.pages) for (const { node } of sceneIndex(updated.nodes).values()) {
        if (node.type !== 'instance' || !node.sourceId || remaining.has(node.sourceId)) continue
        const source = components.get(node.sourceId)
        if (source) node.children = copyNodes([source])
      }
    }
    next.updated = Date.now()
    if (inBoard) {
      room.current?.change(previous, next)
      fileRef.current = next
      setFile(next)
      setPageId(nextPageId)
      setSelection(nextSelection)
      return
    }
    const timeline = history.current
    timeline.past.push({ document: previous, pageId: page.id, selection })
    if (timeline.past.length > 65) timeline.past.shift()
    timeline.future = []
    setPageId(nextPageId)
    setSelection(nextSelection)
    publish(next, true)
  }

  function commit(nodes: SceneNode[], nextSelection = selection) {
    applyLayouts(nodes)
    const live = sceneIndex(nodes)
    syncConnectors(live)
    updateFile(next => {
      const current = next.pages.find(item => item.id === page.id)
      if (!current) return
      current.nodes = nodes
      const frames = new Set(boardFrames(nodes, false).map(node => node.id))
      if (current.start && !frames.has(current.start)) current.start = undefined
      for (const { node } of live.values()) if (node.link && !frames.has(node.link)) delete node.link
    }, nextSelection.filter(id => live.has(id)))
  }

  function snapshot(direction: 'past' | 'future') {
    if (inBoard) {
      room.current?.undo(direction === 'future')
      setSelection([])
      return
    }
    const item = history.current[direction].pop()
    if (!item) return
    history.current[direction === 'past' ? 'future' : 'past'].push({ document: fileRef.current, pageId: page.id, selection })
    setPageId(item.pageId)
    setSelection(item.selection)
    setTool('select')
    publish({ ...item.document, updated: Date.now() }, true)
  }

  function choosePage(id: string) {
    if (id === page.id) return
    canvas.current?.finishActive(true)
    setPageId(id)
    setSelection([])
    setRenameLayer(undefined)
    setTool('select')
  }

  function chooseTool(next: Tool) {
    setTool(next)
    if (next !== 'select' && next !== 'hand') setSelection([])
    if (next !== 'select' && next !== 'hand') setTab('design')
  }

  function addPage() {
    const item = makePage(`Page ${file.pages.length + 1}`)
    updateFile(next => next.pages.push(item), [], item.id)
    setTool('select')
  }

  function renamePage(id: string, name: string) {
    const clean = name.trim().slice(0, 140)
    if (!clean || file.pages.find(item => item.id === id)?.name === clean) return
    updateFile(next => { const target = next.pages.find(item => item.id === id); if (target) target.name = clean })
  }

  function adjust(id: string, patch: Partial<SceneNode>, allowLocked = false) {
    const original = index.get(id)
    if (!original || (!original.editable && !allowLocked) || Object.entries(patch).every(([key, value]) => original.node[key as keyof SceneNode] === value)) return
    const nodes = clone(page.nodes)
    const entry = sceneIndex(nodes).get(id)
    if (!entry) return
    if (patch.rotation !== undefined) patch.rotation = angle(patch.rotation)
    if (entry.node.type === 'group' && (patch.w !== undefined || patch.h !== undefined)) {
      scaleChildren(entry.node, (patch.w ?? entry.node.w) / entry.node.w, (patch.h ?? entry.node.h) / entry.node.h)
    }
    const resizeNote = entry.node.type === 'sticky' && ['w', 'h', 'fontSize', 'fontWeight', 'font', 'lineHeight', 'tracking'].some(key => key in patch)
    if (resizeNote) entry.node.noteMinHeight = patch.h ?? noteMinHeight(entry.node)
    Object.assign(entry.node, patch)
    if (resizeNote) entry.node.h = textHeight(entry.node)
    if (entry.node.cells && (patch.w || patch.h)) fitTableRows(entry.node)
    commit(nodes)
  }

  function rename(id: string, name: string) {
    if (name.trim()) adjust(id, { name: name.trim().slice(0, 140) })
  }

  function addNodes(nodes: SceneNode[], parentId?: string) {
    const next = clone(page.nodes)
    const parent = parentId ? sceneIndex(next).get(parentId) : undefined
    if (parent?.editable && isContainer(parent.node)) (parent.node.children ??= []).push(...nodes)
    else next.push(...nodes)
    commit(next, nodes.map(node => node.id))
    setTool('select')
  }

  function removeLayers() {
    const next = clone(page.nodes)
    const selection = selectionEntries(sceneIndex(next), picked.map(entry => entry.node.id), true)
    if (!selection.length) return
    for (const entry of selection) entry.siblings.splice(entry.siblings.indexOf(entry.node), 1)
    commit(next, [])
  }

  function arrangeOrder(direction: 'front' | 'back' | 'forward' | 'backward') {
    const next = clone(page.nodes)
    const entries = selectionEntries(sceneIndex(next), selection, true)
    if (!entries.length) return
    if (direction === 'back' || direction === 'forward') entries.reverse()
    for (const { node, siblings } of entries) {
      const from = siblings.indexOf(node)
      const to = direction === 'front' ? siblings.length - 1 : direction === 'back' ? 0 : Math.min(siblings.length - 1, Math.max(0, from + (direction === 'forward' ? 1 : -1)))
      siblings.splice(from, 1)
      siblings.splice(to, 0, node)
    }
    commit(next)
  }

  function layerDrop(dragged: string, target: string, place: DropPlace) {
    if (dragged === target) return
    const next = clone(page.nodes)
    const index = sceneIndex(next)
    const source = index.get(dragged)
    const destination = index.get(target)
    if (!source?.editable || !destination?.editable) return
    let parent: Located | undefined = destination
    while (parent) {
      if (parent.node.id === dragged) return
      parent = parent.parent && index.get(parent.parent.id)
    }
    const inside = place === 'inside' && isContainer(destination.node)
    const targetParent = inside ? destination : destination.parent && index.get(destination.parent.id)
    const list = inside ? (destination.node.children ??= []) : destination.siblings
    source.siblings.splice(source.siblings.indexOf(source.node), 1)
    if (targetParent?.node.id !== source.parent?.id) relocate(source, targetParent)
    const position = inside ? list.length : list.indexOf(destination.node) + (place === 'before' ? 1 : 0)
    list.splice(position, 0, source.node)
    commit(next, [dragged])
  }

  function nest(kind: 'group' | 'component' | 'frame' | 'section') {
    const next = clone(page.nodes)
    const localIndex = sceneIndex(next)
    const wanted = new Set(selectionEntries(localIndex, selection, true).map(entry => entry.node.id))
    const entries = [...localIndex.values()].filter(entry => wanted.has(entry.node.id))
    if (!entries.length) return
    if (entries.length === 1 && (kind === 'frame' || kind === 'component') && isContainer(entries[0].node) && entries[0].node.type !== 'section') {
      const node = entries[0].node
      if (kind === 'component') node.type = kind
      else { if (node.type === 'group') node.type = 'frame'; node.layout = defaultLayout() }
      commit(next)
      return
    }
    const parent = kind === 'section' && entries[0].parent?.type !== 'section' ? undefined : entries[0].parent
    const sharedParent = entries.every(entry => entry.parent === parent) ? parent : undefined
    const shared = sharedParent && localIndex.get(sharedParent.id)
    const local = shared && inverse(shared.world)
    const bounds = boundingBox(entries.flatMap(entry => corners({ x: 0, y: 0, w: entry.node.w, h: entry.node.h }, local ? multiply(local, entry.world) : entry.world)))
    if (kind === 'section') Object.assign(bounds, { x: bounds.x - 24, y: bounds.y - 24, w: bounds.w + 48, h: bounds.h + 48 })
    const container = makeNode(kind, bounds, {
      fill: 'none', name: kind === 'component' && entries.length === 1 ? entries[0].node.name : kind === 'frame' ? 'Auto layout' : kind === 'section' ? 'Section' : undefined,
      children: [], layout: kind === 'frame' ? defaultLayout() : undefined,
    })
    container.name ||= kind === 'component' ? 'Component' : 'Group'
    const destination = shared ? (shared.node.children ??= []) : next
    const selectedIndices = entries.filter(entry => entry.siblings === destination).map(entry => destination.indexOf(entry.node))
    const place = selectedIndices.length ? Math.max(...selectedIndices) - selectedIndices.length + 1 : destination.length
    destination.splice(place, 0, container)
    const parentEntry = sceneIndex(next).get(container.id)
    for (const entry of entries) {
      entry.siblings.splice(entry.siblings.indexOf(entry.node), 1)
      relocate(entry, parentEntry)
      container.children?.push(entry.node)
    }
    // Place the container against the topmost selected layer after removals.
    destination.splice(destination.indexOf(container), 1)
    destination.splice(place, 0, container)
    commit(next, [container.id])
  }

  function ungroup(kind: 'group' | 'section' = 'group') {
    const next = clone(page.nodes)
    const local = sceneIndex(next)
    const layers = selectionEntries(local, selection, true).filter(entry => entry.node.type === kind)
    if (!layers.length) return
    const ids: string[] = []
    for (const { node, parent, siblings } of layers) {
      const children = node.children ?? []
      const destination = parent && local.get(parent.id)
      for (const child of children) {
        const entry = local.get(child.id)
        if (entry) relocate(entry, destination)
        child.opacity *= node.opacity
        ids.push(child.id)
      }
      siblings.splice(siblings.indexOf(node), 1, ...children)
    }
    commit(next, ids)
  }

  function addInstance(source: SceneNode) {
    const relative = index.get(source.id)
    const bounds = relative ? boundsOf(relative) : undefined
    const center = canvas.current?.center() ?? { x: 0, y: 0 }
    addNodes([makeInstance(source, bounds ? { x: bounds.x + bounds.w + 32, y: bounds.y } : { x: center.x - source.w / 2, y: center.y - source.h / 2 })])
  }

  function detach() {
    if (active?.node.type !== 'instance' || !active.editable) return
    const next = clone(page.nodes)
    const node = sceneIndex(next).get(active.node.id)?.node
    if (node) { detachInstance(node, components); commit(next) }
  }

  function align(mode: Alignment) {
    const next = clone(page.nodes)
    const local = sceneIndex(next)
    const entries = selectionEntries(local, selection, true).map(entry => ({ entry, box: boundsOf(entry) }))
    if (!entries.length) return
    const horizontal = ['left', 'right', 'center-x', 'distribute-x'].includes(mode)
    const axis = horizontal ? 'x' : 'y'
    const length = horizontal ? 'w' : 'h'
    const parent = entries.length === 1 && entries[0].entry.parent && local.get(entries[0].entry.parent.id)
    if (mode.startsWith('distribute')) {
      if (entries.length < 3) return
      entries.sort((a, b) => a.box[axis] - b.box[axis])
      const first = entries[0].box[axis]
      const last = entries.at(-1)!.box
      const widths = entries.reduce((sum, item) => sum + item.box[length], 0)
      const gap = (last[axis] + last[length] - first - widths) / (entries.length - 1)
      let position = first
      for (const { entry, box } of entries) { moveWorld(entry, { x: 0, y: 0, [axis]: position - box[axis] }); position += box[length] + gap }
    } else {
      const root = next.flatMap(node => local.get(node.id) ?? [])
      const reference = parent ? boundsOf(parent) : selectionBounds(entries.length === 1 ? root : entries.map(item => item.entry))
      const weight = mode.startsWith('center') ? .5 : mode === 'right' || mode === 'bottom' ? 1 : 0
      for (const { entry, box } of entries) moveWorld(entry, { x: 0, y: 0, [axis]: reference[axis] + reference[length] * weight - (box[axis] + box[length] * weight) })
    }
    commit(next)
  }

  function copied(entries: Located[]) {
    return copyNodes(entries.map(entry => {
      const node = clone(entry.node)
      relocate({ ...entry, node })
      return node
    }))
  }

  function duplicate() {
    if (!picked.length) return
    const next = clone(page.nodes)
    const local = sceneIndex(next)
    const order = new Set(picked.map(entry => entry.node.id))
    const entries = [...local.values()].filter(entry => order.has(entry.node.id))
    const nodes = copyNodes(entries.map(entry => entry.node))
    entries.forEach((entry, i) => {
      const node = nodes[i]
      node.x += 20; node.y += 20
      entry.siblings.splice(entry.siblings.indexOf(entry.node) + 1, 0, node)
    })
    commit(next, nodes.map(node => node.id))
  }

  function nudge(direction: string, amount: number) {
    const next = clone(page.nodes)
    const entries = selectionEntries(sceneIndex(next), selection, true)
    if (!entries.length) return
    const horizontal = direction === 'ArrowLeft' || direction === 'ArrowRight'
    const step = direction === 'ArrowLeft' || direction === 'ArrowUp' ? -amount : amount
    entries.forEach(entry => moveWorld(entry, { x: horizontal ? step : 0, y: horizontal ? 0 : step }))
    commit(next)
  }

  function addPreset(name: string, w: number, h: number) {
    const center = canvas.current?.center() ?? { x: 0, y: 0 }
    addNodes([makeNode('frame', { x: round(center.x - w / 2), y: round(center.y - h / 2), w, h }, { name, clip: true, children: [] })])
    requestAnimationFrame(() => canvas.current?.fit(true))
  }

  function exportProject() { downloadDocument(fileRef.current); message('Project downloaded') }
  function showExport() { if (exportEntries.length) setModal('export'); else message('Add a visible layer to export artwork.') }
  function presentBoard() {
    if (page.nodes.some(node => node.visible)) setModal('present')
    else message('Add something to this page to present it.')
  }

  function showPreview() {
    if (frames.length) setModal('preview')
    else presentBoard()
  }

  async function addImages(files: File[], point?: Point) {
    const origin = point ?? canvas.current?.center() ?? { x: 0, y: 0 }
    const results = await Promise.allSettled(files.map(importImage))
    if (fileRef.current.id !== file.id || pageRef.current !== page.id) { message('Return to the original page to place these images.'); return }
    const current = fileRef.current.pages.find(item => item.id === page.id)
    if (!current) return
    const nodes = clone(current.nodes)
    const local = sceneIndex(nodes)
    const parent = point && containerAt(local, origin)
    const position = parent ? transform(inverse(parent.world), origin) : origin
    const placed = results.flatMap((result, i) => {
      if (result.status === 'rejected') return []
      const { src, w, h } = result.value
      const scale = Math.min(1, 520 / w, 520 / h)
      return makeNode('image', { x: round(position.x - w * scale / 2 + i * 25), y: round(position.y - h * scale / 2 + i * 25), w: Math.max(1, round(w * scale)), h: Math.max(1, round(h * scale)) }, { src, name: files[i].name.replace(/\.[^.]+$/, '') || 'Image' })
    })
    const failed = results.find(result => result.status === 'rejected')
    if (placed.length) { ;(parent ? (parent.node.children ??= []) : nodes).push(...placed); commit(nodes, placed.map(node => node.id)); setTool('select') }
    if (failed?.status === 'rejected') message(operationError(failed.reason, 'An image could not be placed.'))
  }

  function showContext(point: Point, id?: string) {
    if (id && !selection.includes(id)) setSelection([id])
    setFileMenu(false)
    setContext({ point, id })
  }

  function editLayerName(id?: string) {
    if (!id) return
    setVisiblePanel('layers')
    setRenameLayer(id)
  }

  function closePanel() {
    const trigger = visiblePanel === 'layers' ? layersToggle.current : inspectorToggle.current
    setVisiblePanel(undefined)
    trigger?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (screen || (cloud && !inBoard)) return
    function isTyping(target: EventTarget | null) { return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable=true]')) }
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || isTyping(event.target) || modal || !ready) return
      const cmd = event.ctrlKey || event.metaKey
      const key = /^[\u0600-\u06ff\u200c]$/.test(event.key) && event.code.startsWith('Key')
        ? event.code.slice(3).toLowerCase() : event.key.toLowerCase()
      if (readOnly) {
        if (key === 'escape') setVisiblePanel(undefined)
        if (event.shiftKey && event.code === 'Digit1') { event.preventDefault(); canvas.current?.fit() }
        return
      }
      const move = (event.code === 'BracketRight' || event.code === 'BracketLeft') && !cmd
      let action: (() => void) | undefined
      if (key === 'escape') action = () => {
        if (context || fileMenu) { setContext(undefined); setFileMenu(false) }
        else if (!canvas.current?.finishActive(true)) {
          if (visiblePanel) closePanel()
          else { setSelection([]); setTool('select') }
        }
      }
      else if (cmd && key === 'z') action = () => snapshot(event.shiftKey ? 'future' : 'past')
      else if (cmd && key === 'y') action = () => snapshot('future')
      else if (cmd && key === 'd') action = duplicate
      else if (cmd && key === 'f') action = () => {
        setFileMenu(false)
        setContext(undefined)
        setVisiblePanel('layers')
        setFindRequest(previous => previous + 1)
      }
      else if (cmd && key === 'g') action = event.shiftKey ? ungroup : () => nest('group')
      else if (cmd && key === 'k' && event.altKey) action = () => nest('component')
      else if (cmd && key === 'k' && event.shiftKey) action = () => imageInput.current?.click()
      else if (cmd && key === 's') action = event.shiftKey ? exportProject : () => persist(fileRef.current, true)
      else if (cmd && key === 'a') action = () => setSelection(page.nodes.filter(node => node.visible && !node.locked).map(node => node.id))
      else if (cmd && key === 'enter') action = showPreview
      else if (!cmd && key === 'enter' && (!(event.target instanceof HTMLButtonElement) || event.target.classList.contains('layer-name'))) {
        action = () => { if (!canvas.current?.finishActive(false) && active && isTextLayer(active.node)) canvas.current?.editText(active.node.id) }
      }
      else if (!cmd && event.shiftKey && (key === 'delete' || key === 'backspace')) action = () => {
        if (tool === 'pen') canvas.current?.finishActive(false)
        chooseTool('eraser')
      }
      else if (key === 'delete' || key === 'backspace') action = removeLayers
      else if (event.key.startsWith('Arrow') && picked.length) action = () => nudge(event.key, event.shiftKey ? 10 : 1)
      else if (move) action = () => arrangeOrder(event.code === 'BracketRight' ? event.shiftKey ? 'front' : 'forward' : event.shiftKey ? 'back' : 'backward')
      else if (!cmd && event.shiftKey && event.code === 'KeyA') action = () => nest('frame')
      else if (!cmd && event.shiftKey && event.code === 'KeyS') action = () => {
        if (tool === 'pen') canvas.current?.finishActive(false)
        chooseTool('section')
      }
      else if (!cmd && event.shiftKey && event.code === 'Digit1') action = () => canvas.current?.fit()
      else if (!cmd && event.shiftKey && event.code === 'Digit2') action = () => canvas.current?.fit(true)
      else if (!cmd && event.shiftKey && event.code === 'Digit0') action = () => canvas.current?.zoom(1)
      else if (key === 'f2' && active?.editable) action = () => editLayerName(active.node.id)
      else if (key === '?') action = () => setModal('help')
      else if (!cmd && !event.altKey && !event.shiftKey) {
        const target = canvasTools.find(item => item.key.toLowerCase() === key)
        if (target) action = () => { if (tool === 'pen' && target.id !== 'pen') canvas.current?.finishActive(false); chooseTool(target.id) }
      }
      if (action) { event.preventDefault(); action() }
    }
    function copy(event: ClipboardEvent) {
      if (readOnly || isTyping(event.target) || modal || !picked.length) return
      event.preventDefault()
      event.clipboardData?.setData('text/plain', JSON.stringify({ vectorroom: 1, layers: copied(picked) }))
      if (event.type === 'cut') removeLayers()
    }
    function paste(event: ClipboardEvent) {
      if (readOnly || isTyping(event.target) || modal || !event.clipboardData || !ready) return
      const images = Array.from(event.clipboardData.files).filter(item => item.type.startsWith('image/'))
      if (images.length) { event.preventDefault(); void addImages(images); return }
      const value = event.clipboardData.getData('text/plain')
      if (!value) return
      event.preventDefault()
      const nodes = parseClipboard(value)
      if (nodes?.length) {
        addNodes(copyNodes(nodes).map(node => ({ ...node, x: node.x + 24, y: node.y + 24 })))
        return
      }
      const center = canvas.current?.center() ?? { x: 0, y: 0 }
      try {
        const cells = tabularText(value)
        if (cells) {
          const table = tableNode({ x: 0, y: 0, w: cells[0].length * 150, h: cells.length * 52 }, cells)
          fitTableRows(table)
          table.x = center.x - table.w / 2
          table.y = center.y - table.h / 2
          addNodes([table])
          return
        }
      } catch (cause) { message(operationError(cause, 'Unable to paste table.')); return }
      addNodes([makeNode('text', { ...center, w: 280, h: Math.max(34, Math.min(value.split('\n').length, 50) * 30) }, { name: value.trim().slice(0, 30) || 'Text', text: value.slice(0, 50000), fill: canvasInk, fontSize: 24 })])
    }
    window.addEventListener('keydown', keydown)
    window.addEventListener('copy', copy)
    window.addEventListener('cut', copy)
    window.addEventListener('paste', paste)
    return () => { window.removeEventListener('keydown', keydown); window.removeEventListener('copy', copy); window.removeEventListener('cut', copy); window.removeEventListener('paste', paste) }
  })

  const previewStart = active && frames.some(frame => frame.id === active.node.id) ? active.node.id : page.start && frames.some(frame => frame.id === page.start) ? page.start : frames[0]?.id
  const menuItem = (icon: ReactNode, name: string, action: () => void, shortcut?: string, disabled?: boolean) => <button disabled={disabled} onClick={() => { setContext(undefined); setFileMenu(false); action() }}>{icon}<span>{name}</span>{shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}</button>

  function pageContextAction(type: 'duplicate' | 'delete', id: string) {
    if (type === 'delete' && file.pages.length === 1) return
    const item = file.pages.find(item => item.id === id)
    if (!item) return
    if (type === 'duplicate') {
      const nodes = copyNodes(item.nodes)
      const nextPage: Page = { ...makePage(`${item.name} copy`), nodes, start: copiedStart(item, nodes) }
      updateFile(next => next.pages.push(nextPage), [], nextPage.id)
    } else {
      updateFile(next => { next.pages = next.pages.filter(item => item.id !== id) }, id === page.id ? [] : selection, id === page.id ? file.pages.find(item => item.id !== id)?.id : page.id)
    }
  }

  if (!ready && !blocked) return null
  if (!ready || unavailable) return <div className="library-error">
    <span className="brand-mark"><BrandMark /></span>
    <h2>{unavailable ? 'Local storage unavailable' : 'Waiting for other Vectorjam tabs'}</h2>
    <p>{unavailable ? 'Enable browser storage to open your projects.' : 'Close older Vectorjam tabs to finish updating your library. This page will continue automatically.'}</p>
    {unavailable && <button className="secondary-button" onClick={() => location.reload()}>Retry</button>}
  </div>
  const toast = notice && <div className="toast" role="status"><span>{notice}</span><button aria-label="Dismiss message" className="icon-button small" onClick={() => setNotice('')}><X size={15} /></button></div>
  if (cloud && !inBoard) return <CloudHub session={session} board={cloud.id} invite={cloud.invite} room={roomView} logo={<BrandMark />}
    publishing={publishing} onCreate={newCloudBoard} onImport={publishToCloud} onRetry={() => room.current?.request(true, 0)}>{toast}</CloudHub>
  if (screen) return <Dashboard route={screen} library={catalog} onChange={changeLibrary} notify={message}
    online={!!cloudClient} logo={<BrandMark />} dark={theme === 'dark'} toggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{toast}</Dashboard>

  return <main className="app" data-rulers={rulers}>
    <header className="app-header">
      <div className="file-heading">
        <button className="brand-button" aria-label="Back to files" title="Back to files" onClick={backToFiles}><span className="brand-mark"><BrandMark /></span></button>
        <span className="header-divider" aria-hidden="true" />
        <div className="file-popover"><button className="file-title" aria-label={`Project menu: ${file.name}`} aria-expanded={fileMenu} onClick={() => { setFileMenu(!fileMenu); setContext(undefined) }}><span dir="auto">{file.name}</span><ChevronDown size={13} /></button>
          {fileMenu && <div className="popover file-menu">
            {menuItem(<FolderOpen size={15} />, 'Back to files', backToFiles)}
            {!inBoard && <>
              {menuItem(<FilePlus2 size={15} />, 'New project', () => void createFromEditor({ ...makeFile(), kind: file.kind }))}
              {menuItem(<Scan size={15} />, 'Open jam sample', () => void createFromEditor(createJam()))}
              {menuItem(<FileUp size={15} />, 'Import project', () => projectInput.current?.click())}
              {cloudClient && menuItem(<CloudUpload size={15} />, 'Copy to cloud', () => setModal('cloud-copy'))}
            </>}
            {!readOnly && menuItem(<Pencil size={15} />, 'Rename project', () => setModal('rename'))}
            {menuItem(<Play size={15} />, 'Present board', presentBoard)}
            <div className="menu-line" />
            {!readOnly && menuItem(<Undo2 size={15} />, 'Undo', () => snapshot('past'), 'Ctrl Z', !inBoard && !history.current.past.length)}
            {!readOnly && menuItem(<Redo2 size={15} />, 'Redo', () => snapshot('future'), 'Ctrl ⇧ Z', !inBoard && !history.current.future.length)}
            <div className="menu-line" />
            {menuItem(<ArrowDownToLine size={15} />, 'Download project', exportProject, 'Ctrl ⇧ S')}
            {menuItem(<CircleHelp size={15} />, 'Keyboard shortcuts', () => setModal('help'), '?')}
          </div>}
        </div>
        {inBoard ? <button className="cloud-sync" onClick={() => room.current?.request(true, 0)} data-status={roomView.status}
          title={roomView.detail ?? (readOnly ? roleLabel[roomView.role!] : 'Refresh online board')}>
          <span aria-hidden="true" />{roomView.status === 'error' ? 'Sync issue' : roomView.status === 'offline' ? 'Offline' :
            roomView.status === 'saving' ? 'Syncing' : readOnly ? roleLabel[roomView.role!] : 'Synced'}
        </button> : <span title={status === 'error' ? 'Local storage failed. Download the project to save a copy.' : status === 'saving' ? 'Saving project' : 'Saved locally'} role="status" className={`save-status ${status}`}>
          {status === 'error' ? <CloudAlert size={14} /> : <Check size={14} />}<span>{status === 'saving' ? 'Saving…' : status === 'error' ? 'Save failed' : 'Saved locally'}</span>
        </span>}
        <span className="header-divider" aria-hidden="true" />
        <button ref={layersToggle} className="page-trigger" title={'Pages and layers · ' + page.name} aria-label="Toggle layers panel" aria-controls="layers-panel" aria-expanded={visiblePanel === 'layers'} onClick={() => setVisiblePanel(visiblePanel === 'layers' ? undefined : 'layers')}><PanelLeft size={16} /><span dir="auto">{page.name}</span></button>
      </div>
      <div className="header-actions">
        {inBoard ? <>
          <div className="cloud-presence" aria-label={roomView.peers.length + 1 + ' people online'}>
            {roomView.peers.slice(0, 4).map(peer => <span key={peer.peer} title={peer.name} style={{ background: peer.color }}>{peer.name.slice(0, 1).toUpperCase()}</span>)}
          </div>
          <button className="icon-button" title="Page comments" aria-label="Page comments" onClick={() => setModal('cloud-comments')}><MessageSquare size={17} /></button>
          <button className="accent-button cloud-share" title="Share board" aria-label="Share board" onClick={() => setModal('cloud-share')}><Share size={15} /><span>Share</span></button>
        </> : <BoardTimer />}
        <span className="header-divider" aria-hidden="true" />
        {!readOnly && <div className="panel-controls" role="group" aria-label="Workspace panels">
          <button ref={inspectorToggle} className="icon-button" title="Inspector" aria-label="Toggle inspector" aria-controls="inspector-panel" aria-expanded={visiblePanel === 'inspector'} onClick={() => setVisiblePanel(visiblePanel === 'inspector' ? undefined : 'inspector')}><PanelRight size={17} /></button>
        </div>}
        <span className="header-divider" aria-hidden="true" />
        <button type="button" className="icon-button theme-toggle" title={themeAction} aria-label={themeAction} onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>
          {theme === 'light' ? <Moon size={16} /> : <Sun size={17} />}
        </button>
        <button className="icon-button" title={frames.length ? 'Preview prototype' : 'Present board'} aria-label={frames.length ? 'Preview prototype' : 'Present board'} onClick={showPreview}><Play size={16} /></button>
        <button className="accent-button export-button" title="Export" aria-label="Export" onClick={showExport}><ArrowDownToLine size={16} /><span>Export</span></button>
      </div>
    </header>
    <div className="workspace" data-panel={visiblePanel}>
      {readOnly ? <aside className="cloud-pages" hidden={visiblePanel !== 'layers'} aria-label="Board pages">
        <h2>Pages</h2>{file.pages.map(item => <button key={item.id} aria-current={item.id === page.id ? 'page' : undefined}
          onClick={() => { choosePage(item.id); setVisiblePanel(undefined) }} dir="auto">{item.name}</button>)}
      </aside> : <LayersPanel pages={file.pages} page={page} selection={selection} onSelect={setSelection} onPage={choosePage} onAddPage={addPage} onRenamePage={renamePage}
        findRequest={findRequest} onLocate={id => { setSelection([id]); setSpotlight({ id }); setTool('select'); closePanel() }}
        onRename={rename} renameLayer={renameLayer} onRenameDone={() => setRenameLayer(undefined)} onVisibility={node => adjust(node.id, { visible: !node.visible }, true)}
        onLock={node => adjust(node.id, { locked: !node.locked }, true)} onDrop={layerDrop} onContext={showContext}
        onPageContext={(point, id) => setContext({ point, id, page: true })} components={components} onInstance={addInstance} />}
      <Canvas key={file.id + ':' + page.id + (readOnly ? ':view' : '')} cameraKey={file.id + ':' + page.id} spotlight={spotlight} onFocused={() => setSpotlight(undefined)}
        readOnly={readOnly} cursors={inBoard ? roomView.cursors : undefined} onCursor={inBoard ? point => room.current?.cursor(page.id, point) : undefined}
        control={canvas} page={page} components={components} selection={selection} onSelect={setSelection} tool={tool} onTool={chooseTool} onCommit={commit} onTextPreview={setTextPreview}
        canvasInk={canvasInk} onImage={() => imageInput.current?.click()} onDropImages={(files, point) => void addImages(files, point)} onContext={showContext} onRename={editLayerName}
        prototype={visiblePanel === 'inspector' && tab === 'prototype'} rulers={rulers} onRulers={setRulers} snap={snap} onSnap={setSnap} />
      {!readOnly && <Inspector node={inspected} selected={picked.map(entry => entry.node)} bounds={picked.length ? selectionBounds(picked) : undefined} editable={Boolean(active?.editable)}
        tool={tool} page={page} tab={tab} onTab={setTab} onPatch={patch => active && adjust(active.node.id, patch)} onAlign={align}
        onExport={showExport} onGroup={() => nest('group')} onUngroup={ungroup} onComponent={() => nest('component')} onAutoLayout={() => nest('frame')}
        onInstance={addInstance} onDetach={detach} onStart={id => updateFile(next => { const current = next.pages.find(item => item.id === page.id); if (current) current.start = id })}
        onPreview={showPreview} onPreset={addPreset} onRename={name => active && rename(active.node.id, name)} onTextEdit={id => canvas.current?.editText(id)} />}
      {visiblePanel && <button className="drawer-scrim" aria-label="Close panel" onClick={closePanel} />}
    </div>
    {(fileMenu || context) && <button className="menu-scrim" aria-label="Close menu" tabIndex={-1} onClick={() => { setContext(undefined); setFileMenu(false) }} />}
    {context && <div className="popover context-menu" style={{ left: Math.max(4, Math.min(context.point.x, window.innerWidth - 245)), top: Math.max(4, Math.min(context.point.y, window.innerHeight - (context.page ? 100 : 415))) }}>
      {context.page && context.id ? <>
        {menuItem(<Copy size={15} />, 'Duplicate page', () => pageContextAction('duplicate', context.id!))}
        {menuItem(<Trash2 size={15} />, 'Delete page', () => pageContextAction('delete', context.id!), undefined, file.pages.length < 2)}
      </> : <>
        {menuItem(<Pencil size={15} />, 'Rename layer', () => editLayerName(active?.node.id), 'F2', !active?.editable)}
        {menuItem(<Copy size={15} />, 'Duplicate', duplicate, 'Ctrl D', !picked.length)}
        {!inBoard && active?.visible && menuItem(<Link2 size={15} />, 'Copy local link to layer', () => void copyLayerLink(active.node.id), undefined, status === 'error')}
        {menuItem(<Group size={15} />, 'Group', () => nest('group'), 'Ctrl G', !picked.length)}
        {picked.length > 0 && menuItem(<Scan size={15} />, 'Create section from selection', () => nest('section'))}
        {active?.node.type === 'section' && menuItem(<Ungroup size={15} />, 'Remove section, keep layers', () => ungroup('section'))}
        {menuItem(<Ungroup size={15} />, 'Ungroup', ungroup, 'Ctrl ⇧ G', !picked.some(entry => entry.node.type === 'group'))}
        {menuItem(<Component size={15} />, 'Create component', () => nest('component'), undefined, !picked.length)}
        {active?.node.type === 'instance' && menuItem(<Diamond size={15} />, 'Detach instance', detach)}
        <div className="menu-line" />
        {menuItem(<ArrowUpToLine size={15} />, 'Bring to front', () => arrangeOrder('front'), undefined, !picked.length)}
        {menuItem(<ArrowDownToDot size={15} />, 'Send to back', () => arrangeOrder('back'), undefined, !picked.length)}
        {menuItem(<Trash2 size={15} />, 'Delete layer', removeLayers, 'Del', !picked.length)}
      </>}
    </div>}
    <input className="hidden-input" type="file" ref={projectInput} accept=".vectorjam,.vectorroom,.json,application/json" onChange={async event => {
      const target = event.currentTarget
      const source = target.files?.[0]
      target.value = ''
      if (!source) return
      try { await createFromEditor(parseDesign(await source.text())) }
      catch (cause) { message(operationError(cause, 'The project could not be imported.')) }
    }} />
    <input className="hidden-input" type="file" multiple ref={imageInput} accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif,image/avif,image/bmp" onChange={event => {
      const files = Array.from(event.currentTarget.files ?? [])
      event.currentTarget.value = ''
      if (files.length) void addImages(files)
    }} />
    {modal === 'rename' && <Dialog title="Rename project" close={close}><form className="rename-form" onSubmit={event => {
      event.preventDefault()
      const value = String(new FormData(event.currentTarget).get('name')).trim()
      if (value && value !== file.name) updateFile(next => { next.name = value })
      close()
    }}><label>Project name<input className="full-input" name="name" required maxLength={140} autoFocus defaultValue={file.name} onFocus={event => event.currentTarget.select()} /></label><button className="accent-button">Save name</button></form></Dialog>}
    {modal === 'export' && exportEntries.length > 0 && <ExportDialog name={exportEntries.length === 1 ? exportEntries[0].node.name : page.name} count={exportEntries.length} bounds={selectionBounds(exportEntries)} close={close}
      onDocument={exportProject} onExport={async (format, scale) => {
        await exportArtwork(exportEntries, components, exportEntries.length === 1 ? exportEntries[0].node.name : `${file.name} - ${page.name}`, format, scale)
        close(); message(`${format} exported`)
      }} />}
    {modal === 'preview' && previewStart && <PrototypeDialog frames={frames} start={previewStart} components={components} close={close} />}
    {modal === 'present' && <BoardPresentation page={page} components={components} close={close} />}
    {modal === 'help' && <ShortcutsDialog close={close} />}
    {modal === 'cloud-copy' && <Dialog title="Copy to cloud" close={close} className="cloud-dialog">
      <div className="cloud-dialog-body"><strong dir="auto">{file.name}</strong><p>Create a private online copy with all pages and images so you can invite teammates.</p></div>
      <footer className="dialog-footer"><button className="secondary-button" onClick={close}>Cancel</button>
        <button className="accent-button" disabled={publishing} onClick={() => {
          if (session) void publishToCloud(fileRef.current)
          else { copyAfterSignIn.current = fileRef.current; goTo('cloud') }
        }}><CloudUpload size={15} />{session ? 'Copy board online' : 'Sign in and copy'}</button>
      </footer>
    </Dialog>}
    {inBoard && roomView.role && modal === 'cloud-share' && <ShareBoard id={file.id} name={file.name} role={roomView.role}
      members={roomView.members} refresh={() => room.current?.request(true, 0)} close={close} />}
    {inBoard && roomView.role && modal === 'cloud-comments' && <BoardComments id={file.id} page={page.id} role={roomView.role}
      members={roomView.members} close={close} />}
    {toast}
  </main>
}
