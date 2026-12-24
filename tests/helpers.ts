import { compareEvents, project, type AttemptBody, type Card, type EventBody, type EventConfig, type LogEvent, type Outcome, type Player, type Projection, type Side, type Turn } from '../src/engine'

export const M: Outcome = 'make'
export const O: Outcome = 'miss'

/** A tiny scorer that plays by following the engine's own "next putt" prompts. */
export class Game {
  log: LogEvent[] = []
  lamport = 0
  seqs = new Map<string, number>()
  constructor(public config: EventConfig, names: string[], opts: { sides?: Side[]; cards?: Partial<Card>[]; handicaps?: number[] } = {}) {
    this.add({ t: 'created', meta: { name: 'Test', date: '2026-01-01', kind: 'casual' }, config })
    names.forEach((n, i) => this.add({ t: 'player', player: player(n, opts.handicaps?.[i] ?? 0) }))
    opts.sides?.forEach((side) => this.add({ t: 'side', side }))
    const ids = opts.sides?.map((s) => s.id) ?? names
    ;(opts.cards ?? [{}]).forEach((c, i) => this.add({ t: 'card', card: { id: `c${i + 1}`, label: `Card ${i + 1}`, sideIds: ids, startUnit: 0, ...c } }))
  }
  add(body: EventBody, writer = 'w1'): LogEvent {
    const seq = (this.seqs.get(writer) ?? 0) + 1
    this.seqs.set(writer, seq)
    const e: LogEvent = { id: `${writer}-${seq}`, eventId: 'E', writer, seq, lamport: ++this.lamport, at: 0, by: writer, body }
    this.log.push(e)
    this.log.sort(compareEvents)
    return e
  }
  get p(): Projection {
    const p = project(this.log)
    if (!p) throw new Error('no config')
    return p
  }
  next(card = 'c1'): Turn | null { return this.p.results.get(card)?.next ?? null }
  putt(outcome: Outcome, extra: Partial<AttemptBody> = {}, card = 'c1'): LogEvent {
    const t = this.next(card)
    if (!t) throw new Error('nobody to putt')
    return this.add({ t: 'attempt', cardId: card, playerId: t.playerId, round: t.round, unitId: t.unitId, attempt: t.attempt, outcome, ...extra })
  }
  /** "xxo x-" style: x make, o miss, m metal, F fault on a make. Spaces are ignored. */
  play(s: string, card = 'c1'): this {
    for (const ch of s.replace(/\s/g, '')) this.putt(ch === 'm' ? 'metal' : ch === 'o' ? 'miss' : 'make', ch === 'F' ? { fault: true } : {}, card)
    return this
  }
  card(id = 'c1') {
    const r = this.p.results.get(id)
    if (!r) throw new Error('no card')
    return r
  }
  score(side: string, card = 'c1') { return this.card(card).lines.find((l) => l.sideId === side)?.score }
  places() { return this.p.standings.map((s) => `${s.tied ? 'T' : ''}${s.place}:${s.sideId}`).join(' ') }
}
export const player = (id: string, handicap = 0): Player => ({ id, name: id, handicap, status: 'active' })
