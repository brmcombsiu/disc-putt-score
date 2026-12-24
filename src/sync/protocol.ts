import type { LogEvent } from '../engine'
import type { ConnectionState, RoomInfo, SyncAdapter, SyncConnection } from './adapter'

type VV = Record<string, number>
type Message = { t: 'hello'; vv: VV; pub: string; name: string; role: 'scorer' | 'viewer' } | { t: 'events'; events: unknown[] } | { t: 'ack'; vv: VV }

/** What the sync layer needs from local storage. */
export interface Replica {
  events(): readonly LogEvent[]
  /** Version vector of what is safely on disk. Sending it doubles as a receipt. */
  vector(): VV
  pub(): string
  identity(): { name: string; role: 'scorer' | 'viewer' }
  /** Called with the other side's public key. False if it doesn't match the room. */
  acceptPub(pub: string): boolean
  /** Verifies, stores, and returns only the entries that were new and valid. */
  receive(events: unknown[]): Promise<LogEvent[]>
  /** Another device holds everything up to these sequence numbers. */
  delivered(vv: VV): void
}

export interface PeerInfo { id: string; name: string; role: 'scorer' | 'viewer' }
export interface SyncStatus { state: ConnectionState; peers: PeerInfo[]; detail?: string }

const CHUNK = 200
const HEARTBEAT_MS = 15_000

const isVV = (x: unknown): x is VV => typeof x === 'object' && x !== null && Object.values(x).every((n) => Number.isInteger(n) && n >= 0)

/**
 * Anti-entropy over any adapter. Peers swap version vectors, then send exactly what the other
 * lacks. New entries are pushed at once and passed on, so partly connected rooms still converge.
 */
export class SyncSession {
  private conn: SyncConnection | null = null
  private peers = new Map<string, PeerInfo | null>()
  private queue: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setInterval> | undefined
  private closed = false
  status: SyncStatus = { state: 'connecting', peers: [] }

  constructor(private adapter: SyncAdapter, private replica: Replica, private onStatus: () => void) {}

  async start(info: RoomInfo): Promise<void> {
    try {
      const conn = await this.adapter.connect(info, {
        onPeer: (id) => {
          this.peers.set(id, null)
          this.hello(id)
        },
        onPeerLeft: (id) => {
          this.peers.delete(id)
          this.refresh()
        },
        onMessage: (id, data) => {
          // One at a time, so entries are stored before the next vector is computed.
          this.queue = this.queue.then(() => this.handle(id, data)).catch((e) => console.warn('sync', e))
        },
        onState: (state, detail) => {
          this.status = { ...this.status, state, ...(detail !== undefined ? { detail } : {}) }
          this.onStatus()
        },
      })
      if (this.closed) return conn.close()
      this.conn = conn
      for (const id of this.peers.keys()) this.hello(id)
      this.timer = setInterval(() => this.hello(), HEARTBEAT_MS)
    } catch (e) {
      this.status = { state: 'error', peers: [], detail: e instanceof Error ? e.message : String(e) }
      this.onStatus()
    }
  }

  /** Send entries just written here. */
  push(events: LogEvent[], except?: string): void {
    for (const id of this.peers.keys()) if (id !== except) this.send({ t: 'events', events }, id)
  }

  hello(to?: string): void {
    if (this.peers.size) this.send({ t: 'hello', vv: this.replica.vector(), pub: this.replica.pub(), ...this.replica.identity() }, to)
  }

  stop(): void {
    this.closed = true
    clearInterval(this.timer)
    this.conn?.close()
    this.conn = null
    this.peers.clear()
  }

  private send(m: Message, to?: string): void {
    this.conn?.send(m, to)
  }

  private refresh(): void {
    this.status = { ...this.status, peers: [...this.peers.values()].filter((p) => p !== null) }
    this.onStatus()
  }

  private async handle(from: string, data: unknown): Promise<void> {
    if (this.closed || typeof data !== 'object' || data === null) return
    const m = data as Partial<Message> & { t?: unknown }
    if (m.t === 'hello') {
      const h = m as Partial<Extract<Message, { t: 'hello' }>>
      if (!isVV(h.vv) || typeof h.pub !== 'string') return
      const knewKey = !!this.replica.pub()
      if (h.pub && !this.replica.acceptPub(h.pub)) return
      // Pass the room's key on at once to anyone still waiting for it.
      if (!knewKey && this.replica.pub()) this.hello()
      const first = !this.peers.get(from)
      this.peers.set(from, { id: from, name: String(h.name ?? '').slice(0, 40) || 'Someone', role: h.role === 'scorer' ? 'scorer' : 'viewer' })
      if (first) this.refresh()
      const theirs = h.vv
      if (this.adapter.remote) this.replica.delivered(theirs)
      const missing = this.replica.events().filter((e) => e.seq > (theirs[e.writer] ?? 0))
      for (let i = 0; i < missing.length; i += CHUNK) this.send({ t: 'events', events: missing.slice(i, i + CHUNK) }, from)
      const mine = this.replica.vector()
      if (Object.entries(theirs).some(([w, n]) => n > (mine[w] ?? 0))) this.hello(from)
    } else if (m.t === 'events') {
      const list = (m as { events?: unknown }).events
      if (!Array.isArray(list) || list.length > CHUNK * 5) return
      const fresh = await this.replica.receive(list)
      if (this.closed) return
      if (fresh.length) this.push(fresh, from)
      this.send({ t: 'ack', vv: this.replica.vector() }, from)
    } else if (m.t === 'ack') {
      const vv = (m as { vv?: unknown }).vv
      if (isVV(vv) && this.adapter.remote) this.replica.delivered(vv)
    }
  }
}
