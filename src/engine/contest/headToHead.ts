import type { CardResult, SideLine, Turn } from '../types'
import { fmt, round2 } from '../scoring/units'
import { buildSteps, emptyLine, isSideActive, nameOf, nextInStep, sideCells, type CardCtx } from './context'
import { sideHandicap } from './total'

const better = (ctx: CardCtx, a: number, b: number) => (ctx.config.ranking.direction === 'low' ? b - a : a - b)
const notStarted = (ctx: CardCtx, headline: string): CardResult => ({
  cardId: ctx.card.id, lines: ctx.sides.map((s) => emptyLine(s.id)), headline, started: false, done: false, winner: null, next: null, progress: 0,
})

/** A withdrawal hands the match to the last side standing. */
function forfeitWinner(ctx: CardCtx): string | null {
  const left = ctx.sides.filter((s) => isSideActive(ctx, s))
  return ctx.sides.length > 1 && left.length === 1 ? (left[0]?.id ?? null) : null
}

/** First to the target, scored an inning at a time so everyone gets equal putts. */
export function raceContest(ctx: CardCtx, prefer?: string): CardResult {
  const c = ctx.config.contest
  if (c.kind !== 'race') throw new Error('race config expected')
  if (ctx.sides.length < 2) return notStarted(ctx, 'Needs at least two sides')
  const steps = buildSteps(ctx.config, ctx.card.startUnit, Math.ceil(c.maxInnings / ctx.config.structure.units.length)).slice(0, c.maxInnings)
  const cells = ctx.sides.map((s) => sideCells(ctx, s, steps))
  const score = ctx.sides.map((s) => sideHandicap(ctx, s.playerIds))
  let winnerIdx = -1
  let next: Turn | null = null
  let innings = 0
  /** Both hit the target exactly: next inning's higher score takes it. */
  let decider: number[] | null = null
  let note = ''

  for (const step of steps) {
    const inning = cells.map((line) => line[step.step])
    const thrown = inning.some((x) => (x?.thrown ?? 0) > 0)
    next = nextInStep(ctx, step, ctx.sides.filter((s) => isSideActive(ctx, s)), prefer)
    if (next) {
      if (thrown) note = `Inning ${step.step + 1}: ${inning.map((x) => fmt(x?.points ?? 0)).join(' – ')}`
      break
    }
    innings++
    const pts = inning.map((x) => x?.points ?? 0)
    if (decider) {
      const top = Math.max(...decider.map((i) => pts[i] ?? 0))
      const leaders: number[] = decider.filter((i) => pts[i] === top)
      if (leaders.length === 1) {
        winnerIdx = leaders[0] ?? -1
        break
      }
      decider = leaders
      continue
    }
    if (c.cancellation) {
      const sorted = [...pts].sort((a, b) => b - a)
      const diff = (sorted[0] ?? 0) - (sorted[1] ?? 0)
      if (diff > 0) {
        const i = pts.indexOf(sorted[0] ?? 0)
        score[i] = round2((score[i] ?? 0) + diff)
      }
    } else pts.forEach((p, i) => (score[i] = round2((score[i] ?? 0) + p)))

    if (c.overshoot === 'bust') {
      score.forEach((v, i) => { if (v > c.target) score[i] = c.bustTo })
      const hit = score.flatMap((v, i) => (v === c.target ? [i] : []))
      if (hit.length === 1) { winnerIdx = hit[0] ?? -1; break }
      if (hit.length > 1) decider = hit
    } else {
      const ranked = score.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v)
      const [a, b] = ranked
      if (a && b && a.v >= c.target && a.v - b.v >= Math.max(1e-9, c.winBy)) { winnerIdx = a.i; break }
    }
  }
  if (winnerIdx >= 0) next = null

  const forfeit = winnerIdx < 0 ? forfeitWinner(ctx) : null
  if (forfeit) { winnerIdx = ctx.sides.findIndex((s) => s.id === forfeit); next = null }
  const outOfTime = winnerIdx < 0 && (!!ctx.card.closed || !next)
  if (outOfTime) {
    next = null
    const top = Math.max(...score)
    if (score.filter((v) => v === top).length === 1) winnerIdx = score.indexOf(top)
  }
  const winner = ctx.sides[winnerIdx]?.id ?? null
  const done = !!winner || outOfTime
  const upto = innings + (next ? 1 : 0)
  return {
    cardId: ctx.card.id,
    lines: ctx.sides.map((s, i): SideLine => ({
      sideId: s.id, score: score[i] ?? 0, display: fmt(score[i] ?? 0), sub: `to ${c.target}`,
      cells: (cells[i] ?? []).slice(0, upto), complete: done, ...(done && winner ? { place: s.id === winner ? 1 : 2 } : done ? { place: 1 } : {}),
    })),
    headline: winner ? `${nameOf(ctx, winner)} wins${forfeit ? ' by withdrawal' : ''}` : done ? 'Tied' : decider ? 'Both hit the target: next inning decides' : note || `First to ${c.target}`,
    started: cells.some((l) => l.some((x) => x.thrown > 0)),
    done, winner, next,
    progress: done ? 1 : Math.min(0.99, Math.max(0, ...score) / c.target),
  }
}

