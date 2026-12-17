import { useEffect, useId, useState } from 'react'
import { ArrowUpRight, Check, Copy, KeyRound, Plug, RefreshCw } from 'lucide-react'
import { Dialog } from '../Dialogs'
import { fileKind, type FileItem } from '../library'
import { canEdit, errorText, requireClient, type Role } from './api'
import { authorization, resource } from './mcpOAuth'
import { claudeConnector, commands, desktopApps } from './mcpLaunch'
import './connections.css'

type Rights = Record<string, 'read' | 'edit'>
type Connection = { id: string; label: string; boards: Rights; can_create: boolean; expires: string }
type Props = { files: FileItem[]; roles: Map<string,Role>; close: () => void }

async function manage<T>(action: string, data: object = {}): Promise<T> {
  const result = await requireClient().rpc('vj_mcp_manage', { p_action: action, p_data: data })
  if (result.error) throw result.error
  return result.data as T
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [message,setMessage] = useState('')
  return <div className="mcp-copy">
    <input aria-label={label} readOnly dir="ltr" value={value} onFocus={event => event.currentTarget.select()} />
    <button className="icon-button" title={'Copy ' + label} aria-label={'Copy ' + label} onClick={async () => {
      try { await navigator.clipboard.writeText(value); setMessage('Copied') }
      catch { setMessage('Select and copy the text manually.') }
      setTimeout(() => setMessage(''),2500)
    }}>{message === 'Copied' ? <Check size={16} /> : <Copy size={16} />}</button>
    {message && <span role="status">{message}</span>}
  </div>
}

const tabs = ['Quick connect', 'Manual setup']
type Launch = typeof desktopApps[number]['id'] | 'web'

function ConnectionSetup() {
  const id = useId()
  const [tab,setTab] = useState(0)
  const [launch,setLaunch] = useState<Launch>()
  return <>
    <div className="mcp-tabs" role="tablist" aria-label="Connection method">
      {tabs.map((title,index) => <button key={title} id={id + '-tab-' + index}
        role="tab" aria-selected={tab === index} aria-controls={id + '-panel-' + index}
        tabIndex={tab === index ? 0 : -1} onClick={() => setTab(index)}
        onKeyDown={event => {
          const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
            Home: 0, End: tabs.length - 1 }[event.key]
          if (next === undefined) return
          event.preventDefault()
          setTab(next)
          document.getElementById(id + '-tab-' + next)?.focus()
        }}>{title}</button>)}
    </div>
    <section className="mcp-setup" role="tabpanel" id={id + '-panel-0'} aria-labelledby={id + '-tab-0'} hidden={tab !== 0}>
      <h3>Choose an app</h3>
      <div className="mcp-apps">
        {desktopApps.map(app => <a className="mcp-app" key={app.id} href={app.href}
          aria-label={'Open ' + app.name + ' · ' + app.subtitle} onClick={() => setLaunch(app.id)}>
          <img src={'/mcp/' + app.id + '-color.svg'} alt="" width="34" height="34" />
          <span><strong>{app.name}</strong><small>{app.subtitle}</small></span>
          <ArrowUpRight size={16} />
        </a>)}
      </div>
      <a className="mcp-web" href={claudeConnector} target="_blank" rel="noopener noreferrer" onClick={() => setLaunch('web')}>
        Connect Claude on the web <ArrowUpRight size={14} />
      </a>
      <div className="mcp-guide" role="status">
        {!launch ? <p>Open the desktop app and send the prepared request. You choose which files to share when Vectorjam asks for permission.</p>
          : launch === 'web' ? <p>In Claude, verify the Vectorjam URL and add the connector. Choose <strong>Register automatically</strong> if asked, then sign in and approve file access.</p>
          : <>
            {launch === 'codex' ? <p>Review and send the request in Codex. Sign in when the browser opens, then choose the files Codex can access.</p>
              : <p>Send the request in Claude Code. Open <strong>/mcp → vectorjam → Authenticate</strong>, then choose the files to share.</p>}
            <p>App didn’t open? <button className="mcp-link" onClick={() => setTab(1)}>Use manual setup</button></p>
          </>}
      </div>
    </section>
    <section className="mcp-setup" role="tabpanel" id={id + '-panel-1'} aria-labelledby={id + '-tab-1'} hidden={tab !== 1}>
      <h3>Remote MCP server</h3>
      <p>Paste this URL into your AI app. Sign in to Vectorjam, then choose the files it can access.</p>
      <CopyField label="server URL" value={resource} />
      <details><summary>Connect from the command line</summary>
        <h4>Codex</h4><CopyField label="Codex command" value={commands.codex} />
        <h4>Claude Code</h4><CopyField label="Claude Code command" value={commands.claude} />
      </details>
    </section>
  </>
}

