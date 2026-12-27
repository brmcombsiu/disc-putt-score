import type { Attempt, Card, Cell, EventConfig, Side, SideLine, Turn } from '../types'
import { slotKey, type Folded } from '../log'
import { distanceAt, judge, maxAttempts, needsMore, round2, scoreLine, type Step } from '../scoring/units'

/** Everything a contest module needs to score one card. */
export interface CardCtx {
  f: Folded
  config: EventConfig
  card: Card
  sides: Side[]
  attemptsAt: (playerId: string, round: number, unitId: string) => Attempt[]
}

export function makeCtx(f: Folded, config: EventConfig, card: Card, sides: Side[]): CardCtx {
  return {
    f,
    config,
    card,
    sides,
    // Reads up to the first empty slot, so an entry voided mid-unit is asked for again.
    attemptsAt: (playerId, round, unitId) => {
      const out: Attempt[] = []
      for (;;) {
        const a = f.attempts.get(slotKey(config, { cardId: card.id, playerId, round, unitId, attempt: out.length }))
        if (!a) return out
        out.push(a)
      }
    },
  }
}

/** Steps for contests that walk the unit list. Repeats the list for as many rounds as asked. */
export function buildSteps(config: EventConfig, startUnit: number, rounds: number): Step[] {
  const { units } = config.structure
  const steps: Step[] = []
  for (let r = 0; r < rounds; r++)
    for (let i = 0; i < units.length; i++) {
      const unit = units[(i + startUnit) % units.length]
      if (unit) steps.push({ step: steps.length, round: r, unit, lastOfRound: i === units.length - 1 })
    }
  return steps
}

export const isActive = (ctx: CardCtx, playerId: string) => ctx.f.players.get(playerId)?.status !== 'withdrawn'
export const activePlayers = (ctx: CardCtx, side: Side) => side.playerIds.filter((p) => isActive(ctx, p))
export const isSideActive = (ctx: CardCtx, side: Side) => activePlayers(ctx, side).length > 0

export function playerCells(ctx: CardCtx, playerId: string, steps: Step[]): Cell[] {
  return scoreLine(ctx.config, steps, (s) => ctx.attemptsAt(playerId, s.round, s.unit.id))
}

/** Combines team-mates' cells into the side's line. */
export function sideCells(ctx: CardCtx, side: Side, steps: Step[]): Cell[] {
  const lines = side.playerIds.map((p) => ({ cells: playerCells(ctx, p, steps), active: isActive(ctx, p) }))
  if (lines.length === 1 && lines[0]) return lines[0].cells
  const low = ctx.config.ranking.direction === 'low'
  return steps.map((s, i) => {
    // Someone who left keeps the scores they already posted.
    const cells = lines.filter((l) => l.active || (l.cells[i]?.thrown ?? 0) > 0).map((l) => l.cells[i] as Cell)
    const thrown = cells.filter((c) => c.thrown > 0)
    const complete = cells.length > 0 && cells.every((c) => c.complete)
    let points = 0
    if (ctx.config.sides.combine === 'sum') points = cells.reduce((a, c) => a + c.points, 0)
    else if (thrown.length) {
      // A partner's unfinished low score isn't a score yet.
      const pool = low ? thrown.filter((c) => c.complete) : thrown
      if (pool.length) points = low ? Math.min(...pool.map((c) => c.points)) : Math.max(...pool.map((c) => c.points))
    }
    points = round2(points)
    return {
      step: s.step,
      round: s.round,
      unitId: s.unit.id,
      label: s.unit.label,
      points,
      text: thrown.length ? String(points) : '',
      complete,
      makes: cells.reduce((a, c) => a + c.makes, 0),
      thrown: cells.reduce((a, c) => a + c.thrown, 0),
      players: cells.length,
    }
  })
}

/** Next putt within one step, following turn order and lead-off rotation. */
export function nextInStep(ctx: CardCtx, step: Step, sides: Side[], prefer?: string): Turn | null {
  const { structure } = ctx.config
  // Interleave team-mates: A1 B1 A2 B2.
  const longest = Math.max(0, ...sides.map((s) => s.playerIds.length))
  let order: { side: Side; playerId: string }[] = []
  for (let i = 0; i < longest; i++)
    for (const side of sides) {
      const p = side.playerIds[i]
      if (p && isActive(ctx, p)) order.push({ side, playerId: p })
    }
  if (structure.leadOff === 'rotate' && order.length) {
    const k = step.step % order.length
    order = [...order.slice(k), ...order.slice(0, k)]
  }
  const open = order
    .map((o) => ({ ...o, putts: ctx.attemptsAt(o.playerId, step.round, step.unit.id).map((a) => judge(ctx.config, a)) }))
    .filter((o) => needsMore(ctx.config, step, o.putts))
  if (!open.length) return null
  let pick = open.find((o) => o.playerId === prefer)
  if (!pick) {
    const fewest = Math.min(...open.map((o) => o.putts.length))
    // Finish a visit already under way before starting the next player.
    pick = structure.turnOrder === 'attempt' ? open.find((o) => o.putts.length === fewest) : (open.find((o) => o.putts.length > 0) ?? open[0])
  }
  if (!pick) return null
  const feet = distanceAt(step.unit, step.round)
  return {
    playerId: pick.playerId,
    sideId: pick.side.id,
    round: step.round,
    unitId: step.unit.id,
    attempt: pick.putts.length,
    attemptsInUnit: Math.max(maxAttempts(ctx.config, { ...step, lastOfRound: step.lastOfRound && !!pick.putts[0]?.made }), pick.putts.length + 1),
    unitLabel: step.unit.label,
    ...(feet !== undefined ? { distanceFt: feet } : {}),
  }
}

export const emptyLine = (sideId: string): SideLine => ({ sideId, score: 0, display: '0', cells: [], complete: false })

export const nameOf = (ctx: CardCtx, sideId: string | undefined) => {
  const side = ctx.sides.find((s) => s.id === sideId)
  if (!side) return ''
  return side.name || side.playerIds.map((p) => ctx.f.players.get(p)?.name ?? '?').join(' & ')
}
