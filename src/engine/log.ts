import type { AttemptBody, AttemptEvent, BracketConfig, Card, Conflict, EventConfig, EventMeta, LogEvent, PayoutConfig, Player, Side, SlotRef, Attempt, EventBody } from './types'

/** Total order shared by every device: logical clock, then writer, then sequence. */
export function compareEvents(a: LogEvent, b: LogEvent): number {
  return a.lamport - b.lamport || (a.writer < b.writer ? -1 : a.writer > b.writer ? 1 : 0) || a.seq - b.seq
}

/** Union by id, sorted. Commutative, associative and idempotent. */
export function mergeLogs(...logs: readonly (readonly LogEvent[])[]): LogEvent[] {
  const byId = new Map<string, LogEvent>()
  for (const log of logs) for (const e of log) if (!byId.has(e.id)) byId.set(e.id, e)
  return [...byId.values()].sort(compareEvents)
}

/** A player's putt lives in one slot. In whole-field formats the card is irrelevant, so moving a player between cards keeps their scores. */
export function slotKey(config: EventConfig, s: SlotRef): string {
  const scope = config.contest.kind === 'total' ? '*' : s.cardId
  return `${scope}|${s.playerId}|${s.round}|${s.unitId}|${s.attempt}`
}

export interface Adjust { eventId: string; cardId?: string; playerId: string; points: number; reason: string; by: string }

export interface Folded {
  meta: EventMeta
  config: EventConfig | null
  players: Map<string, Player>
  sides: Map<string, Side>
  cards: Map<string, Card>
  attempts: Map<string, Attempt>
  heads: Map<string, AttemptEvent[]>
  conflicts: Conflict[]
  voided: Set<string>
  tiebreaks: string[][]
  payout: PayoutConfig | null
  bracket: BracketConfig | null
  bracketResults: Map<string, string>
  adjusts: Adjust[]
  /** Players' phones that may score, by public key. */
  grants: Map<string, string>
  /** Entries a player's phone made without the right to. They count for nothing. */
  denied: Set<string>
  finalized: boolean
  /** Scores that reached the log after it was finalized. */
  lateEntries: number
}

const sameValue = (a: AttemptBody, b: AttemptBody) => a.outcome === b.outcome && !!a.fault === !!b.fault

/** Replays the log. `events` must come from mergeLogs. */
export function foldLog(events: readonly LogEvent[]): Folded {
  const f: Folded = {
    meta: { name: '', date: '', kind: 'casual' },
    config: null,
    players: new Map(),
    sides: new Map(),
    cards: new Map(),
    attempts: new Map(),
    heads: new Map(),
    conflicts: [],
    voided: new Set(),
    tiebreaks: [],
    payout: null,
    bracket: null,
    bracketResults: new Map(),
    adjusts: [],
    grants: new Map(),
    denied: new Set(),
    finalized: false,
    lateEntries: 0,
  }
  const attemptEvents: AttemptEvent[] = []
  // Everyone who has ever been on each card, so moving someone doesn't lose putts already entered for them.
  const seated = new Map<string, Set<string>>()
  const cardOf = new Map<string, string>()
  const onCard = (cardId: string, playerId: string) => [...(seated.get(cardId) ?? [])].some((s) => s === playerId || !!f.sides.get(s)?.playerIds.includes(playerId))
  const allowed = (key: string, b: EventBody): boolean => {
    const me = f.grants.get(key)
    if (!me) return false
    if (b.t === 'attempt' || b.t === 'adjust') return !!b.cardId && onCard(b.cardId, me) && onCard(b.cardId, b.playerId)
    return b.t === 'void' && b.targets.every((id) => { const c = cardOf.get(id); return !!c && onCard(c, me) })
  }

  for (const e of events) {
    const b = e.body
    if (e.key && !allowed(e.key, b)) {
      f.denied.add(e.id)
      continue
    }
    if ((b.t === 'attempt' || b.t === 'adjust') && b.cardId) cardOf.set(e.id, b.cardId)
    switch (b.t) {
      case 'created':
        f.meta = { ...b.meta }
        f.config = b.config
        break
      case 'meta':
        f.meta = { ...f.meta, ...b.patch }
        break
      case 'config':
        f.config = b.config
        break
      case 'player':
        f.players.set(b.player.id, b.player)
        break
      case 'side':
        f.sides.set(b.side.id, b.side)
        break
      case 'side-removed':
        f.sides.delete(b.sideId)
        break
      case 'card':
        f.cards.set(b.card.id, b.card)
        seated.set(b.card.id, new Set([...(seated.get(b.card.id) ?? []), ...b.card.sideIds]))
        break
      case 'card-removed':
        f.cards.delete(b.cardId)
        break
      case 'attempt':
        attemptEvents.push(e as AttemptEvent)
        if (f.finalized) f.lateEntries++
        break
      case 'adjust':
        f.adjusts.push({ eventId: e.id, playerId: b.playerId, points: b.points, reason: b.reason, by: e.by, ...(b.cardId ? { cardId: b.cardId } : {}) })
        if (f.finalized) f.lateEntries++
        break
      case 'grant':
        if (b.off) f.grants.delete(b.pub)
        else f.grants.set(b.pub, b.playerId)
        break
      case 'void':
        for (const id of b.targets) f.voided.add(id)
        break
      case 'tiebreak':
        f.tiebreaks.push(b.sideIds)
        break
      case 'payout':
        f.payout = b.payout
        break
      case 'bracket':
        f.bracket = b.bracket
        f.bracketResults.clear()
        break
      case 'bracket-result':
        if (b.winner) f.bracketResults.set(b.matchId, b.winner)
        else f.bracketResults.delete(b.matchId)
        break
      case 'finalized':
        f.finalized = true
        f.lateEntries = 0
        break
      case 'reopened':
        f.finalized = false
        f.lateEntries = 0
        break
      case 'note':
        break
    }
  }

  f.adjusts = f.adjusts.filter((a) => !f.voided.has(a.eventId))

  const config = f.config
  if (config) {
    const slots = new Map<string, AttemptEvent[]>()
    for (const e of attemptEvents) {
      if (f.voided.has(e.id)) continue
      const key = slotKey(config, e.body)
      const list = slots.get(key)
      if (list) list.push(e)
      else slots.set(key, [e])
    }
    for (const [key, list] of slots) {
      const replaced = new Set(list.flatMap((e) => e.body.replaces ?? []))
      const heads = list.filter((e) => !replaced.has(e.id))
      const win = heads[heads.length - 1]
      if (!win) continue
      f.heads.set(key, heads)
      f.attempts.set(key, { outcome: win.body.outcome, fault: !!win.body.fault, eventId: win.id, by: win.by, at: win.at })
      if (heads.some((h) => !sameValue(h.body, win.body))) f.conflicts.push({ key, slot: win.body, candidates: heads, winner: win.id })
    }
  }
  return f
}

