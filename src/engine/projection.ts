import type { CardResult, Card, EventConfig, LogEvent, PlayerStats, Side, SlotRef, Standing } from './types'
import { effectiveSides, foldLog, sideName, slotKey, type Folded } from './log'
import { contests, isFieldContest } from './contest'
import { makeCtx } from './contest/context'
import { bracketPlaces, buildBracket, type Bracket } from './bracket'
import { rankEntries, type Entry } from './ranking'
import { distanceAt, fmt } from './scoring/units'

export interface Projection {
  folded: Folded
  config: EventConfig
  sides: Map<string, Side>
  cards: Card[]
  results: Map<string, CardResult>
  standings: Standing[]
  /** Pool name to its own table, when cards carry pools. */
  pools: Map<string, Standing[]>
  bracket: Bracket | null
  /** Sides not on any card. */
  unassigned: string[]
  /** Ties the listed tiebreakers could not settle, among sides that finished. */
  openTies: string[][]
}

/** Pure function of the log: every device with the same entries gets the same answer. */
export function project(events: readonly LogEvent[]): Projection | null {
  const f = foldLog(events)
  const config = f.config
  if (!config) return null
  const sides = effectiveSides(f)
  const cards = [...f.cards.values()]
  const results = new Map<string, CardResult>()
  for (const card of cards) results.set(card.id, cardResult(f, config, sides, card))

  const inPlay = cards.filter((c) => !c.bracketMatchId)
  const table = rank(f, config, sides, inPlay, results, [...sides.keys()])
  const bracket = f.bracket ? buildBracket(f.bracket, bracketWinners(f, cards, results)) : null
  const standings = f.bracket && bracket ? withBracket(table, bracket, f.bracket.seeds) : table
  const pools = new Map<string, Standing[]>()
  for (const name of new Set(inPlay.flatMap((c) => (c.pool ? [c.pool] : [])))) {
    const poolCards = inPlay.filter((c) => c.pool === name)
    pools.set(name, rank(f, config, sides, poolCards, results, [...new Set(poolCards.flatMap((c) => c.sideIds))]))
  }
  const assigned = new Set(cards.flatMap((c) => c.sideIds))
  const openTies: string[][] = []
  for (const s of standings.filter((x) => x.tied && x.complete && !x.withdrawn)) {
    const head = openTies[openTies.length - 1]
    if (head && standings.find((x) => x.sideId === head[0])?.place === s.place) head.push(s.sideId)
    else openTies.push([s.sideId])
  }
  return {
    folded: f, config, sides, cards, results, standings, pools,
    bracket,
    unassigned: [...sides.keys()].filter((id) => !assigned.has(id)),
    openTies: bracket ? [] : openTies.filter((t) => t.length > 1),
  }
}

/** The bracket decides the top places; everyone it left out keeps their earlier order below. */
function withBracket(table: Standing[], b: Bracket, seeds: string[]): Standing[] {
  const out: Standing[] = []
  for (const g of bracketPlaces(b, seeds)) {
    const place = out.length + 1
    const rows = g.ids.flatMap((id) => table.find((s) => s.sideId === id) ?? [])
    for (const { decidedBy: _, ...s } of rows) {
      const w = g.won.get(s.sideId) ?? 0
      const l = g.lost.get(s.sideId) ?? 0
      out.push({ ...s, place, tied: rows.length > 1, score: w, display: `${w}-${l}`, sub: g.exit, thru: w + l, started: w + l > 0, complete: g.exit !== 'Still in' })
    }
  }
  const offset = out.length
  const rest = table.filter((s) => !seeds.includes(s.sideId))
  return [...out, ...rest.map((s) => ({ ...s, place: offset + 1 + rest.filter((x) => x.place < s.place).length, tied: rest.filter((x) => x.place === s.place).length > 1 }))]
}

export function cardResult(f: Folded, config: EventConfig, sides: Map<string, Side>, card: Card, prefer?: string): CardResult {
  const list = card.sideIds.flatMap((id) => sides.get(id) ?? [])
  return contests[config.contest.kind](makeCtx(f, config, card, list), prefer)
}

function bracketWinners(f: Folded, cards: Card[], results: Map<string, CardResult>): Map<string, string> {
  const out = new Map<string, string>()
  for (const c of cards) {
    const w = results.get(c.id)
    if (c.bracketMatchId && w?.done && w.winner) out.set(c.bracketMatchId, w.winner)
  }
  // A result entered by hand (forfeit, putt-off) overrides the card.
  for (const [m, w] of f.bracketResults) out.set(m, w)
  return out
}

