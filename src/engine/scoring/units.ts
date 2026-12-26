import type { Attempt, BonusRule, Cell, EventConfig, StationOrHoleDef } from '../types'

/** How far this putt is in this round. */
export const distanceAt = (u: StationOrHoleDef | undefined, round: number): number | undefined => u?.roundFt?.[round] ?? u?.distanceFt

export interface Step {
  /** Position in the whole contest. */
  step: number
  round: number
  unit: StationOrHoleDef
  /** Last unit of its round: a bowling tenth frame. */
  lastOfRound: boolean
}

/** An attempt after the foot-fault rule has been applied. */
export interface Judged {
  made: boolean
  metal: boolean
  fault: boolean
}

export function judge(config: EventConfig, a: Attempt): Judged {
  const { fault, metalEnabled } = config.outcomes
  const faulted = a.fault && fault !== 'none'
  const wiped = faulted && fault !== 'penalty'
  return { made: a.outcome === 'make' && !wiped, metal: metalEnabled && a.outcome === 'metal' && !wiped, fault: faulted }
}

const unitZeroed = (config: EventConfig, putts: Judged[]) => config.outcomes.fault === 'zero-unit' && putts.some((p) => p.fault)
const penalties = (config: EventConfig, putts: Judged[]) =>
  config.outcomes.fault === 'penalty' ? putts.filter((p) => p.fault).length * config.outcomes.faultPenalty : 0

/** The most putts this unit could take. */
export function maxAttempts(config: EventConfig, step: Step): number {
  const s = config.scorer
  if (s.kind === 'bowling') return step.lastOfRound && s.variant === 'rollover' ? 3 : 2
  if (s.kind === 'strokes') return s.maxStrokes
  return step.unit.attempts
}

/** Whether the player still has putts to throw here. */
export function needsMore(config: EventConfig, step: Step, putts: Judged[]): boolean {
  if (unitZeroed(config, putts)) return false
  const n = putts.length
  const s = config.scorer
  if (s.kind === 'strokes') return n < s.maxStrokes && !putts.some((p) => p.made)
  if (s.kind === 'bowling') {
    const strike = !!putts[0]?.made
    if (s.variant === 'rollover' && step.lastOfRound) return n < 2 || (n < 3 && (strike || !!putts[1]?.made))
    return n < 1 || (n < 2 && !strike)
  }
  return n < step.unit.attempts
}

function bonusHits(rule: BonusRule, putts: Judged[], complete: boolean, streakAwards: number): number {
  const makes = putts.filter((p) => p.made).length
  switch (rule.when) {
    case 'all-made':
      return complete && makes > 0 && makes === putts.length ? 1 : 0
    case 'none-made':
      return complete && makes === 0 ? 1 : 0
    case 'first-made':
      return putts[0]?.made ? 1 : 0
    case 'last-made':
      return complete && putts[putts.length - 1]?.made ? 1 : 0
    case 'first-and-last':
      return complete && putts[0]?.made && putts[putts.length - 1]?.made ? 1 : 0
    case 'makes-at-least':
      return makes >= (rule.n ?? 1) ? 1 : 0
    case 'every-n-in-a-row':
      return streakAwards
  }
}

const PINS = 10

interface Frame {
  balls: number[]
  strike: boolean
  spare: boolean
}

function toFrame(config: EventConfig, step: Step, putts: Judged[]): Frame {
  if (config.scorer.kind !== 'bowling') throw new Error('not a bowling scorer')
  const { metalPins, variant } = config.scorer
  // A zeroed frame counts as two gutter balls, so it adds nothing to an earlier strike or spare.
  if (unitZeroed(config, putts)) return { balls: [0, 0], strike: false, spare: false }
  const balls: number[] = []
  let standing = PINS
  for (const p of putts) {
    const down = p.made ? standing : p.metal ? Math.min(metalPins, standing) : 0
    balls.push(down)
    standing -= down
    // Tenth frame: the rack resets after a strike or spare.
    if (variant === 'rollover' && step.lastOfRound && standing === 0) standing = PINS
  }
  const strike = !!putts[0]?.made
  return { balls, strike, spare: !strike && !!putts[1]?.made }
}

