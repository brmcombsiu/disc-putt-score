import type { Attempt, CardResult, Cell, SideLine, Turn } from '../types'
import { fmt, judge } from '../scoring/units'
import { emptyLine, isSideActive, nameOf, type CardCtx } from './context'

const SHOT = 'shot'
const TURN = 'turn'

/** Partners alternate. Whoever already putted keeps the slot, even if they have since left. */
function throwerFor(ctx: CardCtx, sideId: string, n: number, unitId: string): string {
  const all = ctx.sides.find((s) => s.id === sideId)?.playerIds ?? []
  const already = all.find((p) => ctx.attemptsAt(p, n, unitId).length > 0)
  if (already) return already
  const ps = all.filter((p) => ctx.f.players.get(p)?.status !== 'withdrawn')
  return ps[n % Math.max(1, ps.length)] ?? all[0] ?? ''
}

const cellFor = (step: number, label: string, text: string, makes: number, thrown: number, complete = true): Cell => ({
  step, round: step, unitId: SHOT, label, points: makes, text, complete, makes, thrown,
})

/** Survivor games. Each side putts once per shot through its first active player. */
export function eliminationContest(ctx: CardCtx, prefer?: string): CardResult {
  const c = ctx.config.contest
  if (c.kind !== 'elimination') throw new Error('elimination config expected')
  const lives = Math.max(1, c.letters.length)
  const { units } = ctx.config.structure
  const base = { cardId: ctx.card.id }
  if (ctx.sides.length < 2) return { ...base, lines: ctx.sides.map((s) => emptyLine(s.id)), headline: 'Needs at least two players', started: false, done: false, winner: null, next: null, progress: 0 }

  const lost = new Map(ctx.sides.map((s) => [s.id, 0]))
  const outAt = new Map<string, number>()
  const cells = new Map<string, Cell[]>(ctx.sides.map((s) => [s.id, []]))
  const thrower = (sideId: string, n: number) => throwerFor(ctx, sideId, n, SHOT)
  const alive = (n: number) => ctx.sides.filter((s) => !outAt.has(s.id) && (isSideActive(ctx, s) || ctx.attemptsAt(thrower(s.id, n), n, SHOT).length > 0))
  let callerIdx = 0
  let next: Turn | null = null
  let shot = 0
  let headline = ''

  for (; shot < 1000; shot++) {
    const field = alive(shot)
    if (field.length <= 1) break
    const unit = units[shot % Math.max(1, units.length)]
    const label = c.style === 'field' && unit ? unit.label : `Shot ${shot + 1}`
    while (!field.some((s) => s.id === ctx.sides[callerIdx]?.id)) callerIdx = (callerIdx + 1) % ctx.sides.length
    const callerId = ctx.sides[callerIdx]?.id ?? ''
    const startIdx = c.style === 'caller' ? callerIdx : 0
    const order = [...ctx.sides.slice(startIdx), ...ctx.sides.slice(0, startIdx)].filter((s) => field.includes(s))
    const made = new Map<string, boolean>()
    let waiting: string[] = []
    for (const s of order) {
      const a = ctx.attemptsAt(thrower(s.id, shot), shot, SHOT)[0]
      if (a) made.set(s.id, judge(ctx.config, a).made)
      else waiting.push(s.id)
    }
    const called = c.style === 'field' || made.get(callerId)
    if (c.style === 'caller') {
      if (!made.has(callerId)) waiting = [callerId]
      else if (!called) waiting = []
    }
    for (const s of order) {
      const m = made.get(s.id)
      if (m !== undefined) cells.get(s.id)?.push(cellFor(shot, label, m ? '●' : '○', m ? 1 : 0, 1))
    }
    if (waiting.length) {
      const sideId = waiting.find((w) => thrower(w, shot) === prefer && (c.style === 'field' || called)) ?? waiting[0] ?? ''
      const calling = c.style === 'caller' && sideId === callerId
      next = {
        playerId: thrower(sideId, shot), sideId, round: shot, unitId: SHOT, attempt: 0, attemptsInUnit: 1, unitLabel: label,
        ...(c.style === 'field' && unit?.distanceFt !== undefined ? { distanceFt: unit.distanceFt } : {}),
        prompt: c.style === 'field' ? 'One putt. Miss when someone else makes and it costs you.' : calling ? 'Call any putt' : `Match ${nameOf(ctx, callerId)}'s putt`,
      }
      headline = c.style === 'caller' ? (calling ? `${nameOf(ctx, callerId)} is calling` : `${nameOf(ctx, callerId)} made it`) : `${field.length} still in`
      break
    }
    // Shot complete: who pays?
    const missers = order.filter((s) => made.get(s.id) === false)
    const pays = c.style === 'caller' ? (called ? missers.filter((s) => s.id !== callerId) : []) : missers.length < order.length ? missers : []
    for (const s of pays) {
      const n = (lost.get(s.id) ?? 0) + 1
      lost.set(s.id, n)
      if (n >= lives) outAt.set(s.id, shot)
    }
    if (c.style === 'caller' && !(called && c.callerKeeps)) callerIdx = (callerIdx + 1) % ctx.sides.length
  }

  const left = ctx.sides.filter((s) => !outAt.has(s.id) && isSideActive(ctx, s))
  const done = left.length <= 1 || !!ctx.card.closed
  if (done) next = null
  const gone = (id: string) => !left.some((s) => s.id === id)
  const standing = (id: string) => (outAt.has(id) ? (outAt.get(id) ?? 0) : gone(id) ? -1 : 1e6 - (lost.get(id) ?? 0))
  const place = (id: string) => 1 + ctx.sides.filter((s) => standing(s.id) > standing(id)).length
  const firsts = ctx.sides.filter((s) => place(s.id) === 1)
  const winner = done && firsts.length === 1 ? (firsts[0]?.id ?? null) : null
  const totalLives = lives * ctx.sides.length
  return {
    ...base,
    lines: ctx.sides.map((s): SideLine => {
      const n = lost.get(s.id) ?? 0
      const out = outAt.has(s.id)
      return {
        sideId: s.id, score: lives - n, display: lives === 1 ? (out ? 'Out' : 'In') : n ? c.letters.slice(0, n) : '–', sub: out ? 'out' : `${lives - n} left`,
        cells: cells.get(s.id) ?? [], complete: done || out, out, ...(done || out ? { place: place(s.id) } : {}),
      }
    }),
    headline: winner ? `${nameOf(ctx, winner)} wins` : done ? 'Ended level' : headline,
    started: [...cells.values()].some((x) => x.length > 0),
    done, winner, next,
    progress: done ? 1 : [...lost.values()].reduce((a, b) => a + b, 0) / Math.max(1, totalLives - 1),
  }
}

