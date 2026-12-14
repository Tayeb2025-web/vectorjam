import * as Y from 'yjs'
import type { RealtimeChannel, Session } from '@supabase/supabase-js'
import type { DesignFile, Point } from '../model'
import { canEdit, displayName, errorText, requireClient, type Member, type Role } from './api'
import { applyDocument, fromBase64, localEdit, readDocument, remoteEdit, restoreEdit, toBase64 } from './document'
import { clearUpdates, readPending } from './outbox'
import { outline } from './workspace'

export type Peer = { peer: string; user: string; name: string; color: string }
export type RemoteCursor = Peer & Point & { page: string; seen: number }
export type RoomView = {
  file?: DesignFile
  role?: Role
  members: Member[]
  peers: Peer[]
  cursors: RemoteCursor[]
  status: 'opening' | 'saved' | 'saving' | 'offline' | 'error' | 'denied'
  detail?: string
  pending: number
}
export const emptyRoom: RoomView = { status: 'opening', members: [], peers: [], cursors: [], pending: 0 }

function peerColor(value: string) {
  const hue = [...value.slice(0, 10)].reduce((sum, char) => (sum * 19 + char.charCodeAt(0)) % 360, 0)
  return 'hsl(' + hue + ' 67% 43%)'
}

export class BoardRoom {
  private doc = new Y.Doc()
  private undoManager = new Y.UndoManager(
    [this.doc.getMap('file'), this.doc.getMap('pages'), this.doc.getMap('layers')],
    { trackedOrigins: new Set([localEdit]), captureTimeout: 0 },
  )
  private controller = new AbortController()
  private channel?: RealtimeChannel
  private snapshot: RoomView = emptyRoom
  private pending = new Set<string>()
  private recovered = new Set<string>()
  private checkpoint: string | null = crypto.randomUUID()
  private waiting = new Set<(saved: boolean) => void>()
  private revision = -1
  private updated = 0
  private disconnected = false
  private changed = false
  private initial = true
  private running = false
  private pull = false
  private timer?: number
  private poll?: number
  private idle?: number
  private frame?: number
  private connected = false
  private sentAt = 0
  private peer = crypto.randomUUID()
  private client = requireClient()
  private key: string

  constructor(private id: string, private session: Session, private visibleEdit: () => boolean, private emit: (view: RoomView) => void) {
    this.key = session.user.id + '/' + id
    this.doc.on('update', this.changedDoc)
    window.addEventListener('online', this.reconnect)
    window.addEventListener('offline', this.disconnection)
    window.addEventListener('beforeunload', this.protectPending)
    this.poll = window.setInterval(() => this.request(true), 5000)
    this.request(true, 0)
  }

  private update(patch: Partial<RoomView>) {
    if (this.disconnected) return
    this.snapshot = { ...this.snapshot, ...patch, pending: this.pending.size }
    this.emit(this.snapshot)
    const status = this.snapshot.status
    if (status === 'saved' || status === 'offline' || status === 'error' || status === 'denied') {
      this.waiting.forEach(resolve => resolve(status === 'saved' || status === 'denied'))
      this.waiting.clear()
    }
  }

  private changedDoc = (_update: Uint8Array, origin: unknown) => {
    if (this.disconnected) return
    this.changed = true
    if (origin === remoteEdit || origin === restoreEdit) return
    this.pending.add(crypto.randomUUID())
    this.update({ status: 'saving' })
    this.request(false)
  }

  private protectPending = (event: BeforeUnloadEvent) => {
    if (this.pending.size || this.visibleEdit()) {
      event.preventDefault()
      event.returnValue = ''
    }
  }

  private disconnection = () => this.update({ status: 'offline', detail: 'Reconnect and keep this tab open until your changes sync.' })
  private reconnect = () => this.request(true, 0)

  private paint = () => {
    if (!this.changed || this.disconnected || !this.snapshot.role) return
    window.clearTimeout(this.idle)
    if (this.visibleEdit()) {
      this.idle = window.setTimeout(this.paint, 120)
      return
    }
    this.changed = false
    this.update({ file: readDocument(this.doc, this.id, this.updated || Date.now()) })
  }

