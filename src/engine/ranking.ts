import { distanceAt } from './scoring/units'
import type { CardResult, Cell, EventConfig, SideLine, Standing, Tiebreaker } from './types'

export interface Entry {
  sideId: string
  name: string
  score: number
  display: string
  sub?: string
  cells: Cell[]
  complete: boolean
  withdrawn: boolean
  thru: number
}

export const TIEBREAKER_LABELS: Record<Tiebreaker, string> = {
  countback: 'Countback (last unit back)',
  'longest-distance': 'Makes from the longest distance',
  'most-makes': 'Most makes',
  'first-putts': 'Most first putts made',
  'best-unit': 'Best single unit',
  'longest-streak': 'Longest run of clean units',
  'head-to-head': 'Head-to-head result',
  'point-diff': 'Point difference',
}

/** Higher vectors win, compared left to right. */
type Metric = (e: Entry, group: Entry[], info: RankInfo) => number[]

export interface RankInfo {
  config: EventConfig
  results: CardResult[]
  firstPutts: (sideId: string) => number
}

const metrics: Record<Tiebreaker, Metric> = {
  countback: (e, _g, { config }) => {
    const order = new Map(config.structure.units.map((u, i) => [u.id, i]))
    const sign = config.ranking.direction === 'low' ? -1 : 1
    return [...e.cells].sort((a, b) => b.round - a.round || (order.get(b.unitId) ?? 0) - (order.get(a.unitId) ?? 0)).map((c) => sign * c.points)
  },
  'longest-distance': (e, _g, { config }) => {
    const units = new Map(config.structure.units.map((u) => [u.id, u]))
    const feet = (unitId: string, round: number) => distanceAt(units.get(unitId), round) ?? 0
    const all = [...new Set(config.structure.units.flatMap((u) => Array.from({ length: config.structure.rounds }, (_, r) => feet(u.id, r))))].sort((a, b) => b - a)
    return all.map((d) => e.cells.filter((c) => feet(c.unitId, c.round) === d).reduce((a, c) => a + c.makes, 0))
  },
  'most-makes': (e) => [e.cells.reduce((a, c) => a + c.makes, 0)],
  'first-putts': (e, _g, info) => [info.firstPutts(e.sideId)],
  'best-unit': (e, _g, { config }) => {
    const low = config.ranking.direction === 'low'
    return e.cells.map((c) => (low ? -c.points : c.points)).sort((a, b) => b - a)
  },
  'longest-streak': (e) => {
    let run = 0
    let best = 0
    for (const c of e.cells) {
      run = c.thrown > 0 && c.makes === c.thrown ? run + 1 : 0
      best = Math.max(best, run)
    }
    return [best]
  },
  'head-to-head': (e, group, { results }) => {
    // Only cards made up entirely of the tied sides count.
    const ids = new Set(group.map((g) => g.sideId))
    return [results.filter((r) => r.winner === e.sideId && r.lines.length > 1 && r.lines.every((l) => ids.has(l.sideId))).length]
  },
  'point-diff': (e, _g, { results, config }) => {
    // From raw unit points, so a cancellation score still shows the margin.
    const sign = config.ranking.direction === 'low' ? -1 : 1
    const pts = (l: SideLine) => l.cells.reduce((a, c) => a + c.points, 0)
    let diff = 0
    for (const r of results) {
      const mine = r.lines.find((l) => l.sideId === e.sideId)
      if (!mine) continue
      const others = r.lines.filter((l) => l !== mine)
      if (others.length) diff += pts(mine) - others.reduce((a, l) => a + pts(l), 0) / others.length
    }
    return [sign * Math.round(diff * 100) / 100]
  },
}

const hasPutted = (e: Entry) => e.thru > 0 || e.cells.some((c) => c.thrown > 0)

function compareVec(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** Splits a tied group with one tiebreaker, then hands what is still tied to the next. */
function refine(group: Entry[], breakers: Tiebreaker[], info: RankInfo, manual: string[][], reasons: Map<string, string>): Entry[][] {
  if (group.length < 2) return [group]
  const [first, ...rest] = breakers
  if (!first) {
    // A recorded putt-off settles whatever the rules could not.
    for (let i = manual.length - 1; i >= 0; i--) {
      const order = manual[i] ?? []
      const listed = group.filter((e) => order.includes(e.sideId))
      if (listed.length < 2) continue
      listed.sort((a, b) => order.indexOf(a.sideId) - order.indexOf(b.sideId))
      for (const e of listed.slice(1)) reasons.set(e.sideId, 'Putt-off')
      const others = group.filter((e) => !listed.includes(e))
      return [...listed.map((e) => [e]), ...(others.length ? [others] : [])]
    }
    return [group]
  }
  const vec = new Map(group.map((e) => [e.sideId, metrics[first](e, group, info)]))
  const v = (e: Entry) => vec.get(e.sideId) ?? []
  const sorted = [...group].sort((a, b) => compareVec(v(a), v(b)))
  const parts: Entry[][] = []
  for (const e of sorted) {
    const cur = parts[parts.length - 1]
    const head = cur?.[0]
    if (cur && head && compareVec(v(head), v(e)) === 0) cur.push(e)
    else {
      if (head) reasons.set(e.sideId, TIEBREAKER_LABELS[first])
      parts.push([e])
    }
  }
  return parts.flatMap((p) => refine(p, rest, info, manual, reasons))
}

export function rankEntries(entries: Entry[], info: RankInfo, opts: { finalized: boolean; manual: string[][]; breakTies: boolean }): Standing[] {
  const low = info.config.ranking.direction === 'low' && info.config.contest.kind === 'total'
  // Withdrawn last. Once results are final, an unfinished round can't beat a finished one on strokes.
  // Someone who never putted finishes below everyone who did.
  const tier = (e: Entry) => (e.withdrawn ? 2 : e.thru === 0 && low ? 1 : opts.finalized && ((low && !e.complete) || !hasPutted(e)) ? 1 : 0)
  const sorted = [...entries].sort((a, b) => tier(a) - tier(b) || (low ? a.score - b.score : b.score - a.score) || a.name.localeCompare(b.name))
  const reasons = new Map<string, string>()
  const out: Standing[] = []
  for (let i = 0; i < sorted.length; ) {
    const head = sorted[i] as Entry
    let j = i
    while (j < sorted.length && tier(sorted[j] as Entry) === tier(head) && (sorted[j] as Entry).score === head.score) j++
    const group = sorted.slice(i, j)
    const parts = opts.breakTies && tier(head) < 2 ? refine(group, info.config.ranking.tiebreakers, info, opts.manual, reasons) : [group]
    let place = i + 1
    for (const part of parts) {
      for (const e of part)
        out.push({
          sideId: e.sideId, name: e.name, place, tied: part.length > 1, score: e.score, display: e.display, thru: e.thru, started: hasPutted(e), complete: e.complete, withdrawn: e.withdrawn,
          ...(e.sub ? { sub: e.sub } : {}),
          ...(reasons.has(e.sideId) ? { decidedBy: reasons.get(e.sideId) as string } : {}),
        })
      place += part.length
    }
    i = j
  }
  return out
}
