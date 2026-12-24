/**
 * Core vocabulary of the scoring engine.
 *
 * A format is an EventConfig: independent, serialisable parts (structure, outcomes, unit
 * scorer, bonuses, contest, sides, ranking) that combine freely. No code branches on a
 * preset's name; every branch is on a declared rule.
 */

export type Outcome = 'make' | 'miss' | 'metal'

export interface StationOrHoleDef {
  id: string
  label: string
  distanceFt?: number
  /** Multiplies the unit's putt points. */
  multiplier: number
  /** Putts each player throws here (ignored by the bowling and strokes scorers). */
  attempts: number
  /** Used by the strokes scorer. */
  par?: number
}

export interface StructureConfig {
  unitName: string
  units: StationOrHoleDef[]
  /** How many times the full list of units is played. Open-ended contests treat this as unused. */
  rounds: number
  /** 'player': finish all putts, then pass. 'attempt': one putt each, rotating. */
  turnOrder: 'player' | 'attempt'
  leadOff: 'fixed' | 'rotate'
}

export type FaultRule = 'none' | 'zero-attempt' | 'zero-unit' | 'penalty'

export interface OutcomeConfig {
  make: number
  miss: number
  metal: number
  metalEnabled: boolean
  fault: FaultRule
  /** Points taken off (or strokes added) per fault when fault is 'penalty'. */
  faultPenalty: number
}

export type ScorerConfig =
  /** Sum of outcome points; attemptValues optionally weights each putt by its position. */
  | { kind: 'points'; attemptValues?: number[] }
  /** Points looked up by number of makes, e.g. [0, 1, 2, 4, 6, 10]. */
  | { kind: 'table'; pointsByMakes: number[] }
  | { kind: 'bowling'; variant: 'rollover' | 'flat'; strike: number; spare: number; metalPins: number }
  /** Putt until it drops. Reaching maxStrokes without a make scores maxStrokes. */
  | { kind: 'strokes'; maxStrokes: number }

export type BonusCondition =
  | 'all-made'
  | 'none-made'
  | 'first-made'
  | 'last-made'
  | 'first-and-last'
  | 'makes-at-least'
  | 'every-n-in-a-row'

export interface BonusRule {
  id: string
  label: string
  when: BonusCondition
  n?: number
  op: 'add' | 'multiply'
  value: number
  /** Scale an added bonus by the unit's multiplier. */
  scaled?: boolean
}

export type ContestConfig =
  | { kind: 'total' }
  | {
      kind: 'race'
      target: number
      cancellation: boolean
      winBy: number
      /** 'bust' sends a side that passes the target back to bustTo. */
      overshoot: 'allow' | 'bust'
      bustTo: number
      maxInnings: number
    }
  | { kind: 'match'; tie: 'halve' | 'sudden-death' }
  | { kind: 'skins'; value: number; carry: boolean; leftover: 'push' | 'split' | 'putt-off' }
  | {
      kind: 'elimination'
      /** 'caller': match the leader's make (HORSE). 'field': everyone putts, missers pay when someone makes. */
      style: 'caller' | 'field'
      /** One letter per life. */
      letters: string
      /** 'caller' only: keep calling after a make. */
      callerKeeps: boolean
    }
  | {
      kind: 'progression'
      puttsPerTurn: number
      /** Keep putting for as long as you make them. */
      continueOnMake: boolean
      /** What happens after a turn without a make. */
      onMiss: 'stay' | 'back-one' | 'restart'
      maxTurns: number
    }

export interface SidesConfig {
  size: number
  combine: 'sum' | 'best'
}

export type Tiebreaker =
  | 'countback'
  | 'longest-distance'
  | 'most-makes'
  | 'first-putts'
  | 'best-unit'
  | 'longest-streak'
  | 'head-to-head'
  | 'point-diff'

export interface RankingConfig {
  direction: 'high' | 'low'
  handicap: 'gross' | 'net'
  handicapPercent: number
  tiebreakers: Tiebreaker[]
}

export interface EventConfig {
  schema: 1
  id: string
  name: string
  summary: string
  structure: StructureConfig
  outcomes: OutcomeConfig
  scorer: ScorerConfig
  bonuses: BonusRule[]
  /** Highest score one player can post on one unit. */
  unitCap?: number
  contest: ContestConfig
  sides: SidesConfig
  ranking: RankingConfig
}

// ---------------------------------------------------------------- event log

export interface Player {
  id: string
  name: string
  handicap: number
  division?: string
  status: 'active' | 'withdrawn'
}

export interface Side {
  id: string
  name?: string
  playerIds: string[]
}

