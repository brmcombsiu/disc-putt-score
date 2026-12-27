import { ed25519 } from '@noble/curves/ed25519.js'
import { DurableObject } from 'cloudflare:workers'
import { eraseText, type Notice, type PlayerResult, type PushTarget, type SeasonNight } from '../src/cloud/types'
import { compareEvents, isFieldContest, playerStats, project, sideDivision, sideName, type LogEvent, type Projection } from '../src/engine'
import { fromB64, viewerCode } from '../src/sync/codes'
import { isLogEvent } from '../src/sync/guard'
import { isSame, readAsk, type Ask } from '../src/sync/ask'
import { allowedNow, checkEntries, grantedIn } from '../src/sync/signing'
import { directory, player, type Env } from './env'
import { sendPush, type Vapid } from './push'

type VV = Record<string, number>
interface Person { id: string; name: string; role: 'scorer' | 'viewer' }
interface UpState { next: Record<string, string>; told: Record<string, number>; cards: string[] }

const CHUNK = 200
const MAX_ENTRIES = 20_000
const MAX_PEOPLE = 500
const MAX_FOLLOWERS = 200
const MAX_ASKS = 100
const MAX_GRANTS = 1000
const MAX_MESSAGE = 2_000_000
/** Free plans allow 50 outside requests per run. */
const PUSH_BATCH = 40
const QUIET_MS = 180_000
const RECENT_MS = 600_000
export const CLOSED = { gone: 4410, full: 4429, bad: 4400 } as const

const isVV = (x: unknown): x is VV => typeof x === 'object' && x !== null && !Array.isArray(x) && Object.keys(x).length < 5000 && Object.values(x).every((n) => Number.isInteger(n) && n >= 0)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The always-awake copy of one event. It speaks the same protocol as another phone, checks every
 * signature itself, and holds no authority over the log: phones could rebuild it from their own.
 */
export class EventRoom extends DurableObject<Env> {
  private sql = this.ctx.storage.sql
  private kv = this.ctx.storage.kv
  private vv: VV = this.kv.get<VV>('vv') ?? {}
  private pub = this.kv.get<string>('pub') ?? ''
  private log: LogEvent[] | null = null
  private timers: { people?: ReturnType<typeof setTimeout>; review?: ReturnType<typeof setTimeout> } = {}
  private reviewing: Promise<void> = Promise.resolve()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Answered without waking this object, so idle viewers cost nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  private grants = () => this.kv.get<LogEvent[]>('grants') ?? []