interface TurnState { spot: number; used: number; over: boolean; finished: boolean; makes: number }

/** Move along the spots by making putts. Everyone gets the same number of turns. */
export function progressionContest(ctx: CardCtx, prefer?: string): CardResult {
  const c = ctx.config.contest
  if (c.kind !== 'progression') throw new Error('progression config expected')
  const spots = ctx.config.structure.units
  const goal = spots.length * ctx.config.structure.rounds

  const playTurn = (start: number, putts: Attempt[]): TurnState => {
    let spot = start
    let makes = 0
    let used = 0
    for (const a of putts) {
      const m = judge(ctx.config, a).made
      used++
      if (m) { spot++; makes++ }
      const over = spot >= goal || (used >= c.puttsPerTurn && !(c.continueOnMake && m))
      if (over) {
        if (makes === 0) spot = c.onMiss === 'restart' ? 0 : c.onMiss === 'back-one' ? Math.max(0, start - 1) : start
        return { spot, used, makes, over: true, finished: spot >= goal }
      }
    }
    return { spot, used, makes, over: false, finished: false }
  }

  const spot = new Map(ctx.sides.map((s) => [s.id, 0]))
  const thrown = new Map(ctx.sides.map((s) => [s.id, 0]))
  const cells = new Map<string, Cell[]>(ctx.sides.map((s) => [s.id, []]))
  const finished: string[] = []
  let next: Turn | null = null
  let turn = 0
  for (; turn < c.maxTurns && !next && !finished.length; turn++) {
    const field = ctx.sides.filter((s) => isSideActive(ctx, s))
    if (!field.length) break
    const waiting: Turn[] = []
    for (const s of field) {
      const playerId = throwerFor(ctx, s.id, turn, TURN)
      const putts = ctx.attemptsAt(playerId, turn, TURN)
      const start = spot.get(s.id) ?? 0
      const st = playTurn(start, putts)
      spot.set(s.id, st.spot)
      thrown.set(s.id, (thrown.get(s.id) ?? 0) + st.used)
      if (st.used) cells.get(s.id)?.push({ ...cellFor(turn, `Turn ${turn + 1}`, st.makes ? `+${st.makes}` : fmt(st.spot - start), st.makes, st.used, st.over), unitId: TURN })
      if (st.finished) finished.push(s.id)
      if (!st.over) {
        const u = spots[st.spot % spots.length]
        waiting.push({
          playerId, sideId: s.id, round: turn, unitId: TURN, attempt: st.used, attemptsInUnit: Math.max(c.puttsPerTurn, st.used + 1), unitLabel: u?.label ?? '',
          ...(u?.distanceFt !== undefined ? { distanceFt: u.distanceFt } : {}), prompt: `Spot ${st.spot + 1} of ${goal}`,
        })
      }
    }
    next = waiting.find((w) => w.playerId === prefer) ?? waiting.find((w) => w.attempt > 0) ?? waiting[0] ?? null
  }
  const done = !next || !!ctx.card.closed
  if (done) next = null
  // Finishers in the same turn are split by who needed fewer putts.
  const rank = (id: string) => (spot.get(id) ?? 0) * 1e5 - (thrown.get(id) ?? 0)
  const place = (id: string) => 1 + ctx.sides.filter((s) => rank(s.id) > rank(id)).length
  const firsts = ctx.sides.filter((s) => place(s.id) === 1)
  const winner = done && firsts.length === 1 ? (firsts[0]?.id ?? null) : null
  const best = Math.max(0, ...spot.values())
  return {
    cardId: ctx.card.id,
    lines: ctx.sides.map((s): SideLine => ({
      sideId: s.id, score: spot.get(s.id) ?? 0, display: `${spot.get(s.id) ?? 0}/${goal}`, sub: `${thrown.get(s.id) ?? 0} putts`,
      cells: cells.get(s.id) ?? [], complete: done, ...(done ? { place: place(s.id) } : {}),
    })),
    headline: winner ? `${nameOf(ctx, winner)} wins` : done ? 'Ended level' : `Turn ${turn}`,
    started: [...thrown.values()].some((n) => n > 0),
    done, winner, next,
    progress: done ? 1 : best / Math.max(1, goal),
  }
}
