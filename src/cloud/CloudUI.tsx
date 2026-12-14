import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { ArrowLeft, ArrowRight, Cloud, Copy, Github, KeyRound, Link, LoaderCircle, MessageSquare, RefreshCw, Shield, Trash2, Users } from 'lucide-react'
import { Dialog } from '../Dialogs'
import { goTo } from '../library'
import {
  acceptInvite, canComment, changeMember, cloudClient, comment, displayName, errorText, githubEnabled, readComments,
  passkeys, previousGuestSession, requireClient, revokeInvites, roleLabel, shareInvite, type CloudComment, type InviteRole, type Member, type Role,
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

export function AccountForm({ invite, guest = false }: { invite?: string; guest?: boolean }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [github, setGithub] = useState(false)
  const [hasPreviousGuest] = useState(() => !guest && Boolean(previousGuestSession()))
  useEffect(() => { void githubEnabled().then(setGithub) }, [])

  async function action(run: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try { await run() }
    catch (error) { setMessage(errorText(error, 'Could not sign in. Try again.')) }
    finally { setBusy(false) }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void action(async () => {
      const auth = requireClient().auth
      if (guest) {
        const { error } = await auth.updateUser({ email: email.trim() }, { emailRedirectTo: location.origin })
        if (error) throw error
        setMessage('Confirm your email from this browser to keep your guest boards.')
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
    })
  }
  return <div className="cloud-entry">
    <span className="cloud-symbol"><Users size={23} /></span>
    <h1>{guest ? 'Secure your guest account' : invite ? 'Join a shared board' : 'Sign in to Vectorjam'}</h1>
    <p>{guest ? 'Link a sign-in method to keep access to your boards on other devices.' : 'Open your files and folders from any device.'}</p>
    {github && <button className="accent-button cloud-oauth" disabled={busy} onClick={() => void action(async () => {
      const auth = requireClient().auth
      const options = { redirectTo: location.origin }
      const result = guest ? await auth.linkIdentity({ provider: 'github', options }) : await auth.signInWithOAuth({ provider: 'github', options })
      if (result.error) throw result.error
    })}><Github size={17} />{guest ? 'Link GitHub' : 'Continue with GitHub'}</button>}
    <form className="cloud-form" onSubmit={submit}>
      {!guest && mode === 'signup' && <label>Display name<input required maxLength={60} autoComplete="nickname" dir="auto" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" /></label>}
      <label>Email<input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
      {!guest && <label>Password<input required type="password" minLength={mode === 'signup' ? 8 : undefined} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} /></label>}
      <button className="secondary-button" disabled={busy || (!guest && mode === 'signup' && !name.trim())}>
        {busy && <LoaderCircle className="cloud-spin" size={16} />}{guest ? 'Link email' : mode === 'login' ? 'Sign in' : 'Create account'}<ArrowRight size={16} />
      </button>
      {message && <p className="cloud-feedback" role="status">{message}</p>}
    </form>
    {!guest && <div className="cloud-auth-modes">
      {passkeys && <button disabled={busy} onClick={() => void action(async () => {
        const { error } = await requireClient().auth.signInWithPasskey()
        if (error) throw error
      })}>Sign in with passkey</button>}
      {hasPreviousGuest && <button disabled={busy} onClick={() => void action(async () => {
        const previous = previousGuestSession()
        if (!previous) throw Error('The previous guest session is unavailable.')
        const { error } = await requireClient().auth.setSession(previous)
        if (error) throw error
        goTo('account')
      })}>Recover previous guest boards</button>}
      <button disabled={busy} onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setMessage('') }}>
        {mode === 'login' ? 'Create an account' : 'Sign in with email'}
      </button>
    </div>}
    {guest && <button className="secondary-button" onClick={() => goTo('recents')}>Back to files</button>}
  </div>
}

