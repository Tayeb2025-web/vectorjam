import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { ArrowLeft, ArrowRight, Cloud, Copy, FileUp, KeyRound, Link, LoaderCircle, MessageSquare, Plus, RefreshCw, Shield, Trash2, Users } from 'lucide-react'
import { Dialog } from '../Dialogs'
import { TypeIcon } from '../FilePreview'
import { goTo, type FileKind } from '../library'
import type { DesignFile } from '../model'
import { parseDesign } from '../storage'
import {
  acceptInvite, canComment, changeMember, cloudClient, comment, displayName, errorText, listBoards, readComments,
  passkeys, requireClient, revokeInvites, roleLabel, shareInvite, type CloudBoard, type CloudComment, type InviteRole, type Member, type Role,
} from './api'
import type { RoomView } from './room'

export function useCloudAuth() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  useEffect(() => {
    if (!cloudClient) { setSession(null); return }
    const { data } = cloudClient.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])
  return session
}

function SignIn({ invite }: { invite?: string }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<'guest' | 'login' | 'signup'>('guest')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const auth = requireClient().auth
      if (mode === 'guest') {
        const { error } = await auth.signInAnonymously({ options: { data: { display_name: name.trim() } } })
        if (error) throw error
      } else if (mode === 'login') {
        const { error } = await auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      } else {
        const { data, error } = await auth.signUp({
          email: email.trim(), password,
          options: { emailRedirectTo: location.origin, data: { display_name: name.trim() } },
        })
        if (error) throw error
        if (!data.session) setMessage('Check your email for a confirmation link, then sign in here.')
      }
    } catch (error) { setMessage(errorText(error, 'Could not sign in. Try again.')) }
    finally { setBusy(false) }
  }
  return <div className="cloud-entry">
    <span className="cloud-symbol"><Users size={23} /></span>
    <h1>{invite ? 'Join a shared board' : 'Your cloud workspace'}</h1>
    <p>{mode === 'guest' ? 'Use a display name to join from this browser.' : 'Use an email and password to open your boards on other devices.'}</p>
    <form className="cloud-form" onSubmit={submit}>
      {mode !== 'login' && <label>Display name<input required maxLength={60} autoComplete="nickname" dir="auto" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" /></label>}
      {mode !== 'guest' && <>
        <label>Email<input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>Password<input required type="password" minLength={mode === 'signup' ? 8 : undefined} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} /></label>
      </>}
      <button className="accent-button" disabled={busy || (mode !== 'login' && !name.trim())}>
        {busy && <LoaderCircle className="cloud-spin" size={16} />}{mode === 'guest' ? 'Continue as guest' : mode === 'login' ? 'Sign in' : 'Create account'}<ArrowRight size={16} />
      </button>
      {message && <p className="cloud-feedback" role="status">{message}</p>}
    </form>
    <div className="cloud-auth-modes">
      {passkeys && <button disabled={busy} onClick={async () => {
        setBusy(true)
        setMessage('')
        try {
          const { error } = await requireClient().auth.signInWithPasskey()
          if (error) throw error
        } catch (error) { setMessage(errorText(error, 'Could not sign in with a passkey.')) }
        finally { setBusy(false) }
      }}>Sign in with passkey</button>}
      {mode !== 'guest' && <button onClick={() => { setMode('guest'); setMessage('') }}>Continue as guest</button>}
      {mode !== 'login' && <button onClick={() => { setMode('login'); setMessage('') }}>Sign in with email</button>}
      {mode === 'login' && <button onClick={() => { setMode('signup'); setMessage('') }}>Create account</button>}
    </div>
    {mode === 'guest' && <small>Guest access is tied to this browser profile.</small>}
  </div>
}

