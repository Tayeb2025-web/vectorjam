import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import {
  ArrowDownToLine, ArrowUpDown, Check, ChevronDown, ChevronRight, CircleHelp, Clock, Copy, Ellipsis, ExternalLink,
  File, Files, FolderClosed, FolderInput, FolderOpen, FolderPlus, Grid2X2, History, Import, LayoutGrid,
  LibraryBig, Link2, List, Menu, Moon, Palette, Pencil, Plus, RotateCcw, Search, Share, Star, Sun,
  Plug, ShieldCheck, Trash2, X, type LucideIcon,
} from 'lucide-react'
import { FilePreview, TypeIcon } from './FilePreview'
import { ColorMark } from './ColorMark'
import { LibraryDialog, type LibraryModal } from './LibraryDialogs'
import {
  fileEntry, fileKind, goTo, isFile, isFolder, metadata, moveEntries, normalize,
  type Changes, type FileKind, type Folder, type Item, type Library, type Route, type Section,
} from './library'
import { copyFile, makeFile, makeNode, type DesignFile } from './model'
import { downloadDocument } from './export'
import { createJam, createSample } from './sample'
import { importProjects, exportCollection } from './collections'
import { canEdit, errorText, type Role } from './cloud/api'
import { loadBoardFile, loadCollection, type Preferences } from './cloud/workspace'
import { AdminPanel, useAdminAccess } from './cloud/AdminPanel'
import { Connections } from './cloud/Connections'

type Props = {
  route: Route
  library: Library
  onChange: (changes: Changes) => Promise<boolean>
  notify: (message: string) => void
  dark: boolean
  roles: Map<string, Role>
  preferences: Preferences
  onPreference: (key: string, value: string) => Promise<void>
  onImportLegacy: () => Promise<boolean>
  legacyAvailable: boolean
  profile: ReactNode
  toggleTheme: () => void
  children: ReactNode
}
type MenuAction = { name: string; icon: LucideIcon; run: () => void; danger?: boolean; separator?: boolean; active?: boolean }
type MenuState = { left: number; top: number; actions: MenuAction[] }
type Sort = 'viewed' | 'edited' | 'created' | 'name' | 'deleted'
const labels: Record<Section, string> = { recents: 'Recents', all: 'All files', drafts: 'Drafts', folders: 'All folders', folder: 'Folder', starred: 'Starred', resources: 'Resources', trash: 'Trash', 'shared-files': 'Shared files', 'shared-folders': 'Shared folders', admin: 'Admin panel' }
const sortLabels: Record<Sort, string> = { viewed: 'Last viewed', edited: 'Last modified', created: 'Date created', name: 'Alphabetical', deleted: 'Date deleted' }
const dragType = 'application/x-vectorjam-items'

function elapsed(time: number, now: number) {
  const seconds = Math.max(0, (now - time) / 1000)
  if (seconds < 60) return 'just now'
  const [count, unit] = seconds < 3600 ? [Math.floor(seconds / 60), 'minute'] :
    seconds < 86400 ? [Math.floor(seconds / 3600), 'hour'] : [Math.floor(seconds / 86400), 'day']
  if (unit === 'day' && count > 30) return new Date(time).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })
  return count + ' ' + unit + (count === 1 ? '' : 's') + ' ago'
}

function ContextMenu({ menu, close }: { menu: MenuState; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    node.style.left = Math.max(6, Math.min(menu.left, innerWidth - node.offsetWidth - 8)) + 'px'
    node.style.top = Math.max(6, Math.min(menu.top, innerHeight - node.offsetHeight - 8)) + 'px'
    node.querySelector('button')?.focus({ preventScroll: true })
    const dismiss = (event: Event) => { if (!node.contains(event.target as Node)) close() }
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('resize', dismiss)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('focusin', dismiss)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('focusin', dismiss)
    }
  }, [menu])
  return <div className="lib-menu popover" role="menu" ref={ref} onKeyDown={event => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    const items = [...event.currentTarget.querySelectorAll('button')]
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length].focus()
  }}>
    {menu.actions.map(({ icon: Icon, name, separator, danger, active, run }) =>
      <button key={name} role="menuitem" data-divider={separator} data-danger={danger} onClick={() => { close(); run() }}>
        <Icon size={15} /><span>{name}</span>{active && <Check size={15} />}
      </button>)}
  </div>
}

