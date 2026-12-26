import { useSyncExternalStore } from 'react'
import { CLOUD } from '../config/site'
import { compareEvents, project, slotKey, undoTargets, versionVector, type AttemptBody, type EventBody, type EventConfig, type EventMeta, type LogEvent, type Outcome, type Projection, type Turn } from '../engine'
import { deriveKeys, fromB64, newScorerCode, randomId, toB64, viewerCode, type Keys } from '../sync/codes'
import { isLogEvent } from '../sync/guard'
import { eraseText } from '../cloud/types'
import { checkEntries, grantedIn, newPhoneKey, phoneKeys, signEvent, signText } from '../sync/signing'
import type { SyncAdapter } from '../sync/adapter'
import { isSame, type Ask } from '../sync/ask'
import { SyncSession, type Replica, type SyncStatus } from '../sync/protocol'
import { tabsAdapter } from '../sync/tabs'
import { cloudAdapter } from '../sync/cloud'
import { p2pAdapter } from '../sync/p2p'
import { db, loadLog, saveEntries, type EventRecord } from './db'
import { getLibrary, noteEvent, saveSeason } from './library'

export interface LiveSnapshot {
  record: EventRecord
  events: readonly LogEvent[]
  projection: Projection | null
  /** May run the event: score anything, add people, finish. */
  canScore: boolean
  /** Cards this phone may score because its owner is on them. */
  myCards: ReadonlySet<string>
  /** The player this phone may score for. */
  me: string | null
  /** Entries made here that no other device has confirmed. */
  pending: number
  sync: SyncStatus | null
  /** Others who want to play and aren't in the event yet. */
  asks: Ask[]
  /** Players in the event whose phones ask to score their own card. */
  scoreAsks: { ask: Ask; pub: string; playerId: string }[]
  saveError: string
}

const MAX_LOG = 200_000

/** Adds this phone's key to a request to play, so the scorer can let it score its owner's card. */
function withPhoneKey(ask: Ask, old?: string): Pick<EventRecord, 'ask' | 'phoneKey'> {
  const phoneKey = old ?? newPhoneKey()
  return { phoneKey, ask: { id: ask.id, name: ask.name, pub: toB64(phoneKeys(phoneKey).pub) } }
}

/** Events with a save still running, or one that failed and needs another try. */
const unsavedEvents = new Set<LiveEvent>()
/** Waits for running saves. False if any scores exist only on screen. */
export async function scoresSaved(): Promise<boolean> {
  await Promise.all([...unsavedEvents].map((l) => l.settled()))
  return unsavedEvents.size === 0
}

/** One open event: its log, its derived state, and its links to other devices. */
export class LiveEvent implements Replica {
  private byId = new Map<string, LogEvent>()
  private sorted: LogEvent[] = []
  private subs = new Set<() => void>()
  private writer = randomId(10)
  private seq = 0
  private lamport = 0
  private keys: Keys | null = null
  /** This phone's own key, once its owner has asked to play. */
  private phone: Keys | null = null
  /** Every player's phone ever let in, even if later shut out: the replay decides what counts. */
  private granted: Set<string>
  private sessions: SyncSession[] = []
  private remote: SyncSession | null = null
  private saves: Promise<void> = Promise.resolve()
  private unsaved: LogEvent[] = []
  private lastSave = 0
  private hiddenAt = 0
  private snap: LiveSnapshot

  private constructor(private record: EventRecord, events: LogEvent[], private now: () => number) {
    for (const e of events) this.byId.set(e.id, e)
    this.granted = new Set(grantedIn(events))
    this.phone = record.phoneKey ? phoneKeys(record.phoneKey) : null
    this.resort()
    this.snap = this.build('')
  }

  static async create(meta: EventMeta, config: EventConfig, opts: { live: boolean; now?: () => number } = { live: false }): Promise<LiveEvent> {
    const now = opts.now ?? Date.now
    const scorerCode = newScorerCode()
    const keys = await deriveKeys(scorerCode)
    const record: EventRecord = {
      id: viewerCode(keys.pub), scorerCode, pub: toB64(keys.pub), name: meta.name, date: meta.date, kind: meta.kind, format: config.name, finalized: false, live: opts.live, updatedAt: now(), writers: [], delivered: {},
    }
    const live = new LiveEvent(record, [], now)
    live.keys = keys
    live.append([{ t: 'created', meta, config }])
    return live
  }