function CloudProfile({ session }: { session: Session }) {
  const [busy, setBusy] = useState(false)
  const [detail, setDetail] = useState('')
  const [hasPasskey, setPasskey] = useState(false)
  useEffect(() => {
    if (!passkeys) return
    let mounted = true
    void requireClient().auth.passkey.list().then(result => {
      if (mounted && result.data) setPasskey(result.data.length > 0)
    })
    return () => { mounted = false }
  }, [session.user.id])
  return <div className="cloud-profile">
    <span dir="auto">{displayName(session)}</span>
    {passkeys && <button className="secondary-button" disabled={busy} onClick={async () => {
      setBusy(true)
      setDetail('')
      try {
        const { error } = await requireClient().auth.registerPasskey()
        if (error) throw error
        setPasskey(true)
        setDetail('Passkey saved. Use it to sign in again.')
      } catch (error) { setDetail(errorText(error, 'Could not save a passkey.')) }
      finally { setBusy(false) }
    }}><KeyRound size={14} />Add passkey</button>}
    {(!session.user.is_anonymous || hasPasskey) && <button className="secondary-button" onClick={() => void requireClient().auth.signOut({ scope: 'local' })}>Sign out</button>}
    {detail && <p className="cloud-auth-notice" role="status">{detail}</p>}
  </div>
}

export function CloudHub({ session, board, invite, room, logo, onCreate, onImport, onRetry, publishing, children }: {
  session: Session | null | undefined; board?: string; invite?: string; room: RoomView; logo: ReactNode
  onCreate: (kind: FileKind) => Promise<void>; onImport: (file: DesignFile) => Promise<void>
  onRetry: () => void; publishing: boolean; children?: ReactNode
}) {
  const [boards, setBoards] = useState<CloudBoard[]>()
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [importError, setImportError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const uid = session?.user.id
  useEffect(() => {
    if (!uid || invite || board) return
    const abort = new AbortController()
    setFailure('')
    listBoards(uid, abort.signal).then(value => { if (!abort.signal.aborted) setBoards(value) })
      .catch(error => { if (!abort.signal.aborted) setFailure(errorText(error, 'Could not load your boards.')) })
    return () => abort.abort()
  }, [uid, invite, board, reload])
  useEffect(() => { setBoards(undefined); setFailure('') }, [uid, invite, board])

  async function join() {
    if (!invite || !session || busy) return
    setBusy(true)
    setFailure('')
    try {
      const id = await acceptInvite(invite, session)
      history.replaceState(null, '', '#/cloud')
      goTo('cloud/' + id)
    } catch (error) { setFailure(errorText(error, 'Could not join the board.')) }
    finally { setBusy(false) }
  }
  return <main className="cloud-home">
    <header className="cloud-home-bar">
      <button className="cloud-back" onClick={() => goTo('recents')}><span className="brand-mark">{logo}</span><ArrowLeft size={15} /><span>Local files</span></button>
      {session && <CloudProfile key={session.user.id} session={session} />}
    </header>
    {!cloudClient ? <div className="cloud-entry"><Cloud size={28} /><h1>Cloud setup required</h1><p>Configure the Supabase URL and publishable key to connect this build.</p></div> :
      session === undefined ? <div className="cloud-entry"><LoaderCircle className="cloud-spin" size={25} /><p>Connecting…</p></div> :
      !session ? <SignIn key={invite ?? board ?? 'cloud'} invite={invite} /> :
      invite ? <div className="cloud-entry"><span className="cloud-symbol"><Link size={22} /></span><h1>Board invitation</h1>
        <p>Join as <bdi>{displayName(session)}</bdi>.</p>
        <button className="accent-button" onClick={() => void join()} disabled={busy}>Accept invitation<ArrowRight size={16} /></button>
        {failure && <p className="cloud-feedback" role="alert">{failure}</p>}
      </div> : board ? <div className="cloud-entry">
        {room.status === 'opening' ? <LoaderCircle className="cloud-spin" size={26} /> : <Shield size={26} />}
        <h1>{room.status === 'denied' ? 'This board is private' : room.status === 'opening' ? 'Opening board…' : 'Could not open the board'}</h1>
        <p>{room.status === 'denied' ? 'Ask the owner for a Vectorjam invitation.' : room.detail}</p>
        <button className="secondary-button" onClick={() => goTo('cloud')}>Cloud boards</button>
        {room.status === 'error' || room.status === 'offline' ? <button className="secondary-button" onClick={onRetry}><RefreshCw size={15} />Retry</button> : null}
      </div> : <div className="cloud-library">
        <div className="cloud-library-head">
          <div><span className="cloud-symbol"><Cloud size={23} /></span><h1>Cloud boards</h1></div>
          <div className="cloud-actions">
            <button disabled={publishing} className="secondary-button" onClick={() => picker.current?.click()}><FileUp size={15} />Import board</button>
            <button disabled={publishing} className="secondary-button" onClick={() => void onCreate('design')}><Plus size={15} />Design</button>
            <button disabled={publishing} className="accent-button" onClick={() => void onCreate('jam')}><Plus size={16} />Jam board</button>
          </div>
        </div>
        <input ref={picker} type="file" className="hidden-input" aria-label="Import a board file" accept=".vectorjam,.vectorroom,.json" onChange={async event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          setImportError('')
          try { await onImport(parseDesign(await file.text())) }
          catch (error) { setImportError(errorText(error, 'Choose a Vectorjam board file.')) }
        }} />
        {importError && <p className="cloud-feedback" role="alert">{importError}</p>}
        {failure ? <div className="cloud-panel"><p role="alert">{failure}</p><button className="secondary-button" onClick={() => setReload(n => n + 1)}>Retry</button></div> :
          !boards ? <div className="cloud-panel"><LoaderCircle size={19} className="cloud-spin" /> Loading boards…</div> :
          boards.length ? <ul className="cloud-list">{boards.map(item => <li key={item.id}>
            <button onClick={() => goTo('cloud/' + item.id)} aria-label={'Open online ' + item.name}>
              <TypeIcon kind={item.kind} /><strong dir="auto">{item.name}</strong><span>{roleLabel[item.role]}</span>
              <time dateTime={item.updated_at}>{new Date(item.updated_at).toLocaleDateString()}</time><ArrowRight size={16} />
            </button></li>)}</ul> :
            <div className="cloud-panel cloud-empty"><Cloud size={26} /><h2>No online boards yet</h2>
              <p>Create a board above or open a local file and choose <strong>Copy to cloud</strong> from its menu.</p>
              <button className="secondary-button" onClick={() => goTo('recents')}><FileUp size={15} />Local files</button>
            </div>}
      </div>}
    {children}
  </main>
}