/** Unit by unit, one point for each unit won. Ends as soon as the lead can't be caught. */
export function matchContest(ctx: CardCtx, prefer?: string): CardResult {
  const c = ctx.config.contest
  if (c.kind !== 'match') throw new Error('match config expected')
  if (ctx.sides.length !== 2) return notStarted(ctx, 'Match play needs exactly two sides')
  const { units, rounds } = ctx.config.structure
  const regulation = units.length * rounds
  const steps = buildSteps(ctx.config, ctx.card.startUnit, rounds + (c.tie === 'sudden-death' ? 5 : 0))
  const cells = ctx.sides.map((s) => sideCells(ctx, s, steps))
  const won = [0, 0]
  let next: Turn | null = null
  let played = 0
  let result = ''
  let winnerIdx = -1
  for (const step of steps) {
    if (step.step >= regulation && won[0] !== won[1]) break
    next = nextInStep(ctx, step, ctx.sides.filter((s) => isSideActive(ctx, s)), prefer)
    if (next) break
    played++
    const d = better(ctx, cells[0]?.[step.step]?.points ?? 0, cells[1]?.[step.step]?.points ?? 0)
    if (d > 0) won[0] = (won[0] ?? 0) + 1
    if (d < 0) won[1] = (won[1] ?? 0) + 1
    const up = Math.abs((won[0] ?? 0) - (won[1] ?? 0))
    const left = Math.max(0, regulation - played)
    if (up > left) {
      winnerIdx = (won[0] ?? 0) > (won[1] ?? 0) ? 0 : 1
      result = left > 0 ? `${up}&${left}` : played > regulation ? `in ${played}` : `${up} up`
      break
    }
  }
  const forfeit = winnerIdx < 0 ? forfeitWinner(ctx) : null
  if (forfeit) { winnerIdx = ctx.sides.findIndex((s) => s.id === forfeit); result = 'by withdrawal' }
  if (winnerIdx < 0 && ctx.card.closed && won[0] !== won[1]) { winnerIdx = (won[0] ?? 0) > (won[1] ?? 0) ? 0 : 1; result = 'on the clock' }
  const done = winnerIdx >= 0 || !!ctx.card.closed || !next
  if (done) next = null
  const winner = ctx.sides[winnerIdx]?.id ?? null
  const up = (won[0] ?? 0) - (won[1] ?? 0)
  const leader = up === 0 ? 'All square' : `${nameOf(ctx, ctx.sides[up > 0 ? 0 : 1]?.id)} ${Math.abs(up)} up`
  return {
    cardId: ctx.card.id,
    lines: ctx.sides.map((s, i): SideLine => ({
      sideId: s.id, score: won[i] ?? 0, display: fmt(won[i] ?? 0), sub: `${ctx.config.structure.unitName}s won`,
      cells: (cells[i] ?? []).slice(0, Math.max(regulation, played + (next ? 1 : 0))), complete: done,
      ...(done ? { place: !winner || s.id === winner ? 1 : 2 } : {}),
    })),
    headline: winner ? `${nameOf(ctx, winner)} wins ${result}` : done ? 'Halved' : played ? `${leader} thru ${played}` : 'All square',
    started: cells.some((l) => l.some((x) => x.thrown > 0)),
    done, winner, next,
    progress: done ? 1 : played / Math.max(1, regulation),
  }
}