  static async open(record: EventRecord, now: () => number = Date.now): Promise<LiveEvent> {
    const live = new LiveEvent(record, await loadLog(record.id), now)
    if (record.scorerCode) {
      live.keys = await deriveKeys(record.scorerCode)
      live.record = { ...live.record, pub: toB64(live.keys.pub) }
    }
    live.publish()
    return live
  }

  // ---- reading
  subscribe = (f: () => void) => {
    this.subs.add(f)
    return () => { this.subs.delete(f) }
  }
  getSnapshot = () => this.snap

  // ---- writing
  /** Applies at once, then saves. The save is queued so entries land in order. */
  append(bodies: EventBody[]): LogEvent[] {
    const own = !this.keys && this.snap.myCards.size ? this.phone : null
    const keys = this.keys ?? own
    if (!keys) throw new Error('This phone can only watch. Ask for the scorer code to enter scores.')
    const as = own ? { key: toB64(own.pub) } : {}
    const by = getLibrary().settings.scorerName || 'Scorer'
    const events = bodies.map((body) =>
      signEvent({ id: `${this.writer}-${++this.seq}`, eventId: this.record.id, writer: this.writer, seq: this.seq, lamport: ++this.lamport, at: this.now(), by, body: JSON.parse(JSON.stringify(body)) as EventBody, ...as }, keys),
    )
    if (!this.record.writers.includes(this.writer)) this.record = { ...this.record, writers: [...this.record.writers, this.writer] }
    this.add(events)
    for (const s of this.sessions) s.push(events)
    return events
  }

  recordPutt(cardId: string, turn: Turn, outcome: Outcome, fault = false, count = 1): void {
    const batch = count > 1 ? randomId(8) : undefined
    this.append(Array.from({ length: count }, (_, i): AttemptBody => ({
      t: 'attempt', cardId, playerId: turn.playerId, round: turn.round, unitId: turn.unitId, attempt: turn.attempt + i, outcome, ...(fault ? { fault } : {}), ...(batch ? { batch } : {}),
    })))
  }

  /** Overwrites a slot, replacing every entry it currently holds. */
  correct(slot: Pick<AttemptBody, 'cardId' | 'playerId' | 'round' | 'unitId' | 'attempt'>, outcome: Outcome, fault: boolean, reason: string): void {
    const p = this.snap.projection
    if (!p) return
    const { cardId, playerId, round, unitId, attempt } = slot
    const replaces = (p.folded.heads.get(slotKey(p.config, slot)) ?? []).map((e) => e.id)
    this.append([{ t: 'attempt', cardId, playerId, round, unitId, attempt, outcome, fault, replaces, ...(reason ? { reason } : {}) }])
  }

  lastTap(cardId: string): LogEvent | null {
    const p = this.snap.projection
    return p ? (undoTargets(p.folded, this.sorted, cardId)[0] ?? null) : null
  }

  undo(cardId: string): boolean {
    const p = this.snap.projection
    const targets = p ? undoTargets(p.folded, this.sorted, cardId) : []
    if (!targets.length) return false
    this.append([{ t: 'void', targets: targets.map((e) => e.id) }])
    return true
  }

  // ---- Replica (used by the sync layer)
  events = () => this.sorted
  vector = () => {
    const unsaved = new Set(this.unsaved)
    return versionVector(unsaved.size ? this.sorted.filter((e) => !unsaved.has(e)) : this.sorted)
  }
  pub = () => this.record.pub
  identity = () => {
    const { ask } = this.record
    const can = !!this.keys || !!this.snap.me
    const send = ask && (!this.has(ask) || (ask.pub && !can)) ? { ask: can ? { id: ask.id, name: ask.name } : ask } : {}
    return { name: getLibrary().settings.scorerName || (can ? 'Scorer' : 'Viewer'), role: can ? ('scorer' as const) : ('viewer' as const), ...send }
  }
  private has = (a: Ask) => [...(this.snap.projection?.folded.players.values() ?? [])].some((x) => isSame(a, x))

