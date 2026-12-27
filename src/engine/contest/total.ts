import type { CardResult, Cell, SideLine, Turn } from '../types'
import { fmt, fmtToPar, round2 } from '../scoring/units'
import { buildSteps, isSideActive, nextInStep, sideCells, type CardCtx } from './context'

export function sideHandicap(ctx: CardCtx, playerIds: string[]): number {
  const { handicap, handicapPercent } = ctx.config.ranking
  if (handicap === 'gross') return 0
  const total = playerIds.reduce((a, p) => a + (ctx.f.players.get(p)?.handicap ?? 0), 0)
  const shared = ctx.config.sides.combine === 'best' ? total / Math.max(1, playerIds.length) : total
  return round2((shared * handicapPercent) / 100)
}

const withExtra = (text: string, extra: number) => (extra ? [text, `${extra > 0 ? '+' : ''}${fmt(extra)} adjusted`].filter(Boolean).join(', ') : text)

/** Everyone plays the full layout; totals decide it. */
export function totalContest(ctx: CardCtx, prefer?: string): CardResult {
  const { config, card } = ctx
  const steps = buildSteps(config, card.startUnit, config.structure.rounds)
  const strokes = config.scorer.kind === 'strokes'
  const hasPar = strokes && config.structure.units.every((u) => u.par !== undefined)

  const lines = ctx.sides.map((side): SideLine => {
    const cells = sideCells(ctx, side, steps)
    const complete = cells.length > 0 && cells.every((c) => c.complete)
    const counted = strokes ? cells.filter((c) => c.complete) : cells
    const gross = counted.reduce((a, c) => a + c.points, 0)
    const hcp = sideHandicap(ctx, side.playerIds)
    const extra = round2(ctx.f.adjusts.reduce((a, x) => a + (side.playerIds.includes(x.playerId) ? x.points : 0), 0))
    const more = extra ? { extra } : {}
    if (strokes) {
      const people = (c: Cell) => (config.sides.combine === 'sum' ? (c.players ?? 1) : 1)
      const par = hasPar ? counted.reduce((a, c) => a + (steps[c.step]?.unit.par ?? 0) * people(c), 0) : 0
      const score = round2(gross - par - hcp + extra)
      return { sideId: side.id, score, display: hasPar ? fmtToPar(score) : fmt(score), sub: withExtra(hcp ? `${fmt(gross)} gross, ${fmt(hcp)} hcp` : hasPar ? `${fmt(gross)} putts` : '', extra), cells, complete, ...more }
    }
    const score = round2(gross + hcp + extra)
    return { sideId: side.id, score, display: fmt(score), sub: withExtra(hcp ? `${fmt(gross)} + ${fmt(hcp)} hcp` : '', extra), cells, complete, ...more }
  })

  let next: Turn | null = null
  const playing = ctx.sides.filter((s) => isSideActive(ctx, s))
  if (!card.closed) for (const s of steps) if ((next = nextInStep(ctx, s, playing, prefer))) break

  const all = lines.flatMap((l) => (playing.some((p) => p.id === l.sideId) ? l.cells : []))
  const doneCells = all.filter((c) => c.complete).length
  const done = playing.length > 0 && !next
  return {
    cardId: card.id,
    lines,
    headline: done ? 'Card complete' : next ? `Next: ${next.unitLabel}` : '',
    started: lines.some((l) => l.cells.some((c) => c.thrown > 0)),
    done,
    winner: null,
    next,
    progress: all.length ? doneCells / all.length : 0,
  }
}