/** Win a unit outright to take its value plus anything carried over. */
export function skinsContest(ctx: CardCtx, prefer?: string): CardResult {
  const c = ctx.config.contest
  if (c.kind !== 'skins') throw new Error('skins config expected')
  if (ctx.sides.length < 2) return notStarted(ctx, 'Skins needs at least two sides')
  const { units, rounds } = ctx.config.structure
  const regulation = units.length * rounds
  const steps = buildSteps(ctx.config, ctx.card.startUnit, rounds + (c.leftover === 'putt-off' ? 5 : 0))
  const cells = ctx.sides.map((s) => sideCells(ctx, s, steps))
  const skins = ctx.sides.map(() => 0)
  let pot = 0
  let next: Turn | null = null
  let played = 0
  let last = ''
  const everyone = ctx.sides.map((_, i) => i)
  const active = new Set(ctx.sides.flatMap((s, i) => (isSideActive(ctx, s) ? [i] : [])))
  let contenders = everyone
  let over = false

  for (const step of steps) {
    const extra = step.step >= regulation
    if (extra && pot === 0) { over = true; break }
    if (!extra) pot = round2(pot + c.value * step.unit.multiplier)
    const inPlay = ctx.sides.filter((_, i) => contenders.includes(i))
    next = nextInStep(ctx, step, inPlay, prefer)
    if (next) break
    played++
    // Players who left still count on the units they finished.
    const pts = contenders.filter((i) => active.has(i) || cells[i]?.[step.step]?.complete).map((i) => ({ i, v: cells[i]?.[step.step]?.points ?? 0 }))
    const best = pts.reduce((a, b) => (better(ctx, b.v, a.v) > 0 ? b : a), pts[0] ?? { i: 0, v: 0 })
    const tied = pts.filter((p) => p.v === best.v)
    if (tied.length === 1) {
      skins[best.i] = round2((skins[best.i] ?? 0) + pot)
      last = `${nameOf(ctx, ctx.sides[best.i]?.id)} takes ${fmt(pot)} on ${step.unit.label}`
      pot = 0
      contenders = everyone
    } else if (step.step === regulation - 1 && c.leftover === 'split') {
      tied.forEach((t) => (skins[t.i] = round2((skins[t.i] ?? 0) + pot / tied.length)))
      last = `Last ${fmt(pot)} split ${tied.length} ways`
      pot = 0
    } else if (step.step >= regulation - 1) {
      if (c.leftover === 'putt-off') {
        contenders = tied.map((t) => t.i)
        if (!c.carry) pot = round2(c.value * step.unit.multiplier)
      } else pot = 0
    } else {
      last = c.carry ? `${fmt(pot)} carrying over` : `${step.unit.label} pushed`
      if (!c.carry) pot = 0
    }
  }
  if (!next) over = true
  if (ctx.card.closed || active.size < 2) { over = true; next = null }
  const top = Math.max(...skins)
  const leaders = skins.filter((v) => v === top).length
  const winner = over && top > 0 && leaders === 1 ? (ctx.sides[skins.indexOf(top)]?.id ?? null) : null
  const inPlay = next && steps[played] ? pot : 0
  return {
    cardId: ctx.card.id,
    lines: ctx.sides.map((s, i): SideLine => ({
      sideId: s.id, score: skins[i] ?? 0, skins: skins[i] ?? 0, display: fmt(skins[i] ?? 0), sub: 'skins',
      cells: (cells[i] ?? []).slice(0, Math.max(regulation, played + (next ? 1 : 0))), complete: over,
      ...(over ? { place: 1 + skins.filter((v) => v > (skins[i] ?? 0)).length } : {}),
    })),
    headline: over ? (winner ? `${nameOf(ctx, winner)} wins with ${fmt(top)}` : 'Skins finished level') : `Playing for ${fmt(inPlay)}${last ? `. ${last}` : ''}`,
    started: cells.some((l) => l.some((x) => x.thrown > 0)),
    done: over, winner, next,
    progress: over ? 1 : Math.min(0.99, played / Math.max(1, regulation)),
  }
}