export function Connections({ files, roles, close }: Props) {
  const [oauth] = useState(() => authorization(location.search))
  const [requested] = useState(() => new URLSearchParams(location.search).has('response_type'))
  const [creating,setCreating] = useState(requested)
  const [manual,setManual] = useState('')
  const [list,setList] = useState<Connection[]>()
  const [refresh,setRefresh] = useState(0)
  const [name,setName] = useState('')
  const [filter,setFilter] = useState('')
  const [boards,setBoards] = useState<Rights>({})
  const [canCreate,setCreate] = useState(false)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const count = Object.keys(boards).length
  const matching = files.filter(file => file.name.toLowerCase().includes(filter.toLowerCase()))
  const valid = (oauth || name.trim()) && (count || canCreate) && !busy

  useEffect(() => {
    if (requested || creating || manual || busy) return
    let active = true
    let timer: number | undefined
    function load() {
      manage<Connection[]>('list').then(data => { if (active) setList(data) })
        .catch(e => { if (active) setError(errorText(e,'Could not load connections.')) })
    }
    // Sign-in happens in another window. Only show grants confirmed by Supabase.
    function onReturn() {
      window.clearTimeout(timer)
      timer = window.setTimeout(load, 800)
    }
    load()
    window.addEventListener('focus',onReturn)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.removeEventListener('focus',onReturn)
    }
  }, [requested,creating,manual,busy,refresh])

  function finish(code?: string) {
    if (requested) history.replaceState(null,'',location.pathname + location.hash)
    if (oauth) {
      const callback = new URL(oauth.redirect_uri)
      if (oauth.state !== null) callback.searchParams.set('state',oauth.state)
      if (code) callback.searchParams.set('code',code)
      else callback.searchParams.set('error','access_denied')
      location.replace(callback.href)
    }
    close()
  }
  async function run(action: () => Promise<void>) {
    setError(''); setBusy(true)
    try { await action() }
    catch (e) { setError(errorText(e,'Could not save this connection.')) }
    finally { setBusy(false) }
  }
  function approve() {
    if (!valid) return
    void run(async () => {
      const data = { boards, can_create:canCreate }
      if (oauth) {
        const { client_id, redirect_uri, challenge, label } = oauth
        const result = await manage<{code:string}>('authorize',{ ...data,client_id,redirect_uri,challenge,label })
        finish(result.code)
      } else if (!requested) {
        const result = await manage<{token:string}>('token',{ ...data,label:name.trim() })
        setManual(result.token)
        setCreating(false)
      }
    })
  }
  const invalid = requested && !oauth
  return <Dialog title={oauth ? 'Connect to Vectorjam' : 'AI connections'} className="library-dialog mcp-dialog" close={() => { if (!busy) finish() }}>
    <div className="mcp-body">
      {invalid ? <p role="alert">Invalid connection request. Start again from your MCP client.</p> : manual ? <>
        <h3>Copy your access token</h3>
        <p>This token will only be shown once. It expires in 30 days. Keep it private and use it as a Bearer token in your MCP client.</p>
        <CopyField label="access token" value={manual} />
      </> : creating ? <>
        {oauth ? <>
          <h3><Plug size={17} />{oauth.label}</h3>
          <p>Only approve if you started this connection. The app can read the full contents of selected files and send them to its AI provider.</p>
          <code dir="ltr">{oauth.redirect_uri}</code>
        </> : <>
          <label>Connection name<input className="mcp-input" maxLength={140} placeholder="My assistant" value={name} onChange={e => setName(e.target.value)} /></label>
          <p>Anyone with this token can access the files you choose for 30 days. Keep it outside chat and source code.</p>
        </>}
        <h3>File access <small>{count} selected</small></h3>
        {files.length > 5 && <input className="mcp-input" type="search" placeholder="Search files" aria-label="Search files" value={filter} onChange={e => setFilter(e.target.value)} />}
        <div className="mcp-files">
          {matching.length === 0 && <p>{files.length ? 'No matches' : 'No files yet. You can allow the app to create one.'}</p>}
          {matching.map(item => <label className="mcp-row" key={item.id}>
            <span><bdi>{item.name}</bdi><small>{fileKind(item.file) === 'jam' ? 'Jam board' : 'Design'}</small></span>
            <select aria-label={'Access to '+item.name} value={boards[item.id] ?? ''} onChange={e => {
              const next = { ...boards }, value = e.target.value
              if (value === 'read' || value === 'edit') next[item.id] = value
              else delete next[item.id]
              setBoards(next)
            }}>
              <option value="">No access</option><option value="read">Can view</option>
              {canEdit(roles.get(item.id)) && <option value="edit">Can edit</option>}
            </select>
          </label>)}
        </div>
        <label className="mcp-check"><input type="checkbox" checked={canCreate} onChange={e => setCreate(e.target.checked)} />Allow creating and editing new files in Drafts</label>
        <p>You can revoke access anytime in AI connections.</p>
      </> : <>
        <ConnectionSetup />
        <div className="mcp-row"><h3>Connected apps
          <button className="icon-button" title="Refresh connections" aria-label="Refresh connections" disabled={busy}
            onClick={() => { setError(''); setRefresh(n => n+1) }}><RefreshCw size={14} /></button>
        </h3><button className="secondary-button" onClick={() => {
          setError(''); setCreating(true)
        }}><KeyRound size={15} />New token</button></div>
        {!list && !error && <p>Loading connections…</p>}
        {list?.length === 0 && <p>No apps have access yet. Use a token for clients without browser sign-in.</p>}
        {list?.map(item => <div className="mcp-row" key={item.id}>
          <details><summary><bdi>{item.label}</bdi></summary>
            <small>Expires {new Date(item.expires).toLocaleDateString()}</small>
            {item.can_create && <small>Can create files</small>}
            {Object.entries(item.boards).map(([id,mode]) => <small key={id}><bdi>{files.find(file => file.id === id)?.name ?? 'Unavailable file'}</bdi> · {mode === 'edit' && canEdit(roles.get(id)) ? 'Can edit' : 'Can view'}</small>)}
          </details>
          <button className="secondary-button" disabled={busy} onClick={() => void run(async () => {
            await manage('revoke',{ id:item.id })
            setList(list.filter(other => other.id !== item.id))
          })}>Revoke</button>
        </div>)}
      </>}
      {error && <p className="dialog-error" role="alert">{error}</p>}
    </div>
    <footer className="dialog-footer">
      <button className="secondary-button" disabled={busy} onClick={() => finish()}>{creating && !invalid ? 'Cancel' : 'Done'}</button>
      {creating && !invalid && <button className="accent-button" disabled={!valid} onClick={approve}>{busy ? 'Connecting…' : oauth ? 'Allow access' : 'Create token'}</button>}
    </footer>
  </Dialog>
}