export function CloudProfile({ session }: { session: Session }) {
  const [busy, setBusy] = useState(false)
  const [detail, setDetail] = useState('')
  return <div className="cloud-profile">
    <span dir="auto">{displayName(session)}</span>
    {session.user.is_anonymous && <button className="secondary-button" onClick={() => goTo('account')}><KeyRound size={14} />Secure account</button>}
    {passkeys && !session.user.is_anonymous && <button className="secondary-button" disabled={busy} onClick={async () => {
      setBusy(true)
      setDetail('')
      try {
        const { error } = await requireClient().auth.registerPasskey()
        if (error) throw error
        setDetail('Passkey saved. Use it to sign in again.')
      } catch (error) { setDetail(errorText(error, 'Could not save a passkey.')) }
      finally { setBusy(false) }
    }}><KeyRound size={14} />Add passkey</button>}
    {!session.user.is_anonymous && <button className="secondary-button" onClick={() => void requireClient().auth.signOut({ scope: 'local' })}>Sign out</button>}
    {detail && <p className="cloud-auth-notice" role="status">{detail}</p>}
  </div>
}

export function CloudGate({ session, board, invite, profile, room, logo, failure, onRetry, children }: {
  session: Session | null | undefined; board?: string; invite?: string; profile?: boolean; room: RoomView; logo: ReactNode
  failure?: string; onRetry: () => void; children?: ReactNode
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function join() {
    if (!invite || !session || busy) return
    setBusy(true)
    setError('')
    try {
      const id = await acceptInvite(invite, session)
      location.replace('#/file/' + id)
    } catch (error) { setError(errorText(error, 'Could not join the board.')) }
    finally { setBusy(false) }
  }
  return <main className="cloud-home">
    <header className="cloud-home-bar">
      <button className="cloud-back" onClick={() => goTo('recents')}><span className="brand-mark">{logo}</span>{session ? <><ArrowLeft size={15} />Files</> : 'Vectorjam'}</button>
      {session && <CloudProfile key={session.user.id} session={session} />}
    </header>
    {!cloudClient ? <div className="cloud-entry"><Cloud size={28} /><h1>Cloud setup required</h1><p>Open the online version or configure the Supabase connection.</p><a className="accent-button" href="https://vectorjam.vercel.app/">Open Vectorjam online</a></div> :
      session === undefined ? <div className="cloud-entry"><LoaderCircle className="cloud-spin" size={25} /><p>Connecting…</p></div> :
      !session || (session.user.is_anonymous && (profile || invite)) ? <AccountForm key={invite ?? board ?? 'account'} invite={invite} guest={session?.user.is_anonymous} /> :
      invite ? <div className="cloud-entry"><span className="cloud-symbol"><Link size={22} /></span><h1>Board invitation</h1>
        <p>Join as <bdi>{displayName(session)}</bdi>.</p>
        <button className="accent-button" onClick={() => void join()} disabled={busy}>Accept invitation<ArrowRight size={16} /></button>
        {error && <p className="cloud-feedback" role="alert">{error}</p>}
      </div> : board ? <div className="cloud-entry">
        {room.status === 'opening' ? <LoaderCircle className="cloud-spin" size={26} /> : <Shield size={26} />}
        <h1>{room.status === 'denied' ? 'This board is private or unavailable' : room.status === 'opening' ? 'Opening board…' : 'Could not open the board'}</h1>
        <p>{room.status === 'denied' ? 'Check the link or ask the owner for a Vectorjam invitation.' : room.detail}</p>
        <button className="secondary-button" onClick={() => goTo('recents')}>Back to files</button>
        {room.status === 'error' || room.status === 'offline' ? <button className="secondary-button" onClick={onRetry}><RefreshCw size={15} />Retry</button> : null}
      </div> : <div className="cloud-entry">
        {failure ? <><Cloud size={25} /><h1>Could not load your files</h1><p role="alert">{failure}</p><button className="secondary-button" onClick={onRetry}><RefreshCw size={15} />Retry</button></> :
          <><LoaderCircle className="cloud-spin" size={25} /><h1>Opening your workspace…</h1></>}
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