  // ---- connections
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const { 0: client, 1: server } = new WebSocketPair()
    const refuse = this.kv.get('gone') ? CLOSED.gone : this.ctx.getWebSockets().length >= MAX_PEOPLE ? CLOSED.full : 0
    if (refuse) {
      // Accepted first, because browsers can't read why a refused connection failed.
      server.accept()
      server.close(refuse, 'closed')
      return new Response(null, { status: 101, webSocket: client })
    }
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ code: url.pathname.split('/').pop() ?? '', origin: url.origin, id: crypto.randomUUID().slice(0, 8) })
    return new Response(null, { status: 101, webSocket: client })
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return ws.close(CLOSED.bad, 'bad message')
    let m: Record<string, unknown>
    try {
      m = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return ws.close(CLOSED.bad, 'bad message')
    }
    if (m?.t === 'hello') this.hello(ws, m)
    else if (m?.t === 'events' && Array.isArray(m.events) && m.events.length <= CHUNK * 5) await this.receive(ws, m.events)
  }
  override webSocketClose(): void { this.announce() }
  override webSocketError(): void { this.announce() }

  private hello(ws: WebSocket, m: Record<string, unknown>): void {
    const { code, origin, id } = ws.deserializeAttachment() as { code: string; origin: string; id: string }
    if (!isVV(m.vv)) return
    if (!this.pub && typeof m.pub === 'string' && m.pub) this.open(code, m.pub, origin)
    ws.serializeAttachment({ code, origin, id, person: { id, name: String(m.name ?? '').slice(0, 40) || 'Someone', role: m.role === 'scorer' ? 'scorer' : 'viewer' } satisfies Person })
    this.send(ws, { t: 'hello', vv: this.vv, pub: this.pub, name: 'Cloud', role: 'viewer' })
    if (this.pub) {
      let batch: LogEvent[] = []
      const flush = () => { if (batch.length) this.send(ws, { t: 'events', events: batch }); batch = [] }
      // Permissions go first, so the entries that rely on them are accepted on arrival.
      const { vv } = m
      const first = this.grants().filter((e) => e.seq > (vv[e.writer] ?? 0))
      for (let i = 0; i < first.length; i += CHUNK) this.send(ws, { t: 'events', events: first.slice(i, i + CHUNK) })
      for (const [w, n] of Object.entries(this.vv)) {
        const from = m.vv[w] ?? 0
        if (from >= n) continue
        for (const row of this.sql.exec<{ json: string }>('SELECT json FROM log WHERE writer = ? AND seq > ? ORDER BY seq', w, from)) {
          batch.push(JSON.parse(row.json) as LogEvent)
          if (batch.length === CHUNK) flush()
        }
      }
      flush()
    }
    const ask = this.pub ? readAsk(m.ask) : null
    const asks = this.kv.get<Ask[]>('asks') ?? []
    // Kept, so the scorer sees it even if both phones are never on at once.
    if (ask && !(ask.pub && allowedNow(this.grants()).has(ask.pub)) && !asks.some((a) => same(a, ask))) this.kv.put('asks', [...asks.filter((a) => a.id !== ask.id), ask].slice(-MAX_ASKS))
    this.send(ws, { t: 'synced' })
    this.announce()
  }

  /** The code is a fingerprint of the event's key, so only that key can ever open the room. */
  private open(code: string, pub: string, origin: string): void {
    try {
      if (viewerCode(fromB64(pub)) !== code) return
    } catch {
      return
    }
    this.sql.exec('CREATE TABLE IF NOT EXISTS log (writer TEXT NOT NULL, seq INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (writer, seq)) WITHOUT ROWID')
    this.kv.put('pub', pub)
    this.kv.put('code', code)
    this.kv.put('origin', origin)
    this.pub = pub
  }

  private async receive(ws: WebSocket, list: unknown[]): Promise<void> {
    if (!this.pub) return
    const { code } = ws.deserializeAttachment() as { code: string }
    const key = fromB64(this.pub)
    const shaped = list.filter((x): x is LogEvent => isLogEvent(x, code))
    const ok = await checkEntries(shaped, key, grantedIn(this.grants()))
    // Nothing below waits, so two phones' batches can't interleave.
    if (!this.pub) return
    let room = MAX_ENTRIES - Object.values(this.vv).reduce((a, b) => a + b, 0)
    const fresh: LogEvent[] = []
    // A phone that was shut out stays out here, whatever clock its entries claim or old permission it sends along.
    const known = this.grants()
    const allowed = allowedNow(known)
    const out = new Set(grantedIn(known).filter((k) => !allowed.has(k)))
    shaped.forEach((x, i) => {
      if (!ok[i] || (x.key && out.has(x.key)) || room <= 0 || x.seq <= (this.vv[x.writer] ?? 0)) return
      const { id, eventId, writer, seq, lamport, at, by, body, key: signer, sig } = x
      const e: LogEvent = { id, eventId, writer, seq, lamport, at, by, body, ...(signer ? { key: signer } : {}), ...(sig ? { sig } : {}) }
      if (this.sql.exec('INSERT INTO log (writer, seq, json) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING seq', writer, seq, JSON.stringify(e)).toArray().length) {
        fresh.push(e)
        room--
      }
    })
    if (fresh.length) {
      const grants = fresh.filter((e) => e.body.t === 'grant')
      if (grants.length) this.kv.put('grants', [...this.grants(), ...grants].slice(-MAX_GRANTS))
      const vv = { ...this.vv }
      for (const w of new Set(fresh.map((e) => e.writer)))
        for (const { seq } of this.sql.exec<{ seq: number }>('SELECT seq FROM log WHERE writer = ? AND seq > ? ORDER BY seq', w, vv[w] ?? 0)) {
          if (seq !== (vv[w] ?? 0) + 1) break
          vv[w] = seq
        }
      this.vv = vv
      this.kv.put('vv', vv)
      if (this.log) this.log = [...this.log, ...fresh]
      for (const other of this.ctx.getWebSockets()) if (other !== ws) this.send(other, { t: 'events', events: fresh })
      await this.changed(fresh)
    }
    this.send(ws, { t: 'ack', vv: this.vv, ...(room <= 0 ? { full: true } : {}) })
  }

  private send(ws: WebSocket, m: object): void {
    try {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m))
    } catch {
      // Closed under us; the phone reconnects and catches up.
    }
  }

  /** Tells everyone who else is here. Grouped, because a whole league joins at once. */
  private announce(): void {
    if (this.timers.people) clearTimeout(this.timers.people)
    this.timers.people = setTimeout(() => {
      const here = this.ctx.getWebSockets().flatMap((ws) => {
        const a = ws.deserializeAttachment() as { person?: Person } | null
        return ws.readyState === WebSocket.OPEN && a?.person ? [{ ws, person: a.person }] : []
      })
      const asks = this.kv.get<Ask[]>('asks') ?? []
      for (const { ws, person } of here) {
        const others = here.filter((x) => x.person.id !== person.id).map((x) => x.person)
        this.send(ws, { t: 'room', people: others.filter((p) => p.role === 'scorer').slice(0, 30), watching: others.filter((p) => p.role !== 'scorer').length, asks })
      }
    }, 400)
  }

  // ---- results and notifications
  private async changed(fresh: LogEvent[]): Promise<void> {
    const added = fresh.flatMap((e) => (e.body.t === 'player' ? [e.body.player] : []))
    const players = [...new Set(added.map((x) => x.id))]
    const asks = this.kv.get<Ask[]>('asks') ?? []
    const allowed = allowedNow(this.grants())
    // A phone that also wants to score stays listed until it's let in.
    const left = asks.filter((a) => (a.pub ? !allowed.has(a.pub) : !added.some((x) => isSame(a, x))))
    if (left.length < asks.length) { this.kv.put('asks', left); this.announce() }
    if (players.length) this.ctx.waitUntil(this.watch(players, true))
    // Finishes go through an alarm, which survives restarts and retries.
    if (this.kv.get('published') || fresh.some((e) => e.body.t === 'finalized')) await this.ctx.storage.setAlarm(Date.now() + 1500)
    else this.soon()
  }
  private soon(): void {
    if (!(this.kv.get<string[]>('watched') ?? []).length) return
    if (this.timers.review) clearTimeout(this.timers.review)
    this.timers.review = setTimeout(() => void this.review(), 1500)
  }
  override async alarm(): Promise<void> {
    await this.review()
    const queue = this.kv.get<{ notice: Notice; to: PushTarget[] }>('queue')
    if (!queue) return
    const vapid = await this.vapid()
    const rest = queue.to.slice(PUSH_BATCH)
    if (rest.length) this.kv.put('queue', { ...queue, to: rest })
    else this.kv.delete('queue')
    await Promise.all(queue.to.slice(0, PUSH_BATCH).map(async (t) => { if (!(await sendPush(t, queue.notice, vapid, this.origin()))) this.follow(t, false) }))
    if (rest.length) await this.ctx.storage.setAlarm(Date.now() + 500)
  }

  /** Remembers which players in this event have a phone waiting to hear about them. */
  async watch(ids: string[], ask = false): Promise<void> {
    if (!this.pub) return
    const known = new Set(this.kv.get<string[]>('watched') ?? [])
    const wanted = ids.filter((id) => !known.has(id)).slice(0, 300)
    const yes = ask ? (await Promise.all(wanted.map(async (id) => ((await player(this.env, id).watched()) ? id : null)))).filter((x) => x !== null) : wanted
    if (!yes.length) return
    this.kv.put('watched', [...new Set([...(this.kv.get<string[]>('watched') ?? []), ...yes])].slice(0, 500))
    this.soon()
  }
  follow(target: PushTarget, on: boolean): void {
    if (!this.pub) return
    const all = this.kv.get<PushTarget[]>('followers') ?? []
    const rest = all.filter((t) => t.endpoint !== target.endpoint)
    if (on ? all.length < MAX_FOLLOWERS : rest.length < all.length) this.kv.put('followers', on ? [...rest, target] : rest)
  }

  private origin = () => this.kv.get<string>('origin') ?? ''
  private vapidCache: Vapid | null = null
  private async vapid(): Promise<Vapid> { return (this.vapidCache ??= await directory(this.env).vapid()) }
  private projection(): { p: Projection; latest: number } | null {
    if (!this.pub) return null
    this.log ??= this.sql.exec<{ json: string }>('SELECT json FROM log').toArray().map((r) => JSON.parse(r.json) as LogEvent)
    this.log.sort(compareEvents)
    const p = project(this.log)
    return p && { p, latest: this.log.reduce((n, e) => Math.max(n, e.at), 0) }
  }

  private review(): Promise<void> {
    this.reviewing = this.reviewing.then(() => this.reviewNow()).catch((e: unknown) => console.warn('review', e instanceof Error ? e.message : e))
    return this.reviewing
  }
  private async reviewNow(): Promise<void> {
    const now = Date.now()
    const state = this.projection()
    if (!state) return
    const { p, latest } = state
    const code = this.kv.get<string>('code') ?? ''
    const watched = new Set(this.kv.get<string[]>('watched') ?? [])
    // Old scores arriving late (a phone that was offline, an import) shouldn't buzz anyone.
    const recent = Math.abs(now - latest) < RECENT_MS
    const notices: [string, Notice][] = []

    if (watched.size && !p.folded.finalized) {
      const old = this.kv.get<UpState>('up') ?? { next: {}, told: {}, cards: [] }
      const up: UpState = { next: {}, told: { ...old.told }, cards: [...old.cards] }
      const lastPutt = new Map<string, number>()
      for (const [key, a] of p.folded.attempts) { const id = key.split('|')[1] ?? ''; lastPutt.set(id, Math.max(lastPutt.get(id) ?? 0, a.at)) }
      const invited = new Set<string>()
      for (const c of p.cards) {
        const r = p.results.get(c.id)
        if (!r || r.done) continue
        const versus = !isFieldContest(p.config.contest)
        if (!up.cards.includes(c.id)) {
          up.cards.push(c.id)
          if (!r.started) for (const side of c.sideIds) for (const id of p.sides.get(side)?.playerIds ?? []) {
            if (!watched.has(id) || invited.has(id)) continue
            invited.add(id)
            const others = c.sideIds.filter((s) => s !== side).map((s) => sideName(p.folded, p.sides.get(s)))
            up.told[id] = now
            notices.push([id, { title: versus ? 'Your match is ready' : 'Your card is ready', body: `${c.label}${others.length ? (versus ? ` against ${others.slice(0, 3).join(', ')}` : ` with ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}`) : ''}. ${p.folded.meta.name}.`, path: `/live/${code}?card=${c.id}`, tag: `card-${code}` }])
          }
        }
        const id = r.next?.playerId
        if (!id) continue
        up.next[c.id] = id
        // Only after a real wait, so nobody is buzzed while standing at the line.
        if (watched.has(id) && !invited.has(id) && r.started && old.next[c.id] !== undefined && old.next[c.id] !== id && now - (lastPutt.get(id) ?? 0) > QUIET_MS && now - (up.told[id] ?? 0) > QUIET_MS) {
          up.told[id] = now
          notices.push([id, { title: 'You’re up', body: `${r.next?.unitLabel ?? c.label}${r.next?.distanceFt === undefined ? '' : `, ${r.next.distanceFt} ft`}. ${p.folded.meta.name}.`, path: `/live/${code}?card=${c.id}`, tag: `up-${code}` }])
        }
      }
      if (!same(up, old)) this.kv.put('up', up)
    }

    if (p.folded.finalized) {
      await this.publish(code, p)
      if (!this.kv.get('told-final')) {
        this.kv.put('told-final', true)
        if (Math.abs(now - latest) < 86_400_000) {
          const path = `/live/${code}`
          const top = p.standings.filter((s) => s.place === 1 && !s.withdrawn).map((s) => s.name)
          for (const s of p.standings) for (const id of p.sides.get(s.sideId)?.playerIds ?? []) if (watched.has(id)) notices.push([id, { title: `${p.folded.meta.name}: results are final`, body: s.withdrawn ? `${top.join(', ')} won.` : `You finished ${s.tied ? 'tied for ' : ''}${ordinal(s.place)} of ${p.standings.length} with ${s.display}.`, path, tag: `final-${code}` }])
          const to = this.kv.get<PushTarget[]>('followers') ?? []
          if (to.length && top.length) {
            this.kv.put('queue', { to, notice: { title: `${p.folded.meta.name}: results are final`, body: `${top.join(', ')} ${top.length > 1 ? 'tied for the win' : 'won'}${top.length === 1 ? ` with ${p.standings.find((s) => s.place === 1)?.display ?? ''}` : ''}.`, path, tag: `final-${code}` } satisfies Notice })
            await this.ctx.storage.setAlarm(Date.now() + 500)
          }
        }
      }
    } else if (this.kv.get('published')) {
      const ids = this.kv.get<string[]>('published') ?? []
      await Promise.all(ids.map((id) => player(this.env, id).unpublish(code)))
      this.kv.delete('published')
    }
    if (!notices.length || (!recent && !p.folded.finalized)) return
    const vapid = await this.vapid()
    await Promise.all(notices.map(([id, n]) => player(this.env, id).notify(n, vapid, this.origin())))
  }

  private async publish(code: string, p: Projection): Promise<void> {
    const stats = playerStats(p.folded, p.config)
    const { name, date, kind } = p.folded.meta
    const rows = p.standings.flatMap((s) => (s.withdrawn ? [] : (p.sides.get(s.sideId)?.playerIds ?? []).flatMap((playerId): PlayerResult[] => {
      const x = stats.get(playerId)
      if (!x?.thrown) return []
      const { makes, thrown, firstMakes, firstThrown, bestStreak, byDistance } = x
      return [{ eventId: code, playerId, name, date, kind, format: p.config.name, place: s.place, tied: s.tied, of: p.standings.length, display: s.display, stats: { makes, thrown, firstMakes, firstThrown, bestStreak, byDistance } }]
    })))
    const before = this.kv.get<string[]>('published') ?? []
    this.kv.put('published', rows.map((r) => r.playerId))
    await Promise.all([...rows.map((r) => player(this.env, r.playerId).publish(r)), ...before.filter((id) => !rows.some((r) => r.playerId === id)).map((id) => player(this.env, id).unpublish(code))])
  }

  /** This night for a season's public page, once it's final. */
  night(): SeasonNight | null {
    const p = this.projection()?.p
    if (!p?.folded.finalized) return null
    const { name, date } = p.folded.meta
    return {
      eventId: this.kv.get<string>('code') ?? '', name, date, format: p.config.name,
      rows: p.standings.map((s) => {
        const side = p.sides.get(s.sideId)
        return { id: s.sideId, name: s.name, place: s.place, tied: s.tied, started: s.started, withdrawn: s.withdrawn, display: s.display, division: sideDivision(p.folded, side), players: (side?.playerIds ?? []).map((id) => ({ id, name: p.folded.players.get(id)?.name ?? '?' })) }
      }),
    }
  }

  /** For link previews. */
  summary(): { name: string; text: string } | null {
    const s = this.projection()
    if (!s) return null
    const top = s.p.standings.filter((x) => x.started && !x.withdrawn).slice(0, 3)
    return { name: s.p.folded.meta.name, text: top.length ? `${s.p.folded.finalized ? 'Final' : 'Live'}: ${top.map((x) => `${x.place}. ${x.name} ${x.display}`).join(', ')}` : `${s.p.config.name}. Live scores.` }
  }

  /** Needs a fresh signature from the scorer code. The room stays closed so old phones can't refill it. */
  async erase(at: number, sig: string): Promise<boolean> {
    const code = this.kv.get<string>('code')
    if (!this.pub || !code) return false
    try {
      if (Math.abs(Date.now() - at) > RECENT_MS || !ed25519.verify(fromB64(sig), new TextEncoder().encode(eraseText(code, at)), fromB64(this.pub))) return false
    } catch {
      return false
    }
    const ids = this.kv.get<string[]>('published') ?? []
    this.pub = ''
    this.vv = {}
    this.log = null
    if (this.timers.review) clearTimeout(this.timers.review)
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    this.kv.put('gone', true)
    for (const ws of this.ctx.getWebSockets()) ws.close(CLOSED.gone, 'deleted')
    await Promise.all(ids.map((id) => player(this.env, id).unpublish(code)))
    return true
  }
}

const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
