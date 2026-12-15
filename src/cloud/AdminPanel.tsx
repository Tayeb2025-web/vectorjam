import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, MessageSquare, RefreshCw, Search, ShieldCheck, Users, X } from 'lucide-react'
import { TypeIcon } from '../FilePreview'
import { requireClient } from './api'
import './admin.css'

type Access = 'checking' | 'granted' | 'denied' | 'error'
type Account = {
  name: string | null
  email: string | null
  joined: string
  lastLogin: string | null
  files: number
  verified: boolean
  admin: boolean
}
type Overview = {
  users: number
  jam: number
  design: number
  comments: number
  matched: number
  pageSize: number
  accounts: Account[]
}

// The dashboard is remounted on account changes. This lookup controls navigation
// only. The database checks the caller again on every directory request.
export function useAdminAccess(inAdmin: boolean) {
  const [access, setAccess] = useState<Access>('checking')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    async function check() {
      const { data, error } = await requireClient().rpc('vj_is_admin').abortSignal(request.signal)
      if (!request.signal.aborted) setAccess(error ? 'error' : data === true ? 'granted' : 'denied')
    }
    void check()
    return () => request.abort()
  }, [attempt])
  useEffect(() => {
    if (inAdmin && access === 'denied') location.replace('#/recents')
  }, [inAdmin, access])
  return { access, setAccess, retry: () => { setAccess('checking'); setAttempt(value => value + 1) } }
}

const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' })
function DateCell({ value }: { value: string | null }) {
  if (!value) return <>Never</>
  const date = new Date(value)
  return <time dateTime={value} title={date.toLocaleString()}>{dateFormat.format(date)}</time>
}

export function AdminPanel({ access, retry, setAccess }: ReturnType<typeof useAdminAccess>) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [overview, setOverview] = useState<Overview>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const onVisible = () => { if (!document.hidden) setRefresh(n => n + 1) }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  useEffect(() => {
    if (access !== 'granted') return
    const request = new AbortController()
    setLoading(true)
    setFailed(false)
    async function load() {
      const { data, error, status } = await requireClient().rpc('vj_admin_overview', {
        p_search: search.trim(), p_page: page,
      }).abortSignal(request.signal)
      if (request.signal.aborted) return
      if (error || !data) {
        setOverview(undefined)
        if (status === 401 || status === 403 || error?.code === '42501') setAccess('denied')
        else setFailed(true)
      } else if (page && !data.accounts.length) {
        setPage(0)
        return
      } else setOverview(data)
      setLoading(false)
    }
    const timer = window.setTimeout(load, search ? 250 : 0)
    return () => { clearTimeout(timer); request.abort() }
  }, [access, setAccess, page, search, refresh])

  if (access === 'error' || failed) return <div className="lib-empty" role="alert">
    <p>Could not load the admin panel.</p>
    <button className="secondary-button" onClick={retry}>Try again</button>
  </div>
  if (access !== 'granted' || !overview) return <div className="lib-empty" role="status">Checking access…</div>
  const offset = overview.pageSize * page
  const end = offset + overview.accounts.length
  function filter(value: string) { setSearch(value); setPage(0) }

  return <div className="admin-panel">
    <div className="admin-heading">
      <h2>Overview</h2>
      <button className="lib-order" disabled={loading} onClick={() => setRefresh(n => n + 1)}>
        <RefreshCw size={14} />Refresh
      </button>
    </div>
    <dl className="admin-stats">
      <div><dt><Users size={16} />Users</dt><dd>{overview.users.toLocaleString()}</dd></div>
      <div><dt><TypeIcon kind="jam" />Jam boards</dt><dd>{overview.jam.toLocaleString()}</dd></div>
      <div><dt><TypeIcon kind="design" />Design files</dt><dd>{overview.design.toLocaleString()}</dd></div>
      <div><dt><MessageSquare size={16} />Comments</dt><dd>{overview.comments.toLocaleString()}</dd></div>
    </dl>
    <div className="admin-heading">
      <h2 id="admin-users">Users</h2>
      <div className="lib-search">
        <Search size={15} />
        <input type="text" dir="auto" autoComplete="off" aria-label="Search users by name or email"
          placeholder="Search by name or email" maxLength={120} value={search}
          onChange={event => filter(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape') filter('') }} />
        {search && <button aria-label="Clear user search" onClick={() => filter('')}><X size={14} /></button>}
      </div>
    </div>
    <div className="admin-list" aria-busy={loading}>
      <table aria-labelledby="admin-users">
        <thead><tr><th>Account</th><th>Email status</th><th>Files owned</th><th>Joined</th><th>Last sign-in</th></tr></thead>
        <tbody>{overview.accounts.map((account, index) => <tr key={offset + index}>
          <th scope="row">
            <div className="admin-name">
              <bdi>{account.name?.trim() || account.email || 'Unnamed user'}</bdi>
              {account.admin && <span><ShieldCheck size={13} />Admin</span>}
            </div>
            {account.name?.trim() && <span className="admin-email">{account.email}</span>}
          </th>
          <td data-label="Email status"><span className="admin-status" data-verified={account.verified}>
            {account.verified ? 'Verified' : 'Unverified'}
          </span></td>
          <td data-label="Files owned">{account.files}</td>
          <td data-label="Joined"><DateCell value={account.joined} /></td>
          <td data-label="Last sign-in"><DateCell value={account.lastLogin} /></td>
        </tr>)}</tbody>
      </table>
      {!overview.matched && <p className="admin-empty">No matching users</p>}
      <footer>
        <span role="status">{loading ? 'Updating…' : !overview.matched ? '0 users' : (offset + 1) + '–' + end + ' of ' + overview.matched}</span>
        <button className="lib-tool" aria-label="Previous users" disabled={loading || !page} onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
        <button className="lib-tool" aria-label="Next users" disabled={loading || end >= overview.matched} onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button>
      </footer>
    </div>
  </div>
}
