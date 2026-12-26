import type { EventConfig } from './types'
import { isBracketable } from './contest'

/** Plain-language problems that would make a format unplayable or unfair. Empty means good to go. */
export function validateConfig(c: EventConfig): string[] {
  const out: string[] = []
  const { units, rounds, unitName } = c.structure
  const finite = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
  const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max
  if (!c.name.trim()) out.push('Give the format a name.')
  if (!units.length || units.length > 36) out.push(`Use between 1 and 36 ${unitName}s.`)
  if (new Set(units.map((u) => u.id)).size !== units.length) out.push(`Two ${unitName}s share the same ID.`)
  if (!whole(rounds, 1, 20)) out.push('Rounds must be between 1 and 20.')
  if (c.structure.roundNames !== undefined && !(Array.isArray(c.structure.roundNames) && c.structure.roundNames.length <= 20 && c.structure.roundNames.every((n) => typeof n === 'string' && n.length <= 40))) out.push('Round names must be 40 letters or fewer.')
  for (const u of units) {
    if (!whole(u.attempts, 1, 20)) out.push(`${u.label}: putts must be between 1 and 20.`)
    if (!finite(u.multiplier, 0, 100)) out.push(`${u.label}: multiplier must be between 0 and 100.`)
    if (u.distanceFt !== undefined && !finite(u.distanceFt, 1, 200)) out.push(`${u.label}: distance must be between 1 and 200 ft.`)
    if (u.roundFt !== undefined && !(Array.isArray(u.roundFt) && u.roundFt.length <= 20 && u.roundFt.every((n) => n === null || finite(n, 1, 200)))) out.push(`${u.label}: each round’s distance must be between 1 and 200 ft.`)
    if (u.par !== undefined && !finite(u.par, 1, 20)) out.push(`${u.label}: par must be between 1 and 20.`)
  }
  for (const [k, v] of Object.entries({ make: c.outcomes.make, miss: c.outcomes.miss, metal: c.outcomes.metal, 'foot fault': c.outcomes.faultPenalty })) if (!finite(v, -1000, 1000)) out.push(`Enter a number of points for ${k}.`)
  const s = c.scorer
  if (s.kind === 'table' && (!s.pointsByMakes.length || !s.pointsByMakes.every((n) => finite(n, -1000, 1000)))) out.push('Fill in the points-by-makes table.')
  if (s.kind === 'points' && s.attemptValues?.some((n) => !finite(n, -1000, 1000))) out.push('Putt weights must be numbers.')
  if (s.kind === 'bowling' && (!finite(s.metalPins, 0, 9) || !finite(s.strike, 0, 1000) || !finite(s.spare, 0, 1000))) out.push('Metal can knock down 0 to 9 pins, and strikes and spares need points.')
  if (s.kind === 'strokes') {
    if (!whole(s.maxStrokes, 1, 20)) out.push('Max putts per hole must be between 1 and 20.')
    if (c.ranking.direction !== 'low') out.push('Stroke scoring needs the lowest score to win.')
    if (c.outcomes.fault === 'zero-unit') out.push('Zeroing a hole would reward a foot fault in stroke play. Use a penalty stroke instead.')
    if (c.contest.kind === 'race') out.push('Stroke scoring does not work with a race to a target.')
    if (c.unitCap !== undefined && c.unitCap < 1) out.push('The cap must be at least 1.')
  } else if (c.ranking.direction !== 'high') out.push('Point formats need the highest score to win.')
  for (const b of c.bonuses) {
    if (!finite(b.value, -1000, 1000)) out.push(`${b.label || 'Bonus'}: enter a value.`)
    if ((b.when === 'makes-at-least' || b.when === 'every-n-in-a-row') && !whole(b.n ?? 0, 1, 50)) out.push(`${b.label || 'Bonus'}: enter how many makes it needs.`)
  }
  const k = c.contest
  if (k.kind === 'race') {
    if (!finite(k.target, 1, 10000)) out.push('The race needs a target of at least 1.')
    if (!whole(k.maxInnings, 1, 200)) out.push('Set an inning limit between 1 and 200.')
    if (!finite(k.winBy, 1, 100)) out.push('Win-by must be at least 1.')
    if (k.overshoot === 'bust' && k.winBy > 1) out.push('Win-by-2 and going back on a bust cannot be used together.')
    if (k.overshoot === 'bust' && !(k.bustTo >= 0 && k.bustTo < k.target)) out.push('The bust score must be below the target.')
  }
  if (k.kind === 'skins' && !finite(k.value, 0.01, 10000)) out.push('A skin needs a value.')
  if (k.kind === 'elimination' && !(k.letters.length >= 1 && k.letters.length <= 12)) out.push('Use a word of 1 to 12 letters.')
  if (k.kind === 'progression' && (!whole(k.puttsPerTurn, 1, 10) || !whole(k.maxTurns, 1, 500))) out.push('Set 1 to 10 putts per turn and a turn limit up to 500.')
  if (!whole(c.sides.size, 1, 6)) out.push('Team size must be between 1 and 6.')
  if (!finite(c.ranking.handicapPercent, 0, 200)) out.push('Handicap percent must be between 0 and 200.')
  if (c.ranking.handicap === 'net' && k.kind !== 'total' && k.kind !== 'race') out.push('Handicaps apply to total-score and race formats only.')
  if (c.ranking.tiebreakers.includes('head-to-head') && !isBracketable(k)) out.push('Head-to-head only breaks ties in race and match play.')
  return out
}

/** Shape check for formats arriving from files, links or other devices. */
export function isEventConfig(x: unknown): x is EventConfig {
  if (typeof x !== 'object' || x === null) return false
  const c = x as Partial<EventConfig>
  const kinds = { scorer: ['points', 'table', 'bowling', 'strokes'], contest: ['total', 'race', 'match', 'skins', 'elimination', 'progression'] }
  if (c.schema !== 1 || typeof c.id !== 'string' || typeof c.name !== 'string' || !c.structure || !Array.isArray(c.structure.units) || !c.outcomes || !Array.isArray(c.bonuses) || !c.sides || !c.ranking) return false
  if (!c.scorer || !kinds.scorer.includes(c.scorer.kind) || !c.contest || !kinds.contest.includes(c.contest.kind) || !Array.isArray(c.ranking.tiebreakers)) return false
  if (!c.structure.units.every((u) => typeof u?.id === 'string' && typeof u.label === 'string')) return false
  try {
    return validateConfig(c as EventConfig).length === 0
  } catch {
    return false
  }
}