function frameText(putts: Judged[], zeroed: boolean): string {
  if (zeroed) return 'F'
  let text = ''
  let fresh = true
  for (const p of putts) {
    if (p.made) {
      text += fresh ? 'X' : '/'
      fresh = true
    } else {
      text += p.metal ? 'm' : '–'
      fresh = !fresh
    }
  }
  return text
}

/** Scores one player's line across every step, including effects that cross units (rollover, streaks). */
export function scoreLine(config: EventConfig, steps: Step[], attemptsAt: (s: Step) => Attempt[]): Cell[] {
  const s = config.scorer
  const line = steps.map((step) => {
    const putts = attemptsAt(step).map((a) => judge(config, a))
    return { step, putts, zeroed: unitZeroed(config, putts), complete: !needsMore(config, step, putts) }
  })
  const frames = s.kind === 'bowling' ? line.map((l) => toFrame(config, l.step, l.putts)) : []

  // Streak bonuses run across units; the nth make in a row pays where it lands.
  const streakRules = config.bonuses.filter((b) => b.when === 'every-n-in-a-row')
  const runs = new Map(streakRules.map((r) => [r.id, 0]))

  return line.map(({ step, putts, zeroed, complete }, i) => {
    const makes = putts.filter((p) => p.made).length
    let base: number
    let text = ''

    if (s.kind === 'points') {
      base = putts.reduce((sum, p, j) => {
        const weight = s.attemptValues?.[j] ?? 1
        return sum + weight * (p.made ? config.outcomes.make : p.metal ? config.outcomes.metal : config.outcomes.miss)
      }, 0)
      base *= step.unit.multiplier
    } else if (s.kind === 'table') {
      base = putts.length ? (s.pointsByMakes[Math.min(makes, s.pointsByMakes.length - 1)] ?? 0) : 0
      if (config.outcomes.metalEnabled) base += putts.filter((p) => p.metal).length * config.outcomes.metal
      base *= step.unit.multiplier
    } else if (s.kind === 'strokes') {
      base = putts.length
    } else {
      const frame = frames[i] as Frame
      const pins = frame.balls.reduce((a, b) => a + b, 0)
      if (s.variant === 'flat') base = frame.strike ? s.strike : frame.spare ? s.spare : pins
      else {
        base = pins
        if (!step.lastOfRound && (frame.strike || frame.spare)) {
          const nextBalls: number[] = []
          for (let j = i + 1; j < line.length && line[j]?.step.round === step.round && nextBalls.length < 2; j++) nextBalls.push(...(frames[j] as Frame).balls)
          base += nextBalls.slice(0, frame.strike ? 2 : 1).reduce((a, b) => a + b, 0)
        }
      }
      base *= step.unit.multiplier
      text = frameText(putts, zeroed)
    }

    const awards = new Map<string, number>()
    for (const r of streakRules) {
      let run = runs.get(r.id) ?? 0
      let hit = 0
      for (const p of putts) {
        run = p.made ? run + 1 : 0
        if (run > 0 && run % Math.max(1, r.n ?? 3) === 0) hit++
      }
      runs.set(r.id, run)
      awards.set(r.id, hit)
    }

    let points = base
    for (const mode of ['multiply', 'add'] as const) {
      for (const rule of config.bonuses) {
        if (rule.op !== mode) continue
        const hits = bonusHits(rule, putts, complete, awards.get(rule.id) ?? 0)
        if (!hits) continue
        if (mode === 'multiply') points *= rule.value ** hits
        else points += rule.value * hits * (rule.scaled ? step.unit.multiplier : 1)
      }
    }
    points += s.kind === 'strokes' ? penalties(config, putts) : -penalties(config, putts)
    if (zeroed) points = 0
    if (config.unitCap !== undefined) points = Math.min(points, config.unitCap)
    points = round2(points)

    return { step: step.step, round: step.round, unitId: step.unit.id, label: step.unit.label, points, text: text || (putts.length ? fmt(points) : ''), complete, makes, thrown: putts.length }
  })
}

export const round2 = (n: number) => Math.round(n * 100) / 100
export const fmt = (n: number) => String(round2(n))
export const fmtToPar = (n: number) => (n === 0 ? 'E' : n > 0 ? `+${fmt(n)}` : fmt(n))
