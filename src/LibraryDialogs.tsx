import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowDownToLine, Check, Copy, File, FolderClosed, History, Link2, RotateCcw, Search, Share } from 'lucide-react'
import { Dialog } from './Dialogs'
import { FilePreview } from './FilePreview'
import { colors, fileEntry, isFolder, moveEntries, newFolder, normalize, revision, type Changes, type FileItem, type Folder, type Item, type Library, type Revision } from './library'
import { copyFile } from './model'
import { readVersions } from './storage'
import { exportCollection, sharedCopy } from './collections'
import { downloadPortable } from './export'

export type LibraryModal =
  | { action: 'folder'; parent?: string }
  | { action: 'rename'; item: Item }
  | { action: 'color'; item: Folder }
  | { action: 'move' | 'purge'; items: Item[] }
  | { action: 'history'; item: FileItem }
  | { action: 'share'; item?: Item }
  | { action: 'workspace' }
  | { action: 'help' }

type Props = {
  modal: LibraryModal
  library: Library
  workspace: string
  onWorkspace: (name: string) => void
  onChange: (change: Changes) => Promise<boolean>
  close: () => void
  notify: (message: string) => void
  onCreated: (folder: Folder) => void
}

function ColorChoices({ color, set }: { color: string; set: (value: string) => void }) {
  return <div className="lib-colors" role="group" aria-label="Folder color">
    {Object.entries(colors).map(([name, value]) => <button key={name} style={{ background: value }} type="button" aria-label={name}
      title={name} aria-pressed={value === color} onClick={() => set(value)}>{value === color && <Check size={15} />}</button>)}
  </div>
}

