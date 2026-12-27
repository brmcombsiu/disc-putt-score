import type { LogEvent } from '../engine'
import { readAsk, type Ask } from './ask'
import type { ConnectionState, RoomInfo, SyncAdapter, SyncConnection } from './adapter'

type VV = Record<string, number>
type Message = { t: 'hello'; vv: VV; pub: string; name: string; role: 'scorer' | 'viewer'; ask?: Ask } | { t: 'events'; events: unknown[] } | { t: 'ack'; vv: VV }

/** What the sync layer needs from local storage. */
export interface Replica {
  events(): readonly LogEvent[]
  /** Version vector of what is safely on disk. Sending it doubles as a receipt. */
  vector(): VV
  pub(): string
  identity(): { name: string; role: 'scorer' | 'viewer'; ask?: Ask }
  /** Called with the other side's public key. False if it doesn't match the room. */
  acceptPub(pub: string): boolean
  /** Verifies, stores, and returns only the entries that were new and valid. */
  receive(events: unknown[]): Promise<LogEvent[]>
  /** Another device holds everything up to these sequence numbers. */
  delivered(vv: VV, cloud?: boolean): void
  /** Something here hasn't been confirmed by the other side. */
  waiting?(): boolean
}

export interface PeerInfo { id: string; name: string; role: 'scorer' | 'viewer'; ask?: Ask }
export interface SyncStatus {
  state: ConnectionState
  /** Other people's devices. The server itself isn't listed. */
  peers: PeerInfo[]
  detail?: string
  /** People watching through the server. */
  watching?: number
  /** People asking to play. */
  asks?: Ask[]
  /** The server has sent everything it holds. */
  synced?: boolean
}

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
  /** The server is always awake and in order, so it needs no heartbeats, receipts or relaying. */
  private get cloud() { return this.adapter.kind === 'cloud' }
  /** What the server is known to hold: what it told us, plus everything it sent. */
  private held: VV = {}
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
          if (this.cloud) this.status = { ...this.status, peers: [], watching: 0, synced: false }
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
      this.timer = setInterval(() => { if (!this.cloud || this.replica.waiting?.()) this.hello() }, HEARTBEAT_MS)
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
    if (!this.cloud) {
      const peers = [...this.peers.values()].filter((p) => p !== null)
      this.status = { ...this.status, peers, asks: peers.flatMap((p) => p.ask ?? []) }
    }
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
      if (!knewKey && this.replica.pub() && !this.cloud) this.hello()
      const before = this.peers.get(from)
      const ask = readAsk(h.ask)
      this.peers.set(from, { id: from, name: String(h.name ?? '').slice(0, 40) || 'Someone', role: h.role === 'scorer' ? 'scorer' : 'viewer', ...(ask ? { ask } : {}) })
      if (!before || before.ask?.id !== ask?.id || before.ask?.name !== ask?.name || before.ask?.pub !== ask?.pub) this.refresh()
      const theirs = h.vv
      this.held = { ...theirs }
      if (this.adapter.remote) this.replica.delivered(theirs, this.cloud)
      const missing = this.replica.events().filter((e) => e.seq > (theirs[e.writer] ?? 0))
      for (let i = 0; i < missing.length; i += CHUNK) this.send({ t: 'events', events: missing.slice(i, i + CHUNK) }, from)
      if (this.cloud) return
      const mine = this.replica.vector()
      if (Object.entries(theirs).some(([w, n]) => n > (mine[w] ?? 0))) this.hello(from)
    } else if (m.t === 'events') {
      const list = (m as { events?: unknown }).events
      if (!Array.isArray(list) || list.length > CHUNK * 5) return
      const fresh = await this.replica.receive(list)
      if (this.closed) return
      if (this.cloud) {
        for (const e of fresh) this.held[e.writer] = Math.max(this.held[e.writer] ?? 0, e.seq)
        return this.replica.delivered(this.held, true)
      }
      if (fresh.length) this.push(fresh, from)
      this.send({ t: 'ack', vv: this.replica.vector() }, from)
    } else if (m.t === 'ack') {
      const vv = (m as { vv?: unknown }).vv
      if (isVV(vv)) this.held = { ...vv }
      if (isVV(vv) && this.adapter.remote) this.replica.delivered(vv, this.cloud)
    } else if (this.cloud && m.t === 'synced') {
      this.status = { ...this.status, synced: true }
      this.onStatus()
    } else if (this.cloud && m.t === 'room') {
      const { people, watching, asks } = m as { people?: unknown; watching?: unknown; asks?: unknown }
      const list = Array.isArray(people) ? (people as Partial<PeerInfo>[]) : []
      this.status = { ...this.status, peers: list.map((p) => ({ id: String(p.id), name: String(p.name).slice(0, 40), role: p.role === 'scorer' ? 'scorer' : 'viewer' })), watching: Number(watching) || 0, asks: Array.isArray(asks) ? asks.flatMap((a) => readAsk(a) ?? []) : [] }
      this.onStatus()
    }
  }
}
