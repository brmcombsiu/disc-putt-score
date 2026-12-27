import type { EventConfig, StationOrHoleDef } from '../engine/types'

/** Formats are data. Adding one here needs no engine change. */

const unit = (id: string, label: string, over: Partial<StationOrHoleDef> = {}): StationOrHoleDef => ({ id, label, multiplier: 1, attempts: 1, ...over })
const range = <T,>(n: number, fn: (i: number) => T) => Array.from({ length: n }, (_, i) => fn(i))

const base: Omit<EventConfig, 'id' | 'name' | 'summary' | 'structure'> = {
  schema: 1,
  outcomes: { make: 1, miss: 0, metal: 0, metalEnabled: false, fault: 'none', faultPenalty: 1 },
  scorer: { kind: 'points' },
  bonuses: [],
  contest: { kind: 'total' },
  sides: { size: 1, combine: 'sum' },
  ranking: { direction: 'high', handicap: 'gross', handicapPercent: 100, tiebreakers: ['longest-distance', 'most-makes', 'countback'] },
}

const ladder: EventConfig = {
  ...base,
  id: 'ladder',
  name: '5-Station Ladder',
  summary: 'Five putts from five distances. Farther makes are worth more.',
  structure: {
    unitName: 'station', rounds: 1, turnOrder: 'player', leadOff: 'rotate',
    units: [15, 20, 25, 30, 35].map((d, i) => unit(`s${i + 1}`, `Station ${i + 1}`, { distanceFt: d, multiplier: i + 1, attempts: 5 })),
  },
}

/** Distances are left blank because the course is set each week. */
const twoRounds: EventConfig = {
  ...base,
  id: 'tworounds',
  name: '12-Station Short and Long',
  summary: 'Two putts at every station from short, then again from long. Each make is a point.',
  structure: { unitName: 'station', rounds: 2, roundNames: ['Short putts', 'Long putts'], turnOrder: 'player', leadOff: 'rotate', units: range(12, (i) => unit(`s${i + 1}`, `Station ${i + 1}`, { attempts: 2 })) },
  ranking: { ...base.ranking, tiebreakers: [] },
}

const bowling: EventConfig = {
  ...base,
  id: 'bowling',
  name: '10-Frame Bowling',
  summary: 'Two putts a frame. First putt in is a strike, second is a spare.',
  structure: { unitName: 'frame', rounds: 1, turnOrder: 'player', leadOff: 'fixed', units: range(10, (i) => unit(`f${i + 1}`, `Frame ${i + 1}`, { distanceFt: 25, attempts: 2 })) },
  scorer: { kind: 'bowling', variant: 'rollover', strike: 10, spare: 5, metalPins: 0 },
  ranking: { ...base.ranking, tiebreakers: ['first-putts', 'countback'] },
}

const race: EventConfig = {
  ...base,
  id: 'race',
  name: 'Lane Match to 21',
  summary: 'Head to head. Matching makes cancel out. First to 21 wins.',
  structure: { unitName: 'inning', rounds: 1, turnOrder: 'player', leadOff: 'rotate', units: [unit('lane', 'Lane', { distanceFt: 25, attempts: 4 })] },
  contest: { kind: 'race', target: 21, cancellation: true, winBy: 1, overshoot: 'allow', bustTo: 15, maxInnings: 50 },
  ranking: { ...base.ranking, tiebreakers: ['head-to-head', 'point-diff', 'most-makes'] },
}

const skins: EventConfig = {
  ...base,
  id: 'skins',
  name: 'Skins',
  summary: 'Win a hole outright to take the skin. Ties carry over.',
  structure: { unitName: 'hole', rounds: 1, turnOrder: 'player', leadOff: 'rotate', units: range(9, (i) => unit(`h${i + 1}`, `Hole ${i + 1}`, { distanceFt: 20 + (i % 3) * 5, attempts: 3 })) },
  contest: { kind: 'skins', value: 1, carry: true, leftover: 'putt-off' },
  ranking: { ...base.ranking, tiebreakers: ['most-makes'] },
}