  /** Asks the scorer to add this phone's owner as a player. Kept until it can be sent. */
  askToPlay(ask: Ask): void {
    this.record = { ...this.record, ...(this.keys ? { ask } : withPhoneKey(ask, this.record.phoneKey)) }
    this.phone = this.record.phoneKey ? phoneKeys(this.record.phoneKey) : null
    this.save([])
    this.publish()
    for (const s of this.sessions) s.hello()
  }
  ignoreAsks(ids: string[]): void {
    this.record = { ...this.record, ignored: [...new Set([...(this.record.ignored ?? []), ...ids])].slice(-200) }
    this.save([])
    this.publish()
  }

  acceptPub(pub: string): boolean {
    if (this.record.pub) return pub === this.record.pub
    try {
      if (viewerCode(fromB64(pub)) !== this.record.id) return false
    } catch {
      return false
    }
    this.record = { ...this.record, pub }
    this.save([])
    return true
  }

  async receive(list: unknown[]): Promise<LogEvent[]> {
    if (!this.record.pub || this.byId.size > MAX_LOG) return []
    const pub = fromB64(this.record.pub)
    const fresh = list.filter((x): x is LogEvent => isLogEvent(x, this.record.id) && !this.byId.has(x.id))
    const ok = await checkEntries(fresh, pub, this.granted)
    const seen = new Set<string>()
    const good = fresh.filter((e, i) => ok[i] && !this.byId.has(e.id) && !seen.has(e.id) && seen.add(e.id)).map(({ id, eventId, writer, seq, lamport, at, by, body, key, sig }) => ({ id, eventId, writer, seq, lamport, at, by, body, ...(key ? { key } : {}), ...(sig ? { sig } : {}) }))
    if (good.length) this.add(good)
    await this.saves
    return good
  }

  waiting = () => this.snap.pending > 0 || (this.record.cloud ?? 0) < this.sorted.length

  delivered(vv: Record<string, number>, cloud = false): void {
    let changed = false
    if (cloud) {
      // Counts entries still being saved here too: the server can confirm one before this phone's disk does.
      const held = Object.entries(versionVector(this.sorted)).reduce((sum, [w, n]) => sum + Math.min(n, vv[w] ?? 0), 0)
      if (held !== this.record.cloud) {
        this.record = { ...this.record, cloud: held }
        changed = true
      }
    }
    const next = { ...this.record.delivered }
    for (const w of this.record.writers) {
      const n = vv[w] ?? 0
      if (n > (next[w] ?? 0)) {
        next[w] = n
        changed = true
      }
    }
    if (!changed) return
    this.record = { ...this.record, delivered: next }
    this.save([])
    this.publish()
  }

  // ---- connections
  async connect(adapters: { tabs?: SyncAdapter | false; remote?: SyncAdapter } = {}): Promise<void> {
    this.disconnect()
    const info = { room: this.record.id }
    if (adapters.tabs !== false && (adapters.tabs ?? typeof BroadcastChannel !== 'undefined')) {
      const tabs = new SyncSession(adapters.tabs ?? tabsAdapter, this, () => undefined)
      this.sessions.push(tabs)
      void tabs.start(info)
    }
    if (this.record.live) {
      const { turnUrl, turnUser, turnPass, relays } = getLibrary().settings
      const urls = relays.split(/[\s,]+/).filter((u) => /^wss?:\/\//.test(u))
      const remote = new SyncSession(adapters.remote ?? (CLOUD ? cloudAdapter() : p2pAdapter), this, () => this.onRemote())
      this.sessions.push(remote)
      this.remote = remote
      void remote.start({ ...info, ...(turnUrl ? { turn: { urls: turnUrl, username: turnUser, credential: turnPass } } : {}), ...(urls.length ? { relays: urls } : {}) })
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility)
      window.addEventListener('online', this.onOnline)
    }
    this.publish()
  }

  /** The server has now sent everything it had for this event. */
  private onRemote(): void {
    if (this.record.needsLog && this.remote?.status.synced) {
      const { needsLog: _done, ...rest } = this.record
      this.record = rest
      this.save([])
    }
    this.publish()
  }

  /** Resolves true once the server and this phone hold the same entries. */
  whenBackedUp(ms: number): Promise<boolean> {
    return new Promise((done) => {
      const check = () => {
        const failed = this.remote?.status.state === 'error'
        if (!failed && !(this.remote?.status.synced && !this.waiting())) return
        clearTimeout(timer)
        off()
        void this.saves.then(() => done(!failed))
      }
      const off = this.subscribe(check)
      const timer = setTimeout(() => { off(); done(false) }, ms)
      check()
    })
  }