function rank(f: Folded, config: EventConfig, sides: Map<string, Side>, cards: Card[], results: Map<string, CardResult>, ids: string[]): Standing[] {
  const field = isFieldContest(config.contest)
  const kind = config.contest.kind
  const relevant = cards.flatMap((c) => results.get(c.id) ?? [])
  const entries = ids.map((id): Entry => {
    const side = sides.get(id)
    const withdrawn = !!side && side.playerIds.every((p) => f.players.get(p)?.status === 'withdrawn')
    const mine = relevant.flatMap((r) => r.lines.filter((l) => l.sideId === id).map((line) => ({ r, line })))
    // Being listed on two cards must not count the same putts twice.
    const lines = field ? mine.slice(0, 1) : mine
    const cells = lines.flatMap((m) => m.line.cells)
    const base = { sideId: id, name: sideName(f, side), cells, withdrawn, thru: cells.filter((c) => c.complete).length }
    if (field) {
      const l = lines[0]?.line
      return { ...base, score: l?.score ?? 0, display: l?.display ?? '0', ...(l?.sub ? { sub: l.sub } : {}), complete: !!l?.complete }
    }
    const done = lines.filter((m) => m.r.done)
    const complete = lines.length > 0 && done.length === lines.length
    if (kind === 'skins') {
      const total = Math.round(lines.reduce((a, m) => a + (m.line.skins ?? 0), 0) * 100) / 100
      return { ...base, score: total, display: fmt(total), sub: 'skins', complete }
    }
    if (kind === 'race' || kind === 'match') {
      const w = done.filter((m) => m.r.winner === id).length
      const t = done.filter((m) => !m.r.winner).length
      const l = done.length - w - t
      return { ...base, thru: done.length, score: w + t / 2, display: t ? `${w}-${l}-${t}` : `${w}-${l}`, sub: t ? 'W-L-T' : 'W-L', complete }
    }
    // Party games: one point for each side beaten on the card.
    const beaten = done.reduce((a, m) => a + m.r.lines.filter((x) => (x.place ?? 99) > (m.line.place ?? 99)).length, 0)
    const wins = done.filter((m) => m.r.winner === id).length
    return { ...base, thru: done.length, score: beaten, display: lines.length === 1 ? (lines[0]?.line.display ?? '') : `${wins} won`, complete }
  })
  const firstPutts = (sideId: string) => (sides.get(sideId)?.playerIds ?? []).reduce((a, p) => a + (stats.get(p)?.firstMakes ?? 0), 0)
  const stats = playerStats(f, config)
  return rankEntries(entries, { config, results: relevant, firstPutts }, { finalized: f.finalized, manual: f.tiebreaks, breakTies: true })
}

export function playerStats(f: Folded, config: EventConfig): Map<string, PlayerStats> {
  const out = new Map<string, PlayerStats>()
  const units = new Map(config.structure.units.map((u) => [u.id, u]))
  const runs = new Map<string, number>()
  const order = new Map(config.structure.units.map((u, i) => [u.id, i]))
  const entries = [...f.heads.values()].flatMap((heads) => {
    const e = heads[heads.length - 1]
    return e ? [e.body] : []
  })
  entries.sort((a, b) => a.round - b.round || (order.get(a.unitId) ?? 0) - (order.get(b.unitId) ?? 0) || a.attempt - b.attempt)
  for (const b of entries) {
    let s = out.get(b.playerId)
    if (!s) out.set(b.playerId, (s = { makes: 0, thrown: 0, firstMakes: 0, firstThrown: 0, metal: 0, faults: 0, bestStreak: 0, byDistance: {} }))
    const fault = !!b.fault && config.outcomes.fault !== 'none'
    const made = b.outcome === 'make' && (!fault || config.outcomes.fault === 'penalty')
    s.thrown++
    if (made) s.makes++
    if (b.outcome === 'metal') s.metal++
    if (fault) s.faults++
    if (b.attempt === 0) {
      s.firstThrown++
      if (made) s.firstMakes++
    }
    const run = made ? (runs.get(b.playerId) ?? 0) + 1 : 0
    runs.set(b.playerId, run)
    s.bestStreak = Math.max(s.bestStreak, run)
    const d = distanceAt(units.get(b.unitId), b.round)
    if (d !== undefined) {
      const x = (s.byDistance[d] ??= { makes: 0, thrown: 0 })
      x.thrown++
      if (made) x.makes++
    }
  }
  return out
}

/** The entries currently holding a slot, for corrections. */
export const headsAt = (f: Folded, config: EventConfig, slot: SlotRef) => f.heads.get(slotKey(config, slot)) ?? []