const stroke: EventConfig = {
  ...base,
  id: 'stroke',
  name: 'Stroke Play',
  summary: 'Putt until it drops. Fewest putts over nine holes wins.',
  structure: { unitName: 'hole', rounds: 1, turnOrder: 'player', leadOff: 'rotate', units: range(9, (i) => unit(`h${i + 1}`, `Hole ${i + 1}`, { distanceFt: 20 + (i % 4) * 5, par: 2 })) },
  scorer: { kind: 'strokes', maxStrokes: 5 },
  ranking: { direction: 'low', handicap: 'gross', handicapPercent: 100, tiebreakers: ['countback'] },
}

const matchPlay: EventConfig = {
  ...skins,
  id: 'match',
  name: 'Match Play',
  summary: 'Head to head, hole by hole. Ends when the lead can’t be caught.',
  contest: { kind: 'match', tie: 'sudden-death' },
  ranking: { ...base.ranking, tiebreakers: ['head-to-head', 'point-diff', 'most-makes'] },
}

const putt: EventConfig = {
  ...base,
  id: 'putt',
  name: 'P-U-T-T',
  summary: 'Call a putt and make it. Everyone who can’t match it gets a letter.',
  structure: { unitName: 'shot', rounds: 1, turnOrder: 'player', leadOff: 'fixed', units: [unit('any', 'Any spot')] },
  contest: { kind: 'elimination', style: 'caller', letters: 'PUTT', callerKeeps: true },
  ranking: { ...base.ranking, tiebreakers: [] },
}

const world: EventConfig = {
  ...base,
  id: 'world',
  name: 'Around the World',
  summary: 'Make it to move on. First one all the way around wins.',
  structure: { unitName: 'spot', rounds: 1, turnOrder: 'player', leadOff: 'fixed', units: range(8, (i) => unit(`p${i + 1}`, `Spot ${i + 1}`, { distanceFt: 20 })) },
  contest: { kind: 'progression', puttsPerTurn: 2, continueOnMake: false, onMiss: 'stay', maxTurns: 100 },
  ranking: { ...base.ranking, tiebreakers: [] },
}

const ring: EventConfig = {
  ...base,
  id: 'ring',
  name: 'Ring of Fire',
  summary: 'Everyone putts at once. If anyone makes it, the misses are out.',
  structure: { unitName: 'ring', rounds: 1, turnOrder: 'attempt', leadOff: 'fixed', units: [20, 25, 30, 35].map((d, i) => unit(`r${i + 1}`, `Ring ${i + 1}`, { distanceFt: d })) },
  contest: { kind: 'elimination', style: 'field', letters: 'X', callerKeeps: false },
  ranking: { ...base.ranking, tiebreakers: [] },
}

const doubles: EventConfig = {
  ...ladder,
  id: 'doubles',
  name: 'Doubles Ladder',
  summary: 'The five-station ladder in pairs. Partners’ points add up.',
  sides: { size: 2, combine: 'sum' },
}

const medal18: EventConfig = {
  ...stroke,
  id: 'medal18',
  name: '18-Hole Net Medal',
  summary: 'Eighteen holes of stroke play with handicaps taken off.',
  structure: { ...stroke.structure, units: range(18, (i) => unit(`h${i + 1}`, `Hole ${i + 1}`, { distanceFt: 20 + (i % 4) * 5, par: 2 })) },
  ranking: { ...stroke.ranking, handicap: 'net' },
}

const sweep: EventConfig = {
  ...ladder,
  id: 'sweep',
  name: 'Sweep Ladder',
  summary: 'Ladder with extra points for first putt, last putt and a clean sweep.',
  outcomes: { ...base.outcomes, metalEnabled: true, metal: 0.5 },
  bonuses: [
    { id: 'first', label: 'First putt in', when: 'first-made', op: 'add', value: 1 },
    { id: 'last', label: 'Last putt in', when: 'last-made', op: 'add', value: 1 },
    { id: 'all', label: 'Sweep', when: 'all-made', op: 'add', value: 2, scaled: true },
  ],
}

export const FEATURED: readonly EventConfig[] = [ladder, bowling, race, skins, stroke]
export const MORE: readonly EventConfig[] = [twoRounds, doubles, sweep, matchPlay, medal18]
export const PARTY: readonly EventConfig[] = [putt, world, ring]
export const PRESETS: readonly EventConfig[] = [...FEATURED, ...MORE, ...PARTY]

export const findPreset = (id: string) => PRESETS.find((p) => p.id === id)