const choices = ['viewer', 'commenter', 'editor'] as const

export function ShareBoard({ id, name, role, members, refresh, close }: {
  id: string; name: string; role: Role; members: Member[]; refresh: () => void; close: () => void
}) {
  const [permission, setPermission] = useState<InviteRole>('editor')
  const [link, setLink] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const owner = role === 'owner'
  async function action(run: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try { await run() }
    catch (error) { setMessage(errorText(error, 'Could not update sharing.')) }
    finally { setBusy(false) }
  }
  return <Dialog title="Share board" close={close} className="cloud-dialog">
    <div className="cloud-dialog-body">
      <strong dir="auto">{name}</strong>
      {owner && <>
        <div className="cloud-invite">
          <label className="cloud-select">Invitation access<select aria-label="Invitation access" value={permission} onChange={e => { setPermission(e.target.value as InviteRole); setLink(''); setMessage('') }} disabled={busy}>
            {choices.map(value => <option key={value} value={value}>{roleLabel[value]}</option>)}
          </select></label>
          <button className="accent-button" disabled={busy} onClick={() => void action(async () => {
            setLink(await shareInvite(id, permission))
          })}><Link size={15} />Create invite link</button>
        </div>
        <small>Each link works once and expires in 7 days.</small>
        {link && <div className="cloud-link">
          <input readOnly aria-label="Invite link" value={link} onFocus={event => event.target.select()} />
          <button className="secondary-button" onClick={async () => {
            try { await navigator.clipboard.writeText(link); setMessage('Invitation copied') }
            catch { setMessage('Select and copy the link above.') }
          }}><Copy size={14} />Copy</button>
        </div>}
      </>}
      <h3>People with access</h3>
      <div className="cloud-members">
        {members.map(member => <div key={member.user_id} className="cloud-member">
          <span className="cloud-member-avatar" aria-hidden="true">{member.display_name.slice(0, 1).toUpperCase()}</span><bdi>{member.display_name}</bdi>
          {(owner && member.role !== 'owner') ? <>
            <select aria-label={'Access for ' + member.display_name} value={member.role} disabled={busy} onChange={e => {
              const value = e.target.value as InviteRole
              void action(async () => { await changeMember(id, member.user_id, value); refresh() })
            }}>{choices.map(value => <option key={value} value={value}>{roleLabel[value]}</option>)}</select>
            <button className="icon-button danger" title="Remove access" aria-label={'Remove ' + member.display_name} disabled={busy} onClick={() => void action(async () => {
              await changeMember(id, member.user_id, null); refresh()
            })}><Trash2 size={15} /></button>
          </> : <span className="cloud-role">{roleLabel[member.role]}</span>}
        </div>)}
      </div>
      {message && <p className="cloud-feedback" role="status">{message}</p>}
    </div>
    {owner && <footer className="dialog-footer"><button className="secondary-button" disabled={busy} onClick={() => void action(async () => {
      await revokeInvites(id); setLink(''); setMessage('Unused invitations canceled')
    })}>Cancel unused invitations</button></footer>}
  </Dialog>
}

