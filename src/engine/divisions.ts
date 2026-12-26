import type { Folded } from './log'
import type { Side, Standing } from './types'

/** A side's division: the one its players share, or '' when they have none or differ. */
export function sideDivision(f: Pick<Folded, 'players'>, side: Side | undefined): string {
  const all = new Set((side?.playerIds ?? []).map((id) => f.players.get(id)?.division ?? ''))
  return all.size === 1 ? ([...all][0] ?? '') : ''
}

/** Numbers a part of the field from 1 again, keeping its order and ties. */
export const renumber = (rows: readonly Standing[]): Standing[] =>
  rows.map((s) => ({ ...s, place: 1 + rows.filter((x) => x.place < s.place).length, tied: rows.filter((x) => x.place === s.place).length > 1 }))