  disconnect(): void {
    for (const s of this.sessions) s.stop()
    this.sessions = []
    this.remote = null
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility)
      window.removeEventListener('online', this.onOnline)
    }
    this.publish()
  }

  async setLive(live: boolean): Promise<void> {
    this.record = { ...this.record, live }
    this.save([])
    await this.connect()
  }

  /** Phones drop connections while asleep, so rejoin after a long nap and say hello after a short one. */
  private onVisibility = () => {
    if (document.visibilityState === 'hidden') this.hiddenAt = this.now()
    else if (this.hiddenAt && this.now() - this.hiddenAt > 30_000) void this.connect()
    else this.sessions.forEach((s) => s.hello())
  }
  private onOnline = () => void this.connect()

  /** Upgrades a watching phone once someone gives it the scorer code. */
  async useScorerCode(code: string): Promise<boolean> {
    const keys = await deriveKeys(code)
    if (viewerCode(keys.pub) !== this.record.id) return false
    this.keys = keys
    this.record = { ...this.record, scorerCode: code, pub: toB64(keys.pub) }
    this.save([])
    this.publish()
    return true
  }

  /** Removes the event from the server for everyone. Copies already on phones stay. */
  async eraseOnline(): Promise<void> {
    if (!this.keys) throw new Error('Only a scorer can delete the online copy.')
    const at = Date.now()
    const { id } = this.record
    const res = await fetch(`/api/room/${id}/erase`, { method: 'POST', body: JSON.stringify({ at, sig: signText(eraseText(id, at), this.keys) }) }).catch(() => null)
    if (!res?.ok) throw new Error(res ? 'The server couldn’t delete it. Check this phone’s clock and try again.' : 'No connection. Try again when you have signal.')
    this.disconnect()
  }

  retrySave = () => this.save([])
  settled = () => this.saves

  // ---- internals
  private add(events: LogEvent[]): void {
    for (const k of grantedIn(events)) this.granted.add(k)
    const { me } = this.snap
    for (const e of events) {
      this.byId.set(e.id, e)
      this.lamport = Math.max(this.lamport, e.lamport)
    }
    this.resort()
    this.publish()
    // Let in or shut out: the others need to know whether this phone still asks.
    if (this.snap.me !== me) for (const x of this.sessions) x.hello()
    this.record = { ...this.record, ...this.summary(), total: this.sorted.length, updatedAt: this.now() }
    this.save(events)
    this.publish()
    const season = this.snap.projection?.folded.meta.season
    const lib = getLibrary()
    if (!season || !lib.ready) return
    const mine = lib.seasons.find((s) => s.id === season.id)
    // Seasons shared after this phone first saw them gain their public page here.
    if (!mine || (!mine.secret && !mine.link && season.link)) void saveSeason(season).catch(() => undefined)
  }

  private summary(): Partial<EventRecord> {
    const p = this.snap.projection
    if (!p) return {}
    const { meta, finalized } = p.folded
    return { name: meta.name, date: meta.date, kind: meta.kind, format: p.config.name, finalized, ...(meta.season ? { seasonId: meta.season.id } : {}) }
  }

  private resort(): void {
    this.sorted = [...this.byId.values()].sort(compareEvents)
    this.lamport = this.sorted.reduce((m, e) => Math.max(m, e.lamport), this.lamport)
  }

  private save(events: LogEvent[]): void {
    this.unsaved.push(...events)
    unsavedEvents.add(this)
    const n = ++this.lastSave
    this.saves = this.saves.then(async () => {
      const batch = [...this.unsaved]
      const record = this.record
      try {
        await saveEntries(batch, record)
        this.unsaved = this.unsaved.filter((e) => !batch.includes(e))
        if (n === this.lastSave) unsavedEvents.delete(this)
        noteEvent(record)
        if (this.snap.saveError) this.publish('')
      } catch (e) {
        this.publish(e instanceof Error ? e.message : String(e))
      }
    })
  }

  private build(saveError: string): LiveSnapshot {
    const pending = this.record.writers.reduce((sum, w) => {
      let n = 0
      for (const e of this.sorted) if (e.writer === w && e.seq > (this.record.delivered[w] ?? 0)) n++
      return sum + n
    }, 0)
    const same = this.snap?.events === this.sorted
    const projection = same ? this.snap.projection : project(this.sorted)
    const players = [...(projection?.folded.players.values() ?? [])]
    const { ask, ignored } = this.record
    const grants = projection?.folded.grants
    const me = (this.phone && grants?.get(toB64(this.phone.pub))) ?? null
    const onCard = (sideIds: string[]) => !!me && sideIds.some((s) => projection?.sides.get(s)?.playerIds.includes(me))
    const myCards = new Set(me ? projection?.cards.filter((c) => onCard(c.sideIds)).map((c) => c.id) : [])
    const scoreAsks = (this.remote?.status.asks ?? []).flatMap((a) => {
      const who = a.pub && a.id !== ask?.id && !grants?.has(a.pub) && !ignored?.includes(a.pub) ? (players.find((x) => x.id === a.id) ?? players.find((x) => isSame(a, x))) : undefined
      return who && a.pub ? [{ ask: a, pub: a.pub, playerId: who.id }] : []
    })
    const asks = (this.remote?.status.asks ?? []).filter((a) => a.id !== ask?.id && !ignored?.includes(a.id) && !players.some((x) => isSame(a, x)))
    return { record: this.record, events: this.sorted, projection, asks, scoreAsks, me, myCards, canScore: !!this.keys, pending, sync: this.remote?.status ?? null, saveError }
  }

  private publish(saveError = this.snap.saveError): void {
    this.snap = this.build(saveError)
    this.subs.forEach((f) => f())
  }
}

