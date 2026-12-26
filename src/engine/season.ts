import type { SeasonConfig, Side, Standing } from './types'
import { renumber } from './divisions'
import { round2 } from './scoring/units'

export interface SeasonWeek { eventId: string; name: string; date: string; standings: Standing[]; sides: ReadonlyMap<string, Side>; divisionOf?: (sideId: string) => string }
export interface SeasonRow { playerId: string; total: number; place: number; tied: boolean; weeks: { eventId: string; points: number; place: number; counted: boolean }[]; wins: number }

export const DEFAULT_SEASON_POINTS = [25, 20, 16, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2]

/** Tied finishers share the average of the places they cover. */
export function weekPoints(standings: readonly Standing[], cfg: Pick<SeasonConfig, 'points' | 'participation'>): Map<string, number> {
  const out = new Map<string, number>()
  const at = (place: number) => Math.max(cfg.points[place - 1] ?? 0, cfg.participation)
  for (const s of standings) {
    // Checked in but never putted: no points, not even for showing up.
    if (!s.started) continue
    if (s.withdrawn) { out.set(s.sideId, cfg.participation); continue }
    const n = standings.filter((x) => x.place === s.place && !x.withdrawn && x.started).length
    let sum = 0
    for (let i = 0; i < n; i++) sum += at(s.place + i)
    out.set(s.sideId, round2(sum / n))
  }
  return out
}

/** Divisions seen this season, named ones first. */
export const seasonDivisions = (weeks: readonly SeasonWeek[]): string[] =>
  [...new Set(weeks.flatMap((w) => w.standings.filter((s) => s.started).map((s) => w.divisionOf?.(s.sideId) ?? '')))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b))

/** Team-mates each earn their side's points. With a division, only its players count and they're placed among themselves. */
export function seasonStandings(all: readonly SeasonWeek[], cfg: SeasonConfig, division?: string): SeasonRow[] {
  const weeks = division === undefined ? all : all.map((w) => ({ ...w, standings: renumber(w.standings.filter((s) => (w.divisionOf?.(s.sideId) ?? '') === division)) }))
  const rows = new Map<string, SeasonRow>()
  for (const w of [...weeks].sort((a, b) => a.date.localeCompare(b.date))) {
    const pts = weekPoints(w.standings, cfg)
    for (const s of w.standings.filter((x) => x.started))
      for (const playerId of w.sides.get(s.sideId)?.playerIds ?? []) {
        let row = rows.get(playerId)
        if (!row) rows.set(playerId, (row = { playerId, total: 0, place: 0, tied: false, weeks: [], wins: 0 }))
        row.weeks.push({ eventId: w.eventId, points: pts.get(s.sideId) ?? 0, place: s.place, counted: true })
        if (s.place === 1 && !s.withdrawn) row.wins++
      }
  }
  const list = [...rows.values()]
  for (const row of list) {
    if (cfg.bestOf > 0 && row.weeks.length > cfg.bestOf) {
      const keep = new Set([...row.weeks].sort((a, b) => b.points - a.points).slice(0, cfg.bestOf))
      for (const w of row.weeks) w.counted = keep.has(w)
    }
    row.total = round2(row.weeks.filter((w) => w.counted).reduce((a, w) => a + w.points, 0))
  }
  // Season ties go to more wins, then stay tied.
  list.sort((a, b) => b.total - a.total || b.wins - a.wins || (a.playerId < b.playerId ? -1 : 1))
  const same = (a: SeasonRow, b: SeasonRow) => a.total === b.total && a.wins === b.wins
  list.forEach((r, i) => {
    const prev = list[i - 1]
    r.place = prev && same(prev, r) ? prev.place : i + 1
  })
  for (const r of list) r.tied = list.filter((x) => x.place === r.place).length > 1
  return list
}