export function LibraryDialog({ modal, library, close, onChange, notify, workspace, onWorkspace, onCreated }: Props) {
  const [color, setColor] = useState(modal.action === 'color' ? modal.item.color : colors.Blue)
  const [name, setName] = useState(modal.action === 'rename' ? modal.item.name : modal.action === 'workspace' ? workspace : modal.action === 'folder' ? 'Untitled folder' : '')
  const [destination, setDestination] = useState<Folder>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [copied, setCopied] = useState(false)
  const [versions, setVersions] = useState<Revision[]>()
  const [selected, setSelected] = useState<Revision>()
  const [previewPage, setPreviewPage] = useState('')
  const shareFile = useMemo(() => modal.action === 'share' && modal.item ? sharedCopy(library, modal.item) : undefined, [modal, library])
  useEffect(() => {
    if (modal.action !== 'history') return
    let alive = true
    readVersions(modal.item.id).then(list => { if (alive) setVersions(list) })
      .catch(() => { if (alive) setError('Could not load version history.') })
    return () => { alive = false }
  }, [modal])

  const save = async (change: Changes, message = '', after = close) => {
    if (pending) return
    setPending(true)
    setError('')
    const success = await onChange(change)
    setPending(false)
    if (!success) { setError('Could not save. Check available space in this browser.'); return }
    if (message) notify(message)
    after()
  }
  function form(title: string, label: string, content: ReactNode, submit: () => void, disabled = false, danger = false) {
    return <Dialog title={title} close={pending ? () => {} : close} className="library-dialog">
      <form onSubmit={event => { event.preventDefault(); if (!pending && !disabled) submit() }}>
        <div className="lib-body">{content}{error && <p className="lib-error" role="alert">{error}</p>}</div>
        <footer className="dialog-footer"><button type="button" className="secondary-button" disabled={pending} onClick={close}>Cancel</button>
          <button className={danger ? 'danger-button' : 'accent-button'} disabled={pending || disabled}>{label}</button></footer>
      </form>
    </Dialog>
  }

  if (modal.action === 'folder' || modal.action === 'rename' || modal.action === 'workspace') {
    const title = modal.action === 'folder' ? 'New folder' : modal.action === 'workspace' ? 'Rename workspace' : 'Rename ' + modal.item.type
    return form(title, modal.action === 'folder' ? 'Create folder' : 'Save', <>
      <label>Name<input autoFocus required dir="auto" className="full-input" onFocus={event => event.target.select()} maxLength={140}
        value={name} onChange={event => setName(event.target.value)} /></label>
      {modal.action === 'folder' && <ColorChoices color={color} set={setColor} />}
    </>, () => {
      const value = name.trim()
      if (modal.action === 'workspace') { onWorkspace(value); close() }
      else if (modal.action === 'folder') {
        const folder = newFolder(value, modal.parent, color)
        void save({ entries: [folder] }, 'Folder created', () => { close(); onCreated(folder) })
      } else {
        const update = { name: value, updated: Date.now() }
        const item = modal.item
        void save(isFolder(item) ? { entries: [{ ...item, ...update }] } : { documents: [{ ...item.file, ...update }] })
      }
    }, !name.trim())
  }

  if (modal.action === 'color') return form('Change folder color', 'Save', <>
    <div className="lib-inline"><FolderClosed color={color} fill={color} /><bdi>{modal.item.name}</bdi></div>
    <ColorChoices color={color} set={setColor} />
  </>, () => void save({ entries: [{ ...modal.item, color, updated: Date.now() }] }))

  if (modal.action === 'move') {
    const ids = new Set(modal.items.map(item => item.id))
    const rootLabel = modal.items.some(isFolder) ? 'Workspace root' : 'Drafts'
    const options = library.locations.filter(folder =>
      ![...library.parents(folder), folder].some(parent => ids.has(parent.id)) && normalize(folder.name).includes(normalize(search)))
    const option = (folder?: Folder) => <button type="button" key={folder?.id ?? 'root'} aria-pressed={destination?.id === folder?.id}
      onClick={() => setDestination(folder)}>
      {folder ? <FolderClosed size={17} color={folder.color} fill={folder.color} /> : <File size={16} />}
      <span>{folder ? [...library.parents(folder), folder].map(item => item.name).join(' / ') : rootLabel}</span>
      {destination?.id === folder?.id && <Check size={15} />}
    </button>
    return form('Move to', 'Move here', <>
      <div className="lib-search"><Search size={16} /><input aria-label="Search destinations" autoFocus placeholder="Find a folder" value={search} onChange={e => setSearch(e.target.value)} dir="auto" /></div>
      <div className="lib-destinations">{option()}{options.map(option)}</div>
    </>, () => {
      try { void save({ entries: moveEntries(modal.items, destination, library) }, 'Moved to ' + (destination?.name ?? rootLabel)) }
      catch { setError('Choose another destination.') }
    }, modal.items.every(item => item.parent === destination?.id))
  }

  if (modal.action === 'purge') {
    const purge = [...new Set(modal.items.flatMap(item => library.subTree(item, true).map(node => node.id)))]
    return form('Delete forever?', 'Delete forever', <p>
      This permanently removes {purge.length === 1 ? <bdi>{modal.items[0].name}</bdi> : purge.length + ' items, including folder contents'} and all saved versions from this browser. You can’t undo this.
    </p>, () => void save({ purge }, 'Deleted permanently'), false, true)
  }

  if (modal.action === 'history') {
    const item = modal.item
    const original = item.file
    const preview = selected?.document ?? original
    const page = preview.pages.find(item => item.id === previewPage) ?? preview.pages.find(page => page.nodes.some(node => node.visible)) ?? preview.pages[0]
    const saveVersion = () => {
      const entry = revision(original, name.trim() || 'Saved version')
      void save({ versions: [entry] }, '', () => { setName(''); setVersions([entry, ...(versions ?? [])]); setSelected(entry) })
    }
    const restore = (version: Revision) => void save({
      versions: [revision(original, 'Before restore')],
      documents: [{ ...version.document, id: item.id, name: item.name, updated: Date.now() }],
    }, 'Restored version. The previous state is in version history.')
    return <Dialog title="Version history" close={close} className="library-dialog lib-history">
      <div className="lib-body">
        <form className="lib-inline" onSubmit={event => { event.preventDefault(); saveVersion() }}>
          <input className="full-input" aria-label="Version name" placeholder="Name this version" value={name} dir="auto" maxLength={140} onChange={event => setName(event.target.value)} />
          <button className="accent-button" disabled={pending || !versions}>Save version</button>
        </form>
        <div className="lib-history-grid">
          <div>
            <FilePreview file={preview} pageId={page.id} />
            <div className="lib-inline">
              <bdi>{item.name}</bdi>
              <select aria-label="Preview page" value={page.id} onChange={event => setPreviewPage(event.target.value)}>
                {preview.pages.map((page, index) => <option key={page.id} value={page.id}>{index + 1} · {page.name}</option>)}
              </select>
            </div>
          </div>
          <div className="lib-destinations">
            <button aria-pressed={!selected} onClick={() => setSelected(undefined)}><History size={15} /> Current version</button>
            {!versions && !error && <p>Loading…</p>}
            {versions?.map(entry => <button key={entry.id} aria-pressed={entry === selected} onClick={() => setSelected(entry)}>
              <span><bdi>{entry.name}</bdi><small>{new Date(entry.date).toLocaleString()}</small></span>
            </button>)}
          </div>
        </div>
        <p>{selected ? 'Restoring saves a backup of the current file first.' : 'The first edit after opening a file saves its previous state here.'}</p>
        {error && <p role="alert" className="lib-error">{error}</p>}
      </div>
      {selected && <footer className="dialog-footer">
        <button className="secondary-button" disabled={pending} onClick={() => {
          const copy = copyFile(selected.document)
          void save({ documents: [copy], entries: [fileEntry(copy, item.parent)] }, 'Created a copy')
        }}><Copy size={15} />Duplicate</button>
        <button className="accent-button" disabled={pending} onClick={() => restore(selected)}><RotateCcw size={15} />Restore version</button>
      </footer>}
    </Dialog>
  }

  if (modal.action === 'share') {
    const item = modal.item
    const url = new URL(location.href)
    if (item) url.hash = '/' + item.type + '/' + item.id
    return <Dialog title={item ? 'Share a copy' : 'Export workspace'} close={close} className="library-dialog">
      <div className="lib-body">
        <strong dir="auto">{item?.name ?? workspace}</strong>
        <p>{item ? 'Send an editable copy. After import, the recipient can find it in Recents → Shared ' + item.type + 's.' : 'Download all active files and folders together. Trash and older versions stay in this browser.'}</p>
        {shareFile && navigator.canShare?.({ files: [shareFile] }) && <button className="accent-button" onClick={async () => {
          try { await navigator.share({ files: [shareFile] }) }
          catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) setError('Could not share this file. Download a copy to send it manually.') }
        }}><Share size={15} />Share with an app</button>}
        <button className="accent-button" onClick={() => shareFile ? downloadPortable(shareFile) : exportCollection(library)}>
          <ArrowDownToLine size={16} />Download {item?.type ?? 'workspace'}
        </button>
        {item && <>
          <p>Local links work only in this browser profile. Copies don’t sync.</p>
          <div className="lib-inline"><input readOnly className="full-input" aria-label="Local link" value={url.href} onFocus={event => event.currentTarget.select()} />
            <button className="secondary-button" onClick={async () => {
              try { await navigator.clipboard.writeText(url.href); setCopied(true) }
              catch { setError('Select and copy the local link above.') }
            }}><Link2 size={15} />{copied ? 'Copied' : 'Copy local link'}</button></div>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  }

  return <Dialog title="Managing your files" close={close} className="library-dialog">
    <div className="lib-body">
      <p>Files, folders and version history are saved in this browser. Create as many as your device storage allows. Download a copy before clearing browser data.</p>
      <p>Click to open. Right-click for more actions. Drag files onto folders, Starred or Drafts.</p>
      {[['Search', 'Ctrl F'], ['Select multiple', 'Ctrl / Shift + click'], ['Select all', 'Ctrl A'], ['Rename', 'F2'], ['Duplicate', 'Ctrl D'], ['Move to trash', 'Delete'], ['Clear selection', 'Esc']].map(([action, key]) =>
        <div className="lib-key" key={key}>{action}<kbd>{key}</kbd></div>)}
    </div>
  </Dialog>
}