export function Dashboard({ route, library, roles, preferences, onPreference, onImportLegacy, legacyAvailable, profile, onChange, notify, dark, toggleTheme, children }: Props) {
  const workspace = preferences.workspace ?? 'My workspace'
  const view = preferences.view ?? 'grid'
  const preference = preferences.order ?? 'edited'
  const savePreference = (key: string) => (value: string) => { void onPreference(key, value) }
  const setView = savePreference('view')
  const setPreference = savePreference('order')
  const defaultDirection = preferences.direction ?? 'desc'
  const recentDirection = preferences.viewedDirection ?? 'desc'
  const setDefaultDirection = savePreference('direction')
  const setRecentDirection = savePreference('viewedDirection')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('any')
  const [now, setNow] = useState(Date.now)
  const [drawer, setDrawer] = useState(false)
  const [pinned, setPinned] = useState(true)
  const [selected, select] = useState<string[]>([])
  const [over, setOver] = useState('')
  const [menu, setMenu] = useState<MenuState>()
  const [modal, setModal] = useState<LibraryModal>()
  const [connections, setConnections] = useState(() => new URLSearchParams(location.search).has('response_type'))
  const search = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const main = useRef<HTMLElement>(null)
  const anchor = useRef<string>('')
  const [order, setOrder] = useState<Sort>()
  const { section } = route
  const term = normalize(query)
  const inAdmin = section === 'admin' && !term
  const admin = useAdminAccess(inAdmin)
  const inTrash = section === 'trash'
  const folder = library.locations.find(item => item.id === route.id)
  const foldersOnly = section === 'folders' && !term
  const recents = section === 'recents' && !term
  const inbox = !term && (section === 'shared-files' || section === 'shared-folders')
  const resources = section === 'resources' && !term
  const sort = order ?? (recents ? 'viewed' : inTrash ? 'deleted' : preference === 'name' || preference === 'created' ? preference : 'edited')
  const byActivity = sort === 'viewed' || sort === 'deleted'
  const direction = byActivity ? recentDirection : defaultDirection
  const setDirection = byActivity ? setRecentDirection : setDefaultDirection
  const path = folder && !term ? [...library.parents(folder), folder] : []
  const stars = library.live.filter(item => item.starred)
  const templates = useMemo(() => resources ? [createJam(), createSample().file] : [], [resources])
  const visible = useMemo(() => {
    const results = (inTrash ? library.trash : library.live).filter(item => {
      if (kind !== 'any' && (isFolder(item) || fileKind(item.file) !== kind)) return false
      if (term) return normalize(item.name).includes(term) || (isFile(item) && item.file.pages.some(page => normalize(page.name).includes(term)))
      switch (section) {
        case 'recents': return isFile(item) && !item.hidden
        case 'shared-files': return item.received && isFile(item)
        case 'shared-folders': return item.received && isFolder(item)
        case 'all': return isFile(item)
        case 'folders': return isFolder(item) && !item.parent
        case 'folder': return item.parent === folder?.id
        case 'drafts': return isFile(item) && !item.parent
        case 'starred': return item.starred
        case 'trash': return true
        default: return false
      }
    })
    const timestamp = (item: Item) => sort === 'created' ? item.created : sort === 'deleted' ? item.trashed ?? 0 :
      sort === 'viewed' && isFile(item) ? item.viewed ?? item.updated : library.lastEdit(item)
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    results.sort((a, b) => {
      if (a.type !== b.type) return isFolder(a) ? -1 : 1
      const compare = sort === 'name' ? collator.compare(a.name, b.name) : timestamp(a) - timestamp(b)
      return direction === 'asc' ? compare : -compare
    })
    return results
  }, [library, inTrash, kind, term, section, folder, sort, direction])
  const picked = visible.filter(item => selected.includes(item.id))

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (route.section === 'folder' && !folder) goTo('folders')
  }, [route, folder])
  useLayoutEffect(() => {
    setKind('any'); setQuery(''); setDrawer(false); setOrder(undefined)
    setModal(undefined); setMenu(undefined); select([])
    main.current?.scrollTo(0, 0)
  }, [route])

  function visit(path: string) {
    setDrawer(false); setQuery(''); setKind('any'); select([]); setMenu(undefined)
    goTo(path)
  }

  async function create(file: DesignFile, parent = folder?.id) {
    if (await onChange({ entries: [fileEntry(file, parent)], documents: [file] })) goTo('file/' + file.id)
  }

  function blank(type: FileKind, parent = folder?.id) {
    const file = makeFile('Untitled')
    file.kind = type
    if (type === 'jam') file.pages[0].name = 'Page 1'
    else file.pages[0].nodes.push(makeNode('frame', { x: 0, y: 0, w: 1440, h: 1024 }, { name: 'Desktop', fill: '#FFFFFF' }))
    void create(file, parent)
  }

  async function importFiles(sources: File[]) {
    if (!sources.length) return
    try {
      const batches = await Promise.all(sources.map(async source => importProjects(await source.text(), folder?.id, inbox)))
      const entries = batches.flatMap(batch => batch.entries)
      const documents = batches.flatMap(batch => batch.documents)
      if (await onChange({ entries, documents })) {
        const hasFolders = entries.some(entry => entry.type === 'folder')
        const received = entries.some(entry => entry.received)
        const destination = hasFolders ? (received ? 'shared-folders' : 'folders') : (received ? 'shared-files' : 'recents')
        visit(folder ? 'folder/' + folder.id : destination)
        notify('Imported ' + entries.length + (entries.length === 1 ? ' item' : ' items'))
      }
    } catch (error) { notify(error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'Choose a valid Vectorjam document or folder archive.') }
  }

  function open(item: Item) {
    if (inTrash) { select([item.id]); return }
    visit(item.type + '/' + item.id)
  }
  async function star(items: Item[], value: boolean) {
    if (await onChange({ entries: items.map(item => ({ ...metadata(item), starred: value })) })) select([])
  }
  async function trash(items: Item[], restore = false) {
    const trashed = restore ? undefined : Date.now()
    const roots = items.filter(item => !library.parents(item).some(parent => items.includes(parent)))
    if (!roots.length) return
    const entries = roots.map(item => ({ ...metadata(item), trashed }))
    if (await onChange({ entries })) {
      notify(restore ? 'Restored to the original location' : 'Moved to trash')
      select([])
    }
  }
  async function duplicate(items: Item[]) {
    const files = items.filter(isFile)
    if (!files.length) return
    try {
      const documents = await Promise.all(files.map(async item => copyFile(await loadBoardFile(item.id))))
      const entries = documents.map((document, i) => fileEntry(document, files[i].parent))
      if (await onChange({ documents, entries })) {
        notify(documents.length === 1 ? 'File duplicated' : 'Files duplicated')
        select(entries.map(item => item.id))
      }
    } catch (error) { notify(errorText(error, 'Could not duplicate the selected files.')) }
  }
  async function download(item: Item) {
    try {
      if (isFolder(item)) exportCollection(await loadCollection(library, item), item)
      else downloadDocument(await loadBoardFile(item.id))
    } catch (error) { notify(errorText(error, 'Could not download this item.')) }
  }
  async function copyLink(item: Item) {
    const url = new URL(location.href)
    url.hash = '/' + item.type + '/' + item.id
    try { await navigator.clipboard.writeText(url.href); notify('Link copied. People with access can open it on any device.') }
    catch { setModal({ action: 'share', item }) }
  }
  function showMenu(event: MouseEvent, actions: MenuAction[], context = false) {
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    setMenu({ actions, left: context ? event.clientX : rect.left, top: context ? event.clientY : rect.bottom + 5 })
  }
  function creation(parent = folder?.id): MenuAction[] {
    return [
      { name: 'Design', icon: Files, run: () => blank('design', parent) },
      { name: 'Jam board', icon: LayoutGrid, run: () => blank('jam', parent) },
      { name: 'Folder', icon: FolderPlus, run: () => setModal({ action: 'folder', parent }) },
      ...(parent === folder?.id ? [{ name: 'Import from device', icon: Import, run: () => input.current?.click(), separator: true }] : []),
    ]
  }
  function itemMenu(event: MouseEvent, item: Item, context = false) {
    const items = picked.includes(item) ? picked : [item]
    const actions: MenuAction[] = []
    if (inTrash) {
      actions.push({ name: 'Restore', icon: RotateCcw, run: () => void trash(items, true) },
        { name: 'Delete forever…', icon: Trash2, run: () => setModal({ action: 'purge', items }), danger: true })
    } else {
      if (items.length === 1) {
        const path = item.type + '/' + item.id
        if (isFile(item)) actions.push({ name: 'Show in folder', icon: FolderOpen, run: () => visit(item.parent ? 'folder/' + item.parent : 'drafts') })
        actions.push({ name: 'Open', icon: File, run: () => open(item) },
          { name: 'Open in new tab', icon: ExternalLink, run: () => window.open('#/' + path, '_blank', 'noopener') },
          { name: 'Copy link', icon: Link2, run: () => void copyLink(item), separator: true },
          { name: 'Share a copy…', icon: Share, run: () => setModal({ action: 'share', item }) },
          { name: 'Download ' + item.type, icon: ArrowDownToLine, run: () => void download(item) })
        if (isFile(item)) actions.push({ name: 'Show version history', icon: History, run: () => setModal({ action: 'history', item }) })
        else actions.push({ name: 'Change folder color', icon: Palette, run: () => setModal({ action: 'color', item }) })
        if (isFolder(item) || canEdit(roles.get(item.id))) actions.push({ name: 'Rename', icon: Pencil, run: () => setModal({ action: 'rename', item }), separator: true })
      }
      const starred = items.every(item => item.starred)
      actions.push({ name: starred ? 'Remove from Starred' : 'Add to Starred', icon: Star, run: () => void star(items, !starred) })
      if (items.every(isFile)) actions.push({ name: 'Duplicate', icon: Copy, run: () => void duplicate(items) })
      actions.push({ name: 'Move to…', icon: FolderInput, run: () => setModal({ action: 'move', items }) })
      if (recents && items.every(isFile)) actions.push({ name: 'Remove from Recents', icon: X, run: () => {
        void onChange({ entries: items.filter(isFile).map(row => ({ ...metadata(row), hidden: true })) })
        select([])
      } })
      actions.push({ name: 'Move to trash', icon: Trash2, run: () => void trash(items), danger: true, separator: true })
    }
    showMenu(event, actions, context)
  }
  function sortMenu(event: MouseEvent) {
    const sorts: Sort[] = ['name', 'created', 'edited']
    if (recents) sorts.push('viewed')
    if (inTrash) sorts.push('deleted')
    showMenu(event, [
      ...sorts.map(key => ({ name: sortLabels[key], icon: ArrowUpDown, active: sort === key, run: () => {
        if (key !== 'viewed' && key !== 'deleted') setPreference(key)
        setOrder(key)
        if (key === 'viewed' || key === 'deleted') setRecentDirection('desc')
        else setDefaultDirection(key === 'name' ? 'asc' : 'desc')
      } })),
      { name: sort === 'name' ? 'A to Z' : 'Oldest first', icon: ArrowUpDown, separator: true, active: direction === 'asc', run: () => setDirection('asc') },
      { name: sort === 'name' ? 'Z to A' : 'Newest first', icon: ArrowUpDown, active: direction === 'desc', run: () => setDirection('desc') },
    ])
  }
  function pick(event: MouseEvent, item: Item, toggle = false) {
    if (event.shiftKey && visible.some(row => row.id === anchor.current)) {
      const first = visible.findIndex(row => row.id === anchor.current)
      const last = visible.indexOf(item)
      select(visible.slice(Math.min(first, last), Math.max(first, last) + 1).map(row => row.id))
      return
    }
    anchor.current = item.id
    if (toggle || event.ctrlKey || event.metaKey || inTrash) {
      select(previous => previous.includes(item.id) ? previous.filter(key => key !== item.id) : [...previous, item.id])
    } else open(item)
  }

  function dropTarget(key: string, folder?: Folder) {
    return {
      'data-over': over === key,
      onDragOver(event: DragEvent) {
        if (!event.dataTransfer.types.includes(dragType)) return
        event.preventDefault(); event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        setOver(key)
      },
      onDragLeave(event: DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver('')
      },
      async onDrop(event: DragEvent) {
        const ids = event.dataTransfer.getData(dragType).split(',')
        const items = visible.filter(item => ids.includes(item.id))
        if (!items.length) return
        event.preventDefault(); event.stopPropagation()
        setOver('')
        if (key === 'starred') return star(items, true)
        if (key === 'trash') return trash(items)
        if (key === 'drafts' && items.some(isFolder)) return notify('Drafts holds files. Move folders to All folders.')
        if (key === 'folders' && items.some(isFile)) return notify('Drop files on a folder or move them to Drafts.')
        try {
          const entries = moveEntries(items, folder, library)
          if (entries.length && await onChange({ entries })) {
            select([])
            notify('Moved to ' + (folder?.name ?? labels[key as Section]))
          }
        } catch (error) { if (error instanceof Error) notify(error.message) }
      },
    }
  }

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (event.defaultPrevented || modal || connections) return
      const cmd = event.ctrlKey || event.metaKey
      if (event.key === 'Escape') {
        if (menu) setMenu(undefined)
        else if (drawer) setDrawer(false)
        else if (selected.length) select([])
        else { setQuery(''); search.current?.blur() }
        return
      }
      if (menu || inAdmin) return
      if (cmd && event.code === 'KeyF') {
        event.preventDefault(); setDrawer(window.matchMedia('(max-width: 910px)').matches)
        requestAnimationFrame(() => search.current?.select())
        return
      }
      if (event.target instanceof HTMLElement && event.target.closest('input,select,textarea')) return
      if (cmd && event.code === 'KeyA') { event.preventDefault(); select(visible.map(row => row.id)) }
      else if (event.key === '?' && !cmd) setModal({ action: 'help' })
      else if (picked.length && !inTrash) {
        if (event.key === 'Delete') { event.preventDefault(); void trash(picked) }
        if (event.key === 'F2' && picked.length === 1 && (isFolder(picked[0]) || canEdit(roles.get(picked[0].id)))) setModal({ action: 'rename', item: picked[0] })
        if (cmd && event.code === 'KeyD' && picked.every(isFile)) { event.preventDefault(); void duplicate(picked) }
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  })

  function nav(key: Section, Icon: LucideIcon) {
    return <button className="lib-nav" aria-current={!term && (section === key || (section === 'folder' && key === 'folders') || (inbox && key === 'recents')) ? 'page' : undefined}
      onClick={() => visit(key)} {...(['starred', 'drafts', 'folders', 'trash'].includes(key) ? dropTarget(key) : {})}>
      <Icon size={16} />{labels[key]}
    </button>
  }
  function folderSlots(item: Folder) {
    const previews = (library.children.get(item.id) ?? []).filter(isFile).filter(child => !child.trashed).sort((a, b) => b.updated - a.updated)
    return <div className="lib-slots">{[0, 1, 2].map(i => {
      const child = previews[i]
      if (child) return <button key={child.id} disabled={inTrash} title={child.name} aria-label={'Open ' + child.name} onClick={() => open(child)}><FilePreview file={child.file} online /></button>
      return <button key={i} className="lib-unused" disabled={inTrash} title="Create file in folder" aria-label={'Create in ' + item.name}
        onClick={e => showMenu(e, creation(item.id))}><Plus size={16} /></button>
    })}</div>
  }
  function card(item: Item) {
    const active = selected.includes(item.id)
    const time = item.trashed ?? library.lastEdit(item)
    const subtitle = (inTrash ? 'Deleted ' : isFolder(item) ? 'Updated ' : 'Edited ') + elapsed(time, now)
    const location = library.byId.get(item.parent ?? '')?.name ?? (isFolder(item) ? workspace : 'Drafts')
    const kind = isFolder(item) ? 'folder' : fileKind(item.file)
    const pages = isFile(item) ? item.file.pages.length : 0
    const count = (library.children.get(item.id) ?? []).filter(child => !child.trashed).length
    const description = isFolder(item) ? count + (count === 1 ? ' item' : ' items') : pages ? pages + (pages === 1 ? ' page' : ' pages') : 'Board'
    return <article key={item.id} className={'lib-card ' + kind} data-selected={active} aria-label={item.name}
      draggable={!inTrash} onDragStart={event => {
        event.dataTransfer.setData(dragType, (active ? picked : [item]).map(row => row.id).join(','))
        event.dataTransfer.effectAllowed = 'move'
      }} onDragEnd={() => setOver('')}
      {...(!inTrash && isFolder(item) ? dropTarget('card' + item.id, item) : {})}
      onContextMenu={event => itemMenu(event, item, true)}>
      {isFolder(item) && view !== 'list' && folderSlots(item)}
      <button className="lib-open" onClick={e => pick(e, item)} aria-label={(inTrash ? 'Select ' : 'Open ') + item.name}
        title={item.name + ' · ' + description + ' · ' + location}>
        {isFile(item) && <FilePreview file={item.file} online />}
        <span className="lib-caption">
          {isFolder(item) ? <FolderClosed size={21} fill={item.color} color={item.color} /> : <TypeIcon kind={fileKind(item.file)} />}
          <span className="lib-details">
            <strong dir="auto">{item.name}</strong>
            <span className="lib-sub"><time dateTime={new Date(time).toISOString()} title={new Date(time).toLocaleString()}>{subtitle}</time>
              {term && <span className="lib-location"> · <bdi>{location}</bdi></span>}
            </span>
          </span>
        </span>
        <span className="lib-column" dir="auto">{location}</span>
        <span className="lib-column">{description}</span>
        <span className="lib-column">{subtitle}</span>
      </button>
      <button className="lib-select" aria-label={'Select item ' + item.name} role="checkbox" aria-checked={active} onClick={event => pick(event, item, true)}>
        {active && <Check size={14} />}
      </button>
      <div className="lib-actions">
        {inTrash ? <button title="Restore" aria-label={'Restore ' + item.name} onClick={() => void trash([item], true)}><RotateCcw size={15} /></button> :
          <button aria-pressed={!!item.starred} title={item.starred ? 'Remove from Starred' : 'Add to Starred'}
            aria-label={(item.starred ? 'Unstar ' : 'Star ') + item.name} onClick={() => void star([item], !item.starred)}>
            <Star size={15} fill={item.starred ? 'currentColor' : 'none'} /></button>}
        <button title="More actions" aria-label={'More actions for ' + item.name} onClick={event => itemMenu(event, item)}><Ellipsis size={16} /></button>
      </div>
    </article>
  }

  const heading = term ? 'Search results' : inbox ? 'Recents' : labels[section]
  const controls = !resources && <div className="lib-filters">
    {!foldersOnly && (term || section !== 'shared-folders') && <label className="lib-dropdown">
      <select aria-label="File type" value={kind} onChange={event => { select([]); setKind(event.target.value) }}>
        <option value="any">{folder || term || section === 'starred' || inTrash ? 'All types' : 'All files'}</option>
        <option value="jam">Jam boards</option><option value="design">Design</option>
      </select><ChevronDown size={12} />
    </label>}
    <button className="lib-order" aria-label="Sort by" title={sortLabels[sort]} onClick={sortMenu}><ArrowUpDown size={14} /><span>{sortLabels[sort]}</span><ChevronDown size={12} /></button>
    <div className="lib-view" role="group" aria-label="View mode">
      <button aria-pressed={view !== 'list'} title="Show as grid" aria-label="Show as grid" onClick={() => setView('grid')}><Grid2X2 size={15} /></button>
      <button aria-pressed={view === 'list'} title="Show as list" aria-label="Show as list" onClick={() => setView('list')}><List size={16} /></button>
    </div>
  </div>
  const hasHeader = (foldersOnly || folder) && !term
  const activeFolder = folder && !term ? folder : undefined
  const createFolder = () => setModal({ action: 'folder', parent: folder?.id })
  const workspaceActions: MenuAction[] = [
    { name: 'Rename workspace', icon: Pencil, run: () => setModal({ action: 'workspace' }) },
    { name: 'Download workspace files', icon: ArrowDownToLine, run: () => setModal({ action: 'share' }) },
    { name: 'Upload old browser files', icon: Import, run: () => setModal({ action: 'legacy' }) },
    { name: 'File management help', icon: CircleHelp, run: () => setModal({ action: 'help' }) },
  ]
  return <div className="library" data-drawer={drawer} data-selecting={!!picked.length} onDragOver={event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault()
  }} onDrop={event => {
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    if (inAdmin) return
    void importFiles([...event.dataTransfer.files])
  }}>
    {drawer && <button className="lib-overlay" aria-label="Close navigation" onClick={() => setDrawer(false)} />}
    <aside className="lib-sidebar" aria-label="File navigation">
      <div className="lib-brand">
        <button onClick={e => showMenu(e, workspaceActions)}><ColorMark />vectorjam<ChevronDown size={13} /></button>
        <button className="lib-tool" onClick={toggleTheme} title={dark ? 'Switch to light theme' : 'Switch to dark theme'} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}>{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
      </div>
      <div className="lib-search"><Search size={16} /><input ref={search} value={query} type="text" aria-label="Search files and folders" placeholder="Search" dir="auto"
        onKeyDown={e => { if (e.key === 'Enter') setDrawer(false) }}
        onChange={event => { setQuery(event.target.value); select([]); setKind('any'); main.current?.scrollTo(0, 0) }} />
        {query && <button aria-label="Clear search" onClick={() => { setQuery(''); search.current?.focus() }}><X size={14} /></button>}
      </div>
      <nav>{nav('recents', Clock)}{nav('starred', Star)}
        <button className="lib-nav" onClick={() => { setDrawer(false); setConnections(true) }}><Plug size={16} />AI connections</button>
        {admin.access === 'granted' && nav('admin', ShieldCheck)}
      </nav>
      <div className="lib-split" />
      <button className="lib-workspace" onClick={e => showMenu(e, workspaceActions)}>
        <span className="lib-avatar">{workspace.slice(0, 1).toUpperCase()}</span><bdi>{workspace}</bdi><ChevronDown size={12} />
      </button>
      <nav>{nav('drafts', File)}{nav('all', Files)}{nav('folders', LayoutGrid)}{nav('resources', LibraryBig)}{nav('trash', Trash2)}</nav>
      <div className="lib-split" />
      <button className="lib-pinned" aria-label="Toggle starred shortcuts" aria-expanded={pinned} onClick={() => setPinned(value => !value)}>{pinned ? <ChevronDown size={12} /> : <ChevronRight size={12} />}Starred</button>
      {pinned && <div className="lib-shortcuts">
        {stars.map(item => <button key={item.id} className="lib-nav" onClick={() => visit(item.type + '/' + item.id)}
          onContextMenu={event => { if (!inTrash) itemMenu(event, item, true) }} title={item.name}
          {...(isFolder(item) ? dropTarget('pin' + item.id, item) : {})}>
          {isFolder(item) ? <FolderClosed color={item.color} fill={item.color} size={16} /> : <TypeIcon kind={fileKind(item.file)} />}
          <bdi>{item.name}</bdi></button>)}
        {!stars.length && <span>Star a file or folder to pin it here.</span>}
      </div>}
      <button className="lib-storage" onClick={() => setModal({ action: 'share' })}>
        <ArrowDownToLine size={16} /><span>Download workspace files</span>
      </button>
      <div className="lib-account">{profile}</div>
    </aside>
    <main ref={main} className="lib-main" onClick={event => {
      if (!(event.target as Element).closest('article, button, input, select, dialog')) select([])
    }}>
      <header className="lib-header">
        <button className="lib-tool lib-navtoggle" aria-label="Open navigation" onClick={() => setDrawer(true)}><Menu size={19} /></button>
        {activeFolder ? <nav className="lib-crumbs" aria-label="Breadcrumbs">
          <button onClick={() => visit('folders')} {...dropTarget('folders')}>{workspace}</button>
          {path.slice(0, -1).map(item => <span key={item.id}><ChevronRight size={13} />
            <button onClick={() => visit('folder/' + item.id)} {...dropTarget('crumb' + item.id, item)}>{item.name}</button></span>)}
        </nav> : <h1>{inAdmin && admin.access !== 'granted' ? 'Vectorjam' : heading}</h1>}
        {!inTrash && !inAdmin && <div className="lib-create">
          {hasHeader ? <>
            {activeFolder ? <button className="lib-primary" onClick={event => showMenu(event, creation())}><Plus size={16} />Create<ChevronDown size={12} /></button>
              : <button className="lib-primary" onClick={createFolder}><Plus size={16} />Folder</button>}
            <button className="lib-outline" onClick={() => setModal({ action: 'share', item: activeFolder })}>{activeFolder ? 'Share' : 'Download workspace files'}</button>
          </> : <>
            <button aria-label="New Design file" onClick={() => blank('design')}><TypeIcon kind="design" />Design</button>
            <button aria-label="New Jam board" onClick={() => blank('jam')}><TypeIcon kind="jam" />Jam board</button>
            <button aria-label="New folder" onClick={createFolder}><FolderPlus className="lib-folder-plus" size={16} />Folder</button>
            <button onClick={() => input.current?.click()}><Import size={15} />Import from device</button>
          </>}
        </div>}
      </header>
      {inAdmin ? <AdminPanel {...admin} /> : <>
      {legacyAvailable && <div className="lib-migration">
        <p>This browser still has files saved by an older version of Vectorjam.</p>
        <button className="secondary-button" onClick={() => setModal({ action: 'legacy' })}><Import size={15} />Upload old browser files</button>
      </div>}
      <div className={'lib-toolbar' + (hasHeader ? ' lib-big' : '')}>
        {hasHeader ? <div className="lib-folder-title">
          {activeFolder ? <FolderClosed fill={activeFolder.color} color={activeFolder.color} size={32} /> : <span className="lib-avatar">{workspace.slice(0, 1).toUpperCase()}</span>}
          <button onClick={e => activeFolder ? itemMenu(e, activeFolder) : showMenu(e, workspaceActions)}>
            <bdi>{activeFolder?.name ?? workspace}</bdi><ChevronDown size={15} /></button>
          {activeFolder && <button className="lib-tool" title="Star folder" aria-label="Star folder" aria-pressed={!!activeFolder.starred} onClick={() => void star([activeFolder], !activeFolder.starred)}>
            <Star fill={activeFolder.starred ? 'currentColor' : 'none'} size={17} />
          </button>}
        </div> : (recents || inbox) ? <div className="lib-tabs">
          <button aria-pressed={recents} onClick={() => visit('recents')}>Recently viewed</button>
          <button aria-pressed={section === 'shared-files'} onClick={() => visit('shared-files')}>Shared files</button>
          <button aria-pressed={section === 'shared-folders'} onClick={() => visit('shared-folders')}>Shared folders</button>
        </div> : <span className="lib-count">{resources ? 'Start from a template' : visible.length + (visible.length === 1 ? ' item' : ' items')}</span>}
        {controls}
      </div>
      {resources ? <div className="lib-grid">{templates.map(file => <article key={file.id} className="lib-card">
        <button className="lib-open" onClick={() => void create(fileKind(file) === 'jam' ? createJam() : createSample().file)}>
          <FilePreview file={file} /><span className="lib-caption"><TypeIcon kind={fileKind(file)} />
            <span className="lib-details"><strong dir="auto">{file.name}</strong><span className="lib-sub">Use template</span></span></span>
        </button>
      </article>)}</div> : visible.length ? <div className={view === 'list' ? 'lib-list' : 'lib-grid'}>
        {view === 'list' && <div className="lib-list-head"><span>Name</span><span>Location</span><span>Contents</span><span>{inTrash ? 'Deleted' : 'Last modified'}</span></div>}
        {visible.map(card)}
      </div> : <div className="lib-empty">
        {term || kind !== 'any' ? <><Search /><h2>No matching items</h2><button className="secondary-button" onClick={() => { setKind('any'); setQuery('') }}>Clear filters</button></>
          : inTrash ? <><Trash2 /><h2>Trash is empty</h2><p>Deleted files and folders appear here until you remove them permanently.</p></>
          : inbox ? <><Share /><h2>No {labels[section].toLowerCase()} yet</h2><p>Accept an invitation or import an editable copy someone sent you.</p>
            <button className="secondary-button" onClick={() => input.current?.click()}><Import size={15} />Import shared copy</button></>
          : section === 'starred' ? <><Star /><h2>No starred items</h2><p>Use the star on a file or folder to keep it here.</p></>
          : foldersOnly ? <><FolderPlus /><h2>No folders yet</h2><button className="secondary-button" onClick={createFolder}>Create folder</button></>
          : <><Files /><h2>{activeFolder ? 'This folder is empty' : recents ? 'No recent files' : 'No files yet'}</h2>
            <button className="secondary-button" onClick={() => blank('jam')}><Plus size={15} />New Jam board</button></>}
      </div>}
      </>}
    </main>
    {picked.length > 0 && <div className="lib-bulk" role="group" aria-label="Selection actions">
      <span>{picked.length} selected</span>
      {inTrash ? <>
        <button onClick={() => void trash(picked, true)}><RotateCcw size={15} />Restore</button>
        <button onClick={() => setModal({ action: 'purge', items: picked })}><Trash2 size={15} />Delete forever</button>
      </> : <>
        <button onClick={() => setModal({ action: 'move', items: picked })}><FolderInput size={16} />Move</button>
        <button aria-label="Toggle stars" onClick={() => void star(picked, !picked.every(item => item.starred))}><Star size={16} /></button>
        <button aria-label="Move selection to trash" onClick={() => void trash(picked)}><Trash2 size={16} /></button>
      </>}
      <button aria-label="Clear selection" onClick={() => select([])}><X size={16} /></button>
    </div>}
    <button className="lib-help" aria-label="Help" title="Help" onClick={() => setModal({ action: 'help' })}>?</button>
    {menu && <ContextMenu menu={menu} close={() => setMenu(undefined)} />}
    {connections && <Connections files={library.live.filter(isFile)} roles={roles} close={() => setConnections(false)} />}
    {modal && <LibraryDialog modal={modal} library={library} workspace={workspace} onWorkspace={savePreference('workspace')} roles={roles} onImportLegacy={onImportLegacy}
      close={() => setModal(undefined)} onChange={onChange} notify={notify} onCreated={created => visit(created.parent ? 'folder/' + created.parent : 'folders')} />}
    <input className="hidden-input" aria-label="Choose project files" ref={input} multiple type="file" accept=".vectorjam,.vectorroom,.json,application/json" onChange={event => {
      const sources = [...(event.currentTarget.files ?? [])]
      event.currentTarget.value = ''
      void importFiles(sources)
    }} />
    {children}
  </div>
}