/** Singles play without explicit side records: each player is their own side. */
export function effectiveSides(f: Folded): Map<string, Side> {
  const out = new Map<string, Side>()
  const teamed = new Set<string>()
  for (const s of f.sides.values()) {
    out.set(s.id, s)
    for (const p of s.playerIds) teamed.add(p)
  }
  if ((f.config?.sides.size ?? 1) === 1) for (const p of f.players.values()) if (!teamed.has(p.id)) out.set(p.id, { id: p.id, playerIds: [p.id] })
  return out
}

export function sideName(f: Folded, side: Side | undefined): string {
  if (!side) return 'Unknown'
  return side.name || side.playerIds.map((id) => f.players.get(id)?.name ?? '?').join(' & ')
}

/** Highest sequence number held without a gap, per writer. */
export function versionVector(events: Iterable<LogEvent>): Record<string, number> {
  const seqs = new Map<string, Set<number>>()
  for (const e of events) {
    let s = seqs.get(e.writer)
    if (!s) seqs.set(e.writer, (s = new Set()))
    s.add(e.seq)
  }
  const vv: Record<string, number> = {}
  for (const [w, s] of seqs) {
    let n = 0
    while (s.has(n + 1)) n++
    vv[w] = n
  }
  return vv
}

/**
 * Events to void so the last tap is really gone. If the tap corrected an earlier entry, that
 * entry comes back. If two scorers entered the same putt, both copies go.
 */
export function undoTargets(f: Folded, events: readonly LogEvent[], cardId: string, onlyWriter?: string): LogEvent[] {
  if (!f.config) return []
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i] as LogEvent
    if (e.body.t !== 'attempt' || e.body.cardId !== cardId || f.voided.has(e.id) || f.denied.has(e.id)) continue
    if (onlyWriter && e.writer !== onlyWriter) continue
    const { batch } = e.body
    const group = batch ? events.filter((x) => x.body.t === 'attempt' && x.body.batch === batch && !f.voided.has(x.id) && !f.denied.has(x.id)) : [e]
    const targets = new Map<string, LogEvent>()
    for (const g of group) {
      targets.set(g.id, g)
      const body = g.body as AttemptBody
      if (body.replaces?.length) continue
      for (const h of f.heads.get(slotKey(f.config, body)) ?? []) if (sameValue(h.body, body)) targets.set(h.id, h)
    }
    return [...targets.values()]
  }
  return []
}