  request(refresh = true, delay = 320) {
    if (this.disconnected) return
    this.pull ||= refresh
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.run(), delay)
  }

  flush() {
    if (!this.pending.size || this.snapshot.status === 'denied') return Promise.resolve(true)
    if (!navigator.onLine || this.disconnected) return Promise.resolve(false)
    this.request(false, 0)
    return new Promise<boolean>(resolve => this.waiting.add(resolve))
  }

  private async fetchBoard() {
    const signal = this.controller.signal
    const result = await this.client.from('vj_boards').select('revision,updated_at,vj_members(user_id,role,display_name)')
      .eq('id', this.id).abortSignal(signal).maybeSingle()
    if (result.error) throw result.error
    const catalog = result.data
    const members = (catalog?.vj_members ?? []) as Member[]
    const role = members.find(member => member.user_id === this.session.user.id)?.role
    if (!role || !catalog) {
      this.connected = false
      if (this.channel) void this.client.removeChannel(this.channel)
      this.channel = undefined
      this.update({ status: 'denied', role: undefined, file: undefined, peers: [], cursors: [], members: [], detail: undefined })
      return false
    }
    const changed = this.snapshot.role !== role
    this.update({ role, members })
    this.refreshPeers()
    if (this.revision < catalog.revision || this.initial || (changed && !canEdit(role))) {
      const state = await this.client.from('vj_states').select('state,revision').eq('board_id', this.id).abortSignal(signal).single()
      if (state.error) throw state.error
      if (this.disconnected) return false
      if (!canEdit(role) && this.pending.size) {
        // Replace unapproved changes with the latest shared state when edit access is revoked.
        this.undoManager.destroy()
        this.doc.destroy()
        this.doc = new Y.Doc()
        this.doc.on('update', this.changedDoc)
        this.undoManager = new Y.UndoManager(
          [this.doc.getMap('file'), this.doc.getMap('pages'), this.doc.getMap('layers')],
          { trackedOrigins: new Set([localEdit]), captureTimeout: 0 },
        )
        this.pending.clear()
        this.initial = true
      }
      Y.applyUpdate(this.doc, fromBase64(state.data.state), remoteEdit)
      this.revision = state.data.revision
      this.updated = Date.parse(catalog.updated_at)
      this.changed = true
      if (this.initial && canEdit(role)) {
        const recovery = await readPending(this.key).catch(() => [])
        if (this.disconnected) return false
        for (const entry of recovery) {
          Y.applyUpdate(this.doc, entry.update, restoreEdit)
          this.pending.add(entry.id)
          this.recovered.add(entry.id)
        }
      }
      this.initial = false
    }
    this.paint()
    if (!this.channel) this.joinRoom()
    return true
  }

  private async run() {
    if (this.running || this.disconnected) return
    if (!navigator.onLine) { this.disconnection(); return }
    this.running = true
    const read = this.pull || this.initial
    this.pull = false
    try {
      if (read && !await this.fetchBoard()) return
      if (this.disconnected) return
      if (canEdit(this.snapshot.role) && this.pending.size) {
        this.update({ status: 'saving' })
        const sent = [...this.pending]
        const state = toBase64(Y.encodeStateAsUpdate(this.doc))
        if (state.length > 25000000) throw Error('This board is too large to sync. Download a copy or remove some large images.')
        const file = readDocument(this.doc, this.id, this.updated)
        const result = await this.client.rpc('vj_save_board', {
          p_board: this.id, p_revision: this.revision, p_name: file.name.trim() || 'Untitled', p_state: state,
          p_outline: outline(file), p_checkpoint: this.checkpoint,
        }).abortSignal(this.controller.signal)
        if (result.error) throw result.error
        if (result.data === -1) { this.pull = true; return }
        this.revision = Number(result.data)
        this.checkpoint = null
        sent.forEach(id => this.pending.delete(id))
        const recovered = sent.filter(id => this.recovered.delete(id))
        void clearUpdates(recovered).catch(() => {})
        if (this.connected) void this.channel?.send({
          type: 'broadcast', event: 'saved', payload: { revision: this.revision },
        })
      }
      this.update({ status: this.pending.size ? 'saving' : 'saved', detail: undefined })
    } catch (error) {
      const code = (error as { code?: string }).code
      this.update({ status: navigator.onLine ? 'error' : 'offline', detail: errorText(error, 'Could not connect to the board.') })
      if (code === '42501' || code === 'PGRST116') this.pull = true
    } finally {
      this.running = false
      if (this.pull || this.snapshot.status === 'saving') this.request(this.pull, 260)
    }
  }

  private refreshPeers = () => {
    if (!this.channel || !this.connected) return
    const peers = Object.values(this.channel.presenceState<{ peer: string; user: string }>()).flat().flatMap(person => {
      const member = this.snapshot.members.find(item => item.user_id === person.user)
      if (!member || person.peer === this.peer || typeof person.peer !== 'string') return []
      return [{ peer: person.peer, user: person.user, name: member.display_name, color: peerColor(person.user) }]
    })
    this.update({ peers, cursors: this.snapshot.cursors.filter(cursor =>
      Date.now() - cursor.seen < 15000 && peers.some(peer => peer.peer === cursor.peer)) })
  }

  private joinRoom() {
    const channel = this.client.channel('vj:' + this.id, {
      config: { private: true, presence: { key: this.peer, enabled: true }, broadcast: { self: false } },
    })
    this.channel = channel
    channel
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'vj_boards', filter: 'id=eq.' + this.id }, change => {
        if (Number(change.new.revision) > this.revision) this.request(true, 25)
      })
      .on('presence', { event: 'sync' }, this.refreshPeers)
      .on('broadcast', { event: 'saved' }, ({ payload }) => {
        if (typeof payload.revision === 'number' && payload.revision > this.revision) this.request(true, 25)
      })
      .on('broadcast', { event: 'cursor' }, ({ payload }) => {
        const person = this.snapshot.peers.find(peer => peer.peer === payload.peer)
        if (!person || typeof payload.page !== 'string') return
        const cursors = this.snapshot.cursors.filter(cursor => cursor.peer !== person.peer && Date.now() - cursor.seen < 10000)
        if (typeof payload.x === 'number' && typeof payload.y === 'number' && Number.isFinite(payload.x) && Number.isFinite(payload.y)) {
          cursors.push({ ...person, x: payload.x, y: payload.y, page: payload.page, seen: Date.now() })
        }
        this.update({ cursors })
      })
      .subscribe(status => {
        this.connected = status === 'SUBSCRIBED'
        if (!this.connected) { this.update({ cursors: [], peers: [] }); return }
        void channel.track({ user: this.session.user.id, peer: this.peer, name: displayName(this.session) })
        this.request(true, 0)
      })
  }

  cursor(page: string, point: Point | null) {
    if (!this.connected || (point && performance.now() - this.sentAt < 100)) return
    this.sentAt = performance.now()
    void this.channel?.send({ type: 'broadcast', event: 'cursor', payload: { page, peer: this.peer, ...point } })
  }

  change(before: DesignFile, after: DesignFile) {
    if (!canEdit(this.snapshot.role) || this.disconnected) return
    applyDocument(this.doc, before, after)
    window.cancelAnimationFrame(this.frame ?? 0)
    this.frame = window.requestAnimationFrame(this.paint)
  }

  undo(redo: boolean) {
    if (!canEdit(this.snapshot.role)) return
    if (redo) this.undoManager.redo()
    else this.undoManager.undo()
    this.paint()
  }

  close() {
    this.disconnected = true
    this.waiting.forEach(resolve => resolve(false))
    this.waiting.clear()
    this.controller.abort()
    window.clearInterval(this.poll)
    window.clearTimeout(this.timer)
    window.clearTimeout(this.idle)
    window.cancelAnimationFrame(this.frame ?? 0)
    window.removeEventListener('online', this.reconnect)
    window.removeEventListener('offline', this.disconnection)
    window.removeEventListener('beforeunload', this.protectPending)
    if (this.channel) void this.client.removeChannel(this.channel)
    this.undoManager.destroy()
    this.doc.destroy()
  }
}