// ---------------------------------------------------------------- the open event

let current: { id: string; live: Promise<LiveEvent> } | null = null

/** One event is connected at a time; opening another closes the last. */
export function openEvent(record: EventRecord): Promise<LiveEvent> {
  if (current?.id === record.id) return current.live
  void current?.live.then((l) => l.disconnect())
  const live = LiveEvent.open(record).then(async (l) => {
    await l.connect()
    return l
  })
  current = { id: record.id, live }
  return live
}

export async function startEvent(meta: EventMeta, config: EventConfig, live: boolean, bodies: EventBody[]): Promise<string> {
  const ev = await LiveEvent.create(meta, config, { live })
  ev.append(bodies)
  await ev.settled()
  const { record, saveError } = ev.getSnapshot()
  if (saveError) throw new Error(`Couldn’t save the event: ${saveError}`)
  void current?.live.then((l) => l.disconnect())
  await ev.connect()
  current = { id: record.id, live: Promise.resolve(ev) }
  return record.id
}

export const isOpen = (id: string) => current?.id === id

export function forgetOpenEvent(id?: string): void {
  if (!current || (id !== undefined && current.id !== id)) return
  void current.live.then((l) => l.disconnect())
  current = null
}

/** Joins by code. Details fill in when a phone that has them connects. */
export async function joinEvent(role: 'S' | 'V', code: string, ask?: Ask): Promise<string> {
  const keys = role === 'S' ? await deriveKeys(code) : null
  const id = keys ? viewerCode(keys.pub) : code
  const existing = await (await db()).get('events', id)
  if (existing) {
    if (current?.id === id) {
      const l = await current.live
      if (keys) await l.useScorerCode(code)
      if (!existing.live) await l.setLive(true)
      if (ask) l.askToPlay(ask)
      return id
    }
    const next: EventRecord = { ...existing, live: true, ...(ask ? (keys ? { ask } : withPhoneKey(ask, existing.phoneKey)) : {}), ...(keys ? { scorerCode: code, pub: toB64(keys.pub) } : {}) }
    await saveEntries([], next)
    noteEvent(next)
    return id
  }
  const record: EventRecord = {
    id, pub: keys ? toB64(keys.pub) : '', ...(keys ? { scorerCode: code } : {}), ...(ask ? (keys ? { ask } : withPhoneKey(ask)) : {}), name: 'Joining…', date: '', kind: 'casual', format: '', finalized: false, live: true, updatedAt: Date.now(), writers: [], delivered: {},
  }
  await saveEntries([], record)
  noteEvent(record)
  return id
}

export const useLive = (live: LiveEvent) => useSyncExternalStore(live.subscribe, live.getSnapshot)