export interface Card {
  id: string
  label: string
  sideIds: string[]
  /** Shotgun start: index of the first unit played each round. */
  startUnit: number
  pool?: string
  bracketMatchId?: string
  closed?: boolean
}

export interface PayoutConfig {
  buyInCents: number
  addedCents: number
  /** Kept by the club, per entry. */
  feeCents: number
  /** Percent of the purse by finishing place. */
  percents: number[]
}

export interface EventMeta {
  name: string
  date: string
  kind: 'league' | 'casual' | 'tournament'
  season?: SeasonConfig
}

export interface SeasonConfig {
  id: string
  name: string
  /** Points for 1st, 2nd, ... */
  points: number[]
  /** Points for anyone who finishes outside the table. */
  participation: number
  /** Only the best N weeks count; 0 counts all. */
  bestOf: number
}

export interface SlotRef {
  cardId: string
  playerId: string
  round: number
  unitId: string
  attempt: number
}

export interface AttemptBody extends SlotRef {
  t: 'attempt'
  outcome: Outcome
  fault?: boolean
  /** Entries this one knowingly replaces. Unrelated entries in one slot are a conflict. */
  replaces?: string[]
  /** Taps recorded together (Sweep) and undone together. */
  batch?: string
  reason?: string
}

export interface BracketConfig {
  kind: 'single' | 'double'
  seeds: string[]
}

export type EventBody =
  | { t: 'created'; meta: EventMeta; config: EventConfig }
  | { t: 'meta'; patch: Partial<EventMeta> }
  | { t: 'config'; config: EventConfig; reason: string }
  | { t: 'player'; player: Player }
  | { t: 'side'; side: Side }
  | { t: 'side-removed'; sideId: string }
  | { t: 'card'; card: Card }
  | { t: 'card-removed'; cardId: string }
  | AttemptBody
  | { t: 'void'; targets: string[]; reason?: string }
  | { t: 'tiebreak'; sideIds: string[] }
  | { t: 'payout'; payout: PayoutConfig }
  | { t: 'bracket'; bracket: BracketConfig | null }
  | { t: 'bracket-result'; matchId: string; winner: string | null; reason?: string }
  | { t: 'finalized' }
  | { t: 'reopened'; reason: string }
  | { t: 'note'; text: string }

/** Append-only log entry. Entries are never edited or deleted, only superseded by later ones. */
export interface LogEvent {
  id: string
  eventId: string
  /** One writer per app session; `seq` counts up from 1 without gaps. */
  writer: string
  seq: number
  /** Logical clock: greater than everything the writer had seen. */
  lamport: number
  /** Wall clock, for display only. Never used for ordering. */
  at: number
  by: string
  body: EventBody
  sig?: string
}

export type AttemptEvent = LogEvent & { body: AttemptBody }

// ---------------------------------------------------------------- derived state

export interface Attempt {
  outcome: Outcome
  fault: boolean
  eventId: string
  by: string
  at: number
}

export interface Conflict {
  key: string
  slot: SlotRef
  candidates: AttemptEvent[]
  winner: string
}

export interface Turn {
  playerId: string
  sideId: string
  round: number
  unitId: string
  attempt: number
  /** Putts expected in this visit, for the pips and Sweep. */
  attemptsInUnit: number
  unitLabel: string
  distanceFt?: number
  prompt?: string
}

export interface Cell {
  step: number
  round: number
  unitId: string
  label: string
  points: number
  /** What to print in the scorecard, e.g. "X" for a strike. */
  text: string
  complete: boolean
  makes: number
  thrown: number
  /** Team-mates counted in this cell (absent for one player). */
  players?: number
}

export interface PlayerStats {
  makes: number
  thrown: number
  firstMakes: number
  firstThrown: number
  metal: number
  faults: number
  bestStreak: number
  byDistance: Record<number, { makes: number; thrown: number }>
}

export interface SideLine {
  sideId: string
  score: number
  display: string
  sub?: string
  cells: Cell[]
  complete: boolean
  out?: boolean
  /** 1-based finish within the card, for contests decided on the card. */
  place?: number
  skins?: number
}

export interface CardResult {
  cardId: string
  lines: SideLine[]
  headline: string
  started: boolean
  done: boolean
  /** null: tied or undecided. */
  winner: string | null
  next: Turn | null
  progress: number
}

export interface Standing {
  sideId: string
  name: string
  place: number
  tied: boolean
  score: number
  display: string
  sub?: string
  thru: number
  started: boolean
  complete: boolean
  withdrawn: boolean
  /** Which tiebreaker separated this side from the one above, if any. */
  decidedBy?: string
}