export function BoardComments({ id, page, role, members, close }: {
  id: string; page: string; role: Role; members: Member[]; close: () => void
}) {
  const [list, setList] = useState<CloudComment[]>()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const client = requireClient()
    const lifecycle = new AbortController()
    const update = () => readComments(id, page, lifecycle.signal)
      .then(data => { if (!lifecycle.signal.aborted) { setList(data); setError('') } })
      .catch(error => { if (!lifecycle.signal.aborted) setError(errorText(error, 'Could not load comments.')) })
    void update()
    const interval = window.setInterval(() => void update(), 6000)
    const channel = client.channel('comments:' + id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'vj_comments', filter: 'board_id=eq.' + id }, () => void update()).subscribe()
    return () => { lifecycle.abort(); window.clearInterval(interval); void client.removeChannel(channel) }
  }, [id, page, refresh])
  return <Dialog title="Page comments" close={close} className="cloud-dialog">
    <div className="cloud-dialog-body">
      <div className="cloud-thread">
        {list?.map(item => <article key={item.id}><bdi>{members.find(member => member.user_id === item.author_id)?.display_name ?? 'Former member'}</bdi>
          <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time><p dir="auto">{item.body}</p></article>)}
        {!list?.length && !error && <p>{list ? 'No comments on this page.' : 'Loading comments…'}</p>}
      </div>
      {canComment(role) && <form className="cloud-form" onSubmit={async event => {
        event.preventDefault()
        if (busy || !value.trim()) return
        setBusy(true); setError('')
        try { await comment(id, page, value.trim()); setValue(''); setRefresh(n => n + 1) }
        catch (error) { setError(errorText(error, 'Could not post comment.')) }
        finally { setBusy(false) }
      }}>
        <label>Comment<textarea rows={3} maxLength={2000} dir="auto" value={value} onChange={e => setValue(e.target.value)} placeholder="Write a comment…" /></label>
        <button className="accent-button" disabled={busy || !value.trim()}><MessageSquare size={15} />Post comment</button>
      </form>}
      {error && <p className="cloud-feedback" role="alert">{error}</p>}
    </div>
  </Dialog>
}
