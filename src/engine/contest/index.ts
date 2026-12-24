import type { CardResult, ContestConfig } from '../types'
import type { CardCtx } from './context'
import { matchContest, raceContest, skinsContest } from './headToHead'
import { eliminationContest, progressionContest } from './party'
import { totalContest } from './total'

export type ContestModule = (ctx: CardCtx, preferPlayer?: string) => CardResult

/** Add a new mechanic by adding a config kind and one module here. */
export const contests: Record<ContestConfig['kind'], ContestModule> = {
  total: totalContest,
  race: raceContest,
  match: matchContest,
  skins: skinsContest,
  elimination: eliminationContest,
  progression: progressionContest,
}

/** Standings compare everyone in the event, rather than results within each card. */
export const isFieldContest = (c: ContestConfig) => c.kind === 'total'
/** Someone wins each card, so these can fill a bracket. */
export const isBracketable = (c: ContestConfig) => c.kind === 'race' || c.kind === 'match'
